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

async function requireAuthenticatedUser(request?: Request) {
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

  const admin = getSupabaseAdminClient()
  let { data: profile, error } = await admin
    .from('profiles')
    .select('role, approval_status, email, full_name, registration_path')
    .eq('id', user.id)
    .maybeSingle()

  if (error && String(error.message || '').includes('registration_path')) {
    const fallback = await admin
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
    return { response: NextResponse.json({ error: 'Akses ditolak.' }, { status: 403, headers: NO_STORE_HEADERS }), user: null }
  }

  return { response: null, user: { ...user, profile } }
}

export async function GET(request: Request) {
  try {
    const auth = await requireAuthenticatedUser(request)
    if (auth.response) return auth.response
    if (!auth.user) return NextResponse.json({ error: 'Sesi tidak valid.' }, { status: 401, headers: NO_STORE_HEADERS })

    const { searchParams } = new URL(request.url)
    const orderId = (searchParams.get('order_id') || searchParams.get('orderId') || searchParams.get('id') || '').trim()

    if (orderId && !/^FLX-[0-9a-zA-Z_-]+$/i.test(orderId)) {
      return NextResponse.json({ error: 'Order ID tidak valid.' }, { status: 400, headers: NO_STORE_HEADERS })
    }

    const admin = getSupabaseAdminClient()
    const isApprovedSuperAdmin =
      auth.user.profile.role === 'super_admin' && auth.user.profile.approval_status === 'approved'

    let payment: {
      id: string
      order_id: string
      owner_id: string
      plan_id: string
      plan_name: string
      duration_days: number
      amount: number
      status: string
      gateway_transaction_id: string | null
      snap_token: string | null
      snap_url: string | null
      expires_at: string | null
      paid_at: string | null
      created_at: string
    } | null = null

    if (orderId) {
      const { data: matchedPayment, error: matchErr } = await admin
        .from('subscription_payments')
        .select('id, order_id, owner_id, plan_id, plan_name, duration_days, amount, status, gateway_transaction_id, snap_token, snap_url, expires_at, paid_at, created_at')
        .eq('order_id', orderId)
        .maybeSingle()

      if (matchErr) throw matchErr
      if (!matchedPayment) {
        return NextResponse.json({
          order_id: orderId,
          orderId,
          status: 'unknown',
          notFound: true,
          verified: false,
          error: 'Tagihan dengan Order ID tersebut tidak ditemukan.',
        }, { status: 404, headers: NO_STORE_HEADERS })
      }
      if (matchedPayment.owner_id !== auth.user.id && !isApprovedSuperAdmin) {
        return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403, headers: NO_STORE_HEADERS })
      }
      payment = matchedPayment
    } else {
      const { data: latestPayment, error: latestErr } = await admin
        .from('subscription_payments')
        .select('id, order_id, owner_id, plan_id, plan_name, duration_days, amount, status, gateway_transaction_id, snap_token, snap_url, expires_at, paid_at, created_at')
        .eq('owner_id', auth.user.id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (latestErr) throw latestErr
      if (latestPayment) {
        payment = latestPayment
      }
    }

    const targetOwnerId = payment?.owner_id ?? auth.user.id

    // Check active subscription for target owner
    const { data: activeSub } = await admin
      .from('subscriptions')
      .select('status, current_period_start, current_period_end, cancel_at_period_end, plan:subscription_plans(name, price)')
      .eq('owner_id', targetOwnerId)
      .eq('status', 'active')
      .maybeSingle()

    if (!payment && activeSub) {
      const planObj = Array.isArray(activeSub.plan) ? activeSub.plan[0] : (activeSub.plan as { name?: string; price?: number } | null)
      return NextResponse.json({
        order_id: 'ACTIVE-SUBSCRIPTION',
        orderId: 'ACTIVE-SUBSCRIPTION',
        status: 'success',
        plan_name: planObj?.name || 'Langganan Aktif',
        amount: planObj?.price || 0,
        created_at: activeSub.current_period_start,
        paid_at: activeSub.current_period_start,
        expires_at: activeSub.current_period_end,
        subscription: activeSub,
        verified: true,
      }, { headers: NO_STORE_HEADERS })
    }

    if (!payment) {
      return NextResponse.json({
        order_id: null,
        orderId: null,
        status: 'unknown',
        notFound: true,
        verified: false,
        error: 'Data tagihan belum ditemukan untuk akun Anda. Silakan pilih paket langganan untuk melanjutkan.',
      }, { status: 200, headers: NO_STORE_HEADERS })
    }

    // If payment is already completed or refunded, return current status directly
    if (payment.status === 'success' || payment.status === 'refunded') {
      const { data: sub } = await admin
        .from('subscriptions')
        .select('status, current_period_start, current_period_end, cancel_at_period_end, plan:subscription_plans(name)')
        .eq('owner_id', payment.owner_id)
        .maybeSingle()

      return NextResponse.json({
        order_id: payment.order_id,
        orderId: payment.order_id,
        status: payment.status,
        plan_name: payment.plan_name,
        amount: payment.amount,
        created_at: payment.created_at,
        paid_at: payment.paid_at,
        expires_at: payment.expires_at,
        subscription: sub || activeSub,
        verified: true,
      }, { headers: NO_STORE_HEADERS })
    }

    let config: ReturnType<typeof getMidtransConfig>
    try {
      config = getMidtransConfig()
    } catch (cfgError) {
      console.warn('Midtrans config not set while syncing status:', cfgError)
      return NextResponse.json({
        order_id: payment.order_id,
        orderId: payment.order_id,
        status: payment.status,
        plan_name: payment.plan_name,
        amount: payment.amount,
        created_at: payment.created_at,
        expires_at: payment.expires_at,
        snap_token: payment.snap_token,
        snap_url: payment.snap_url,
        verified: false,
        warning: 'Kunci Midtrans belum dikonfigurasi.',
      }, { headers: NO_STORE_HEADERS })
    }

    let midtransRes: Awaited<ReturnType<typeof fetchMidtransTransactionStatus>>
    try {
      midtransRes = await fetchMidtransTransactionStatus(payment.order_id, config)
    } catch (mtErr) {
      console.error('Midtrans status check failed in GET /api/payments/status:', mtErr)
      return NextResponse.json({
        order_id: payment.order_id,
        orderId: payment.order_id,
        status: payment.status,
        plan_name: payment.plan_name,
        amount: payment.amount,
        created_at: payment.created_at,
        expires_at: payment.expires_at,
        snap_token: payment.snap_token,
        snap_url: payment.snap_url,
        verified: false,
        midtransStatus: null,
      }, { headers: NO_STORE_HEADERS })
    }

    if (!midtransRes.ok || !midtransRes.data) {
      return NextResponse.json({
        order_id: payment.order_id,
        orderId: payment.order_id,
        status: payment.status,
        plan_name: payment.plan_name,
        amount: payment.amount,
        created_at: payment.created_at,
        expires_at: payment.expires_at,
        snap_token: payment.snap_token,
        snap_url: payment.snap_url,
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
        order_id: payment.order_id,
        orderId: payment.order_id,
        status: payment.status,
        plan_name: payment.plan_name,
        amount: payment.amount,
        created_at: payment.created_at,
        expires_at: payment.expires_at,
        snap_token: payment.snap_token,
        snap_url: payment.snap_url,
        verified: false,
        rawStatus: result.transaction_status,
      }, { headers: NO_STORE_HEADERS })
    }

    const transactionId = typeof result.transaction_id === 'string' ? result.transaction_id : null
    const paidAt = parseMidtransTimestamp(result.transaction_time)

    if (mappedStatus !== payment.status || mappedStatus === 'success') {
      const applyResult = await applySubscriptionPayment(admin, {
        orderId: payment.order_id,
        status: mappedStatus,
        transactionId,
        paidAt,
      })
      if (!applyResult.success) {
        console.error('applySubscriptionPayment failed in GET /api/payments/status:', applyResult.error)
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
          order_id: payment.order_id,
          transaction_id: transactionId,
          payment_type: typeof result.payment_type === 'string' ? result.payment_type : 'unknown',
        },
      })
      if (auditErr) {
        console.error('Audit log error:', auditErr)
      }
    }

    const [{ data: updatedPayment }, { data: updatedSub }] = await Promise.all([
      admin.from('subscription_payments')
        .select('id, order_id, owner_id, plan_id, plan_name, duration_days, amount, status, gateway_transaction_id, snap_token, snap_url, expires_at, paid_at, created_at')
        .eq('order_id', payment.order_id)
        .maybeSingle(),
      admin.from('subscriptions')
        .select('status, current_period_start, current_period_end, cancel_at_period_end, plan:subscription_plans(name)')
        .eq('owner_id', payment.owner_id)
        .maybeSingle(),
    ])

    return NextResponse.json({
      order_id: updatedPayment?.order_id ?? payment.order_id,
      orderId: updatedPayment?.order_id ?? payment.order_id,
      status: updatedPayment?.status ?? mappedStatus,
      plan_name: updatedPayment?.plan_name ?? payment.plan_name,
      amount: updatedPayment?.amount ?? payment.amount,
      created_at: updatedPayment?.created_at ?? payment.created_at,
      paid_at: updatedPayment?.paid_at ?? null,
      expires_at: updatedPayment?.expires_at ?? payment.expires_at,
      snap_token: updatedPayment?.snap_token ?? payment.snap_token,
      snap_url: updatedPayment?.snap_url ?? payment.snap_url,
      subscription: updatedSub,
      verified: true,
      payment_type: result.payment_type ?? null,
    }, { headers: NO_STORE_HEADERS })
  } catch (error) {
    console.error('Error in GET /api/payments/status:', error)
    return NextResponse.json({ error: 'Gagal memeriksa status pembayaran.' }, { status: 500, headers: NO_STORE_HEADERS })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireAuthenticatedUser(request)
    if (auth.response) return auth.response
    if (!auth.user) return NextResponse.json({ error: 'Sesi tidak valid.' }, { status: 401, headers: NO_STORE_HEADERS })

    const body: unknown = await request.json().catch(() => ({}))
    const orderId = typeof (body as { order_id?: unknown; orderId?: unknown })?.order_id === 'string'
      ? (body as { order_id: string }).order_id.trim()
      : typeof (body as { orderId?: unknown })?.orderId === 'string'
        ? (body as { orderId: string }).orderId.trim()
        : ''

    const fakeUrl = new URL(`/api/payments/status?order_id=${encodeURIComponent(orderId)}`, request.url)
    return GET(new Request(fakeUrl, { headers: request.headers }))
  } catch {
    return NextResponse.json({ error: 'Gagal memproses permintaan.' }, { status: 500, headers: NO_STORE_HEADERS })
  }
}
