import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getSupabaseAdminClient } from '@backend/index'
import {
  cancelMidtransTransaction,
  fetchMidtransTransactionStatus,
  getMidtransConfig,
  mapMidtransStatus,
  parseMidtransTimestamp,
  verifyMidtransTransactionMatch,
} from '@/lib/midtrans'
import { applySubscriptionPayment } from '@/lib/subscription-payment-sync'

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' }

async function requireOwner(request?: Request) {
  let user: { id: string; email?: string | null } | null = null

  const authHeader = request?.headers.get('authorization')
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.replace('Bearer ', '').trim()
    if (token) {
      const admin = getSupabaseAdminClient()
      const { data: tokenUser } = await admin.auth.getUser(token)
      if (tokenUser?.user) {
        user = tokenUser.user
      }
    }
  }

  if (!user) {
    const supabase = await createClient()
    const { data: cookieUser, error: userError } = await supabase.auth.getUser()
    if (!userError && cookieUser?.user) {
      user = cookieUser.user
    }
  }

  if (!user) {
    return { response: NextResponse.json({ error: 'Silakan login terlebih dahulu.' }, { status: 401, headers: NO_STORE_HEADERS }), user: null }
  }

  const adminClient = getSupabaseAdminClient()
  let { data: profile, error } = await adminClient
    .from('profiles')
    .select('role, approval_status, email, full_name, registration_path')
    .eq('id', user.id)
    .maybeSingle()

  if (error && String(error.message || '').includes('registration_path')) {
    const fallback = await adminClient
      .from('profiles')
      .select('role, approval_status, email, full_name')
      .eq('id', user.id)
      .maybeSingle()
    if (fallback.data) {
      profile = { ...fallback.data, registration_path: null }
      error = null
    }
  }

  if (error || !profile) {
    return { response: NextResponse.json({ error: 'Profil pengguna tidak ditemukan.' }, { status: 403, headers: NO_STORE_HEADERS }), user: null }
  }

  const isApprovedSuperAdmin = profile.role === 'super_admin' && profile.approval_status === 'approved'
  const isApprovedOwner = profile.role === 'owner' && profile.approval_status === 'approved'
  const isPendingSubscribeOwner =
    profile.role === 'owner' &&
    profile.approval_status === 'pending' &&
    profile.registration_path === 'subscribe'

  if (!isApprovedSuperAdmin && !isApprovedOwner && !isPendingSubscribeOwner) {
    return {
      response: NextResponse.json({ error: 'Akses ditolak: Hanya Owner yang dapat membatalkan tagihan pembayaran.' }, { status: 403, headers: NO_STORE_HEADERS }),
      user: null,
    }
  }

  return { response: null, user: { ...user, profile } }
}

export async function POST(request: Request) {
  try {
    const auth = await requireOwner(request)
    if (auth.response) return auth.response
    if (!auth.user) return NextResponse.json({ error: 'Sesi tidak valid.' }, { status: 401, headers: NO_STORE_HEADERS })

    const body: unknown = await request.json().catch(() => ({}))
    const orderId = typeof (body as { orderId?: unknown; order_id?: unknown })?.orderId === 'string'
      ? (body as { orderId: string }).orderId.trim()
      : typeof (body as { order_id?: unknown })?.order_id === 'string'
        ? (body as { order_id: string }).order_id.trim()
        : ''

    if (!orderId || !/^FLX-[0-9a-zA-Z_-]+$/i.test(orderId)) {
      return NextResponse.json({ error: 'Order ID tidak valid.' }, { status: 400, headers: NO_STORE_HEADERS })
    }

    const admin = getSupabaseAdminClient()
    const isApprovedSuperAdmin =
      auth.user.profile.role === 'super_admin' && auth.user.profile.approval_status === 'approved'

    const { data: payment, error: pError } = await admin
      .from('subscription_payments')
      .select('id, order_id, owner_id, plan_name, amount, status, created_at')
      .eq('order_id', orderId)
      .maybeSingle()

    if (pError) throw pError
    if (!payment) {
      return NextResponse.json({ error: 'Data pembayaran tidak ditemukan.' }, { status: 404, headers: NO_STORE_HEADERS })
    }

    if (payment.owner_id !== auth.user.id && !isApprovedSuperAdmin) {
      return NextResponse.json({ error: 'Akses ditolak: Anda tidak memiliki akses ke tagihan ini.' }, { status: 403, headers: NO_STORE_HEADERS })
    }

    if (payment.status === 'success' || payment.status === 'refunded') {
      return NextResponse.json({
        error: 'Pembayaran ini sudah berhasil dan tidak dapat dibatalkan.',
        status: payment.status,
      }, { status: 400, headers: NO_STORE_HEADERS })
    }

    if (payment.status === 'cancelled') {
      return NextResponse.json({
        success: true,
        message: 'Tagihan pembayaran ini sudah dibatalkan sebelumnya.',
        status: 'cancelled',
      }, { status: 200, headers: NO_STORE_HEADERS })
    }

    if (payment.status !== 'pending') {
      return NextResponse.json({
        error: 'Hanya tagihan berstatus menunggu pembayaran yang dapat dibatalkan.',
        status: payment.status,
      }, { status: 400, headers: NO_STORE_HEADERS })
    }

    // Fail closed if Midtrans config missing
    let config: ReturnType<typeof getMidtransConfig>
    try {
      config = getMidtransConfig()
    } catch {
      return NextResponse.json(
        { error: 'Konfigurasi Midtrans belum lengkap. Pembatalan tidak dapat diverifikasi.' },
        { status: 503, headers: NO_STORE_HEADERS },
      )
    }

    // Verify authoritative Midtrans transaction status before cancelling
    let midtransRes: Awaited<ReturnType<typeof fetchMidtransTransactionStatus>>
    try {
      midtransRes = await fetchMidtransTransactionStatus(orderId, config)
    } catch (mtErr) {
      console.error('Midtrans status check failed during cancel:', mtErr)
      return NextResponse.json(
        { error: 'Status pembayaran di Midtrans belum dapat diverifikasi. Silakan coba lagi sebentar.' },
        { status: 502, headers: NO_STORE_HEADERS },
      )
    }

    const isNotFound =
      midtransRes.status === 404 || String(midtransRes.data?.status_code ?? '') === '404'
    if (!midtransRes.ok && !isNotFound) {
      console.error('Midtrans status returned non-OK during cancel:', {
        orderId,
        status: midtransRes.status,
      })
      return NextResponse.json(
        { error: 'Status pembayaran di Midtrans belum dapat diverifikasi. Silakan coba lagi sebentar.' },
        { status: 502, headers: NO_STORE_HEADERS },
      )
    }

    if (midtransRes.ok && midtransRes.data) {
      const mapped = mapMidtransStatus(midtransRes.data.transaction_status, midtransRes.data.fraud_status)
      const isMatch = verifyMidtransTransactionMatch(midtransRes.data, payment)

      if ((mapped === 'success' || mapped === 'refunded') && isMatch) {
        const applyRes = await applySubscriptionPayment(admin, {
          orderId,
          status: mapped,
          transactionId: typeof midtransRes.data.transaction_id === 'string' ? midtransRes.data.transaction_id : null,
          paidAt: parseMidtransTimestamp(midtransRes.data.transaction_time),
        })
        if (!applyRes.success) {
          console.error('applySubscriptionPayment failed during cancel sync:', applyRes.error)
          return NextResponse.json(
            { error: 'Status pembayaran di Midtrans berubah namun gagal disinkronkan.' },
            { status: 500, headers: NO_STORE_HEADERS },
          )
        }
        return NextResponse.json({
          error: mapped === 'success'
            ? 'Pembayaran telah berhasil terkonfirmasi di Midtrans dan tidak dapat dibatalkan.'
            : 'Status pembayaran telah berubah menjadi refund di Midtrans.',
          status: mapped,
        }, { status: 409, headers: NO_STORE_HEADERS })
      }

      if (mapped === 'pending') {
        const cancelRes = await cancelMidtransTransaction(orderId, config)
        const cancelNotFound = cancelRes.status === 404 || cancelRes.statusCode === '404' || cancelRes.statusCode === '412'
        if (!cancelRes.ok && !cancelNotFound) {
          const verifyRes = await fetchMidtransTransactionStatus(orderId, config).catch(() => null)
          if (verifyRes?.ok && verifyRes.data) {
            const reMapped = mapMidtransStatus(verifyRes.data.transaction_status, verifyRes.data.fraud_status)
            if (reMapped === 'success' && verifyMidtransTransactionMatch(verifyRes.data, payment)) {
              await applySubscriptionPayment(admin, {
                orderId,
                status: 'success',
                transactionId: typeof verifyRes.data.transaction_id === 'string' ? verifyRes.data.transaction_id : null,
                paidAt: parseMidtransTimestamp(verifyRes.data.transaction_time),
              })
              return NextResponse.json({
                error: 'Pembayaran telah berhasil terkonfirmasi di Midtrans dan tidak dapat dibatalkan.',
                status: 'success',
              }, { status: 409, headers: NO_STORE_HEADERS })
            }
          }
          console.error('Midtrans cancel failed:', { orderId, status: cancelRes.status, statusCode: cancelRes.statusCode })
          return NextResponse.json(
            { error: 'Pembatalan tagihan di Midtrans gagal. Silakan coba lagi sebentar.' },
            { status: 502, headers: NO_STORE_HEADERS },
          )
        }
      }
    }

    // Atomic update: only cancel if still pending
    const nowIso = new Date().toISOString()
    const { data: cancelledRow, error: updateError } = await admin
      .from('subscription_payments')
      .update({
        status: 'cancelled',
        updated_at: nowIso,
      })
      .eq('id', payment.id)
      .eq('status', 'pending')
      .select('id')
      .maybeSingle()

    if (updateError) {
      console.error('Error updating payment to cancelled:', updateError)
      return NextResponse.json({ error: 'Gagal memperbarui status pembatalan.' }, { status: 500, headers: NO_STORE_HEADERS })
    }
    if (!cancelledRow) {
      return NextResponse.json({
        error: 'Status pembayaran telah berubah dan tidak dapat dibatalkan.',
      }, { status: 409, headers: NO_STORE_HEADERS })
    }

    const { error: auditErr } = await admin.from('audit_logs').insert({
      user_id: auth.user.id,
      action: 'SUBSCRIPTION_PAYMENT_CANCELLED',
      table_name: 'subscription_payments',
      record_id: payment.id,
      old_data: { status: payment.status },
      new_data: {
        order_id: orderId,
        plan_name: payment.plan_name,
        amount: payment.amount,
        status: 'cancelled',
        cancelled_at: nowIso,
        cancelled_by: auth.user.id,
      },
    })
    if (auditErr) {
      console.error('Audit log for cancellation failed (non-fatal):', auditErr)
    }

    return NextResponse.json({
      success: true,
      message: 'Tagihan pembayaran berhasil dibatalkan. Anda dapat memilih paket langganan kembali.',
      orderId,
      status: 'cancelled',
    }, { status: 200, headers: NO_STORE_HEADERS })
  } catch (error) {
    console.error('Error in POST /api/subscription/cancel:', error)
    return NextResponse.json({ error: 'Terjadi kendala saat membatalkan pembayaran.' }, { status: 500, headers: NO_STORE_HEADERS })
  }
}
