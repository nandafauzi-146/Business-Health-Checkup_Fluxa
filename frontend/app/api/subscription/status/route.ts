import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getSupabaseAdminClient } from '@backend/index'
import {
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
    return { response: NextResponse.json({ error: 'Silakan login.' }, { status: 401, headers: NO_STORE_HEADERS }), user: null }
  }

  const adminClient = getSupabaseAdminClient()
  let { data: profile, error } = await adminClient
    .from('profiles')
    .select('role, approval_status, email, full_name, trial_ends_at, registration_path')
    .eq('id', user.id)
    .maybeSingle()

  if (error && String(error.message || '').includes('registration_path')) {
    const fallback = await adminClient
      .from('profiles')
      .select('role, approval_status, email, full_name, trial_ends_at')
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
      response: NextResponse.json(
        { error: 'Fitur ini khusus Owner yang disetujui atau sedang menyelesaikan langganan awal.' },
        { status: 403, headers: NO_STORE_HEADERS },
      ),
      user: null,
    }
  }
  return { response: null, user: { ...user, profile } }
}

export async function POST(request: Request) {
  try {
    const auth = await requireOwner(request)
    if (auth.response) return auth.response
    if (!auth.user) return NextResponse.json({ error: 'Sesi Owner tidak valid.' }, { status: 401, headers: NO_STORE_HEADERS })

    const body: unknown = await request.json().catch(() => ({}))
    const orderId = typeof (body as { orderId?: unknown })?.orderId === 'string'
      ? (body as { orderId: string }).orderId.trim()
      : ''

    if (!orderId || !/^FLX-[0-9a-zA-Z_-]+$/i.test(orderId)) {
      return NextResponse.json({ error: 'Order ID tidak valid.' }, { status: 400, headers: NO_STORE_HEADERS })
    }

    const admin = getSupabaseAdminClient()
    const { data: payment, error: paymentError } = await admin
      .from('subscription_payments')
      .select('id, order_id, owner_id, plan_id, plan_name, duration_days, amount, status, gateway_transaction_id, snap_token, snap_url, expires_at, paid_at, created_at')
      .eq('order_id', orderId)
      .maybeSingle()

    if (paymentError) throw paymentError
    if (!payment) {
      return NextResponse.json({ error: 'Transaksi tidak ditemukan.' }, { status: 404, headers: NO_STORE_HEADERS })
    }

    // Security: Only owner who owns this payment or approved Super Admin can check/sync status
    if (
      payment.owner_id !== auth.user.id &&
      !(auth.user.profile.role === 'super_admin' && auth.user.profile.approval_status === 'approved')
    ) {
      return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403, headers: NO_STORE_HEADERS })
    }

    // If payment is already completed or refunded, return current status directly
    if (payment.status === 'success' || payment.status === 'refunded') {
      const { data: sub } = await admin
        .from('subscriptions')
        .select('status, current_period_start, current_period_end, cancel_at_period_end, plan:subscription_plans(name)')
        .eq('owner_id', payment.owner_id)
        .maybeSingle()

      return NextResponse.json({
        orderId: payment.order_id,
        status: payment.status,
        payment,
        subscription: sub,
        verified: true,
      }, { headers: NO_STORE_HEADERS })
    }

    // Call Midtrans API to check authoritative transaction status
    let config: ReturnType<typeof getMidtransConfig>
    try {
      config = getMidtransConfig()
    } catch (cfgError) {
      console.warn('Midtrans config not set while syncing status:', cfgError)
      return NextResponse.json({
        orderId: payment.order_id,
        status: payment.status,
        payment,
        verified: false,
        warning: 'Kunci Midtrans belum dikonfigurasi.',
      }, { headers: NO_STORE_HEADERS })
    }

    let midtransRes: Awaited<ReturnType<typeof fetchMidtransTransactionStatus>>
    try {
      midtransRes = await fetchMidtransTransactionStatus(orderId, config)
    } catch (mtErr) {
      console.error('Midtrans status fetch failed in POST /api/subscription/status:', mtErr)
      return NextResponse.json({
        orderId: payment.order_id,
        status: payment.status,
        payment,
        verified: false,
        midtransStatus: null,
      }, { headers: NO_STORE_HEADERS })
    }

    if (!midtransRes.ok || !midtransRes.data) {
      return NextResponse.json({
        orderId: payment.order_id,
        status: payment.status,
        payment,
        verified: false,
        midtransStatus: null,
      }, { headers: NO_STORE_HEADERS })
    }

    const result = midtransRes.data
    if (!verifyMidtransTransactionMatch(result, payment)) {
      return NextResponse.json({ error: 'Detail transaksi tidak cocok dengan Midtrans.' }, { status: 400, headers: NO_STORE_HEADERS })
    }

    const mappedStatus = mapMidtransStatus(result.transaction_status, result.fraud_status)
    if (!mappedStatus) {
      return NextResponse.json({
        orderId: payment.order_id,
        status: payment.status,
        payment,
        verified: false,
        rawStatus: result.transaction_status,
      }, { headers: NO_STORE_HEADERS })
    }

    const transactionId = typeof result.transaction_id === 'string' ? result.transaction_id : null
    const paidAt = parseMidtransTimestamp(result.transaction_time)

    if (mappedStatus !== payment.status || mappedStatus === 'success') {
      const applyResult = await applySubscriptionPayment(admin, {
        orderId,
        status: mappedStatus,
        transactionId,
        paidAt,
      })
      if (!applyResult.success) {
        console.error('applySubscriptionPayment failed in /api/subscription/status:', applyResult.error)
        return NextResponse.json(
          { error: 'Status pembayaran gagal diterapkan ke database.' },
          { status: 500, headers: NO_STORE_HEADERS },
        )
      }

      const { error: auditErr } = await admin.from('audit_logs').insert({
        user_id: auth.user.id,
        action: 'SUBSCRIPTION_STATUS_SYNCHRONIZED',
        table_name: 'subscription_payments',
        record_id: payment.id,
        old_data: { status: payment.status },
        new_data: {
          status: mappedStatus,
          order_id: orderId,
          transaction_id: transactionId,
          payment_type: typeof result.payment_type === 'string' ? result.payment_type : 'unknown',
        },
      })
      if (auditErr) {
        console.error('Audit log for status sync non-fatal error:', auditErr)
      }
    }

    const [{ data: updatedPayment }, { data: updatedSub }] = await Promise.all([
      admin.from('subscription_payments')
        .select('id, order_id, owner_id, plan_id, plan_name, duration_days, amount, status, gateway_transaction_id, snap_token, snap_url, expires_at, paid_at, created_at')
        .eq('order_id', orderId)
        .maybeSingle(),
      admin.from('subscriptions')
        .select('status, current_period_start, current_period_end, cancel_at_period_end, plan:subscription_plans(name)')
        .eq('owner_id', payment.owner_id)
        .maybeSingle(),
    ])

    return NextResponse.json({
      orderId,
      status: updatedPayment?.status ?? mappedStatus,
      payment: updatedPayment ?? payment,
      subscription: updatedSub,
      verified: true,
      paymentType: result.payment_type ?? null,
    }, { headers: NO_STORE_HEADERS })
  } catch (error) {
    console.error('Error synchronizing subscription payment status:', error)
    return NextResponse.json({ error: 'Gagal memperbarui status transaksi.' }, { status: 500, headers: NO_STORE_HEADERS })
  }
}
