import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import {
  cancelMidtransTransaction,
  fetchMidtransTransactionStatus,
  getMidtransConfig,
  mapMidtransStatus,
  midtransAuthorization,
  parseMidtransTimestamp,
  verifyMidtransTransactionMatch,
} from '@/lib/midtrans'
import { applySubscriptionPayment } from '@/lib/subscription-payment-sync'
import { getSupabaseAdminClient } from '@backend/index'
import { getAbsoluteUrl } from '@/lib/site-url'

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' }
const PHONE_REGEX = /^\+?[0-9]{8,15}$/

async function requireOwner(request?: Request) {
  let user: {
    id: string
    email?: string | null
    phone?: string | null
    user_metadata?: Record<string, unknown>
  } | null = null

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
    .select('role, approval_status, email, full_name, phone, trial_ends_at, registration_path')
    .eq('id', user.id)
    .maybeSingle()

  if (error && String(error.message || '').includes('registration_path')) {
    const fallback = await adminClient
      .from('profiles')
      .select('role, approval_status, email, full_name, phone, trial_ends_at')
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

export async function GET(request: Request) {
  try {
    const auth = await requireOwner(request)
    if (auth.response) return auth.response
    if (!auth.user) return NextResponse.json({ error: 'Sesi Owner tidak valid.' }, { status: 401, headers: NO_STORE_HEADERS })

    const admin = getSupabaseAdminClient()
    const [plansResult, subscriptionResult, paymentsResult] = await Promise.all([
      admin.from('subscription_plans')
        .select('id, name, description, price, duration_days, max_users, features')
        .eq('is_active', true)
        .order('price', { ascending: true }),
      admin.from('subscriptions')
        .select('status, current_period_start, current_period_end, cancel_at_period_end, plan:subscription_plans(name)')
        .eq('owner_id', auth.user.id)
        .maybeSingle(),
      admin.from('subscription_payments')
        .select('id, order_id, plan_id, plan_name, amount, status, snap_token, snap_url, created_at, paid_at, expires_at')
        .eq('owner_id', auth.user.id)
        .order('created_at', { ascending: false })
        .limit(50),
    ])
    const error = plansResult.error || subscriptionResult.error || paymentsResult.error
    if (error) throw error

    let payments = paymentsResult.data ?? []
    let subscription = subscriptionResult.data

    const latestPending = payments.find((p) => p.status === 'pending')
    if (latestPending) {
      const createdTime = new Date(latestPending.created_at).getTime()
      const now = Date.now()
      if (now - createdTime < 24 * 60 * 60 * 1000) {
        try {
          const config = getMidtransConfig()
          const midtransRes = await fetchMidtransTransactionStatus(latestPending.order_id, config)
          if (midtransRes.ok && midtransRes.data) {
            const mapped = mapMidtransStatus(midtransRes.data.transaction_status, midtransRes.data.fraud_status)
            if (
              mapped &&
              mapped !== 'pending' &&
              verifyMidtransTransactionMatch(midtransRes.data, latestPending)
            ) {
              const applyResult = await applySubscriptionPayment(admin, {
                orderId: latestPending.order_id,
                status: mapped,
                transactionId: typeof midtransRes.data.transaction_id === 'string' ? midtransRes.data.transaction_id : null,
                paidAt: parseMidtransTimestamp(midtransRes.data.transaction_time),
              })

              if (!applyResult.success) {
                console.warn('Silent sync applySubscriptionPayment failed in GET /api/subscription:', applyResult.error)
              } else {
                const [{ data: refreshedPayments }, { data: refreshedSub }] = await Promise.all([
                  admin.from('subscription_payments')
                    .select('id, order_id, plan_id, plan_name, amount, status, snap_token, snap_url, created_at, paid_at, expires_at')
                    .eq('owner_id', auth.user.id)
                    .order('created_at', { ascending: false })
                    .limit(50),
                  admin.from('subscriptions')
                    .select('status, current_period_start, current_period_end, cancel_at_period_end, plan:subscription_plans(name)')
                    .eq('owner_id', auth.user.id)
                    .maybeSingle(),
                ])
                if (refreshedPayments) payments = refreshedPayments
                if (refreshedSub) subscription = refreshedSub
              }
            }
          }
        } catch (syncErr) {
          console.warn('Non-fatal silent sync error in GET /api/subscription:', syncErr)
        }
      }
    }

    let clientConfig: { clientKey: string; snapScriptUrl: string; isProduction: boolean } = {
      clientKey: process.env.NEXT_PUBLIC_MIDTRANS_CLIENT_KEY ?? '',
      snapScriptUrl: 'https://app.sandbox.midtrans.com/snap/snap.js',
      isProduction: false,
    }
    try {
      const cfg = getMidtransConfig()
      clientConfig = {
        clientKey: cfg.clientKey,
        snapScriptUrl: cfg.snapScriptUrl,
        isProduction: cfg.isProduction,
      }
    } catch {
      // Configuration fallback if env not yet set
    }

    return NextResponse.json({
      plans: plansResult.data ?? [],
      subscription,
      payments,
      trialEndsAt: auth.user.profile.trial_ends_at ?? null,
      approvalStatus: auth.user.profile.approval_status,
      registrationPath: auth.user.profile.registration_path,
      userProfile: {
        fullName: auth.user.profile.full_name || (auth.user.user_metadata?.full_name as string) || (auth.user.user_metadata?.name as string) || '',
        email: auth.user.email || auth.user.profile.email || '',
        phone: auth.user.profile.phone || (auth.user.user_metadata?.phone as string) || (auth.user.phone as string) || '',
      },
      midtransConfig: clientConfig,
    }, { headers: NO_STORE_HEADERS })
  } catch (error) {
    console.error('Unable to load subscription details.', error)
    return NextResponse.json({ error: 'Informasi subscription belum dapat dimuat.' }, { status: 500, headers: NO_STORE_HEADERS })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireOwner(request)
    if (auth.response) return auth.response
    if (!auth.user) return NextResponse.json({ error: 'Sesi Owner tidak valid.' }, { status: 401, headers: NO_STORE_HEADERS })

    const body: unknown = await request.json().catch(() => ({}))
    if (!body || typeof body !== 'object' || typeof (body as Record<string, unknown>).planId !== 'string') {
      return NextResponse.json({ error: 'Pilih paket subscription yang valid.' }, { status: 400, headers: NO_STORE_HEADERS })
    }
    const { planId, name: bodyName, phone: bodyPhone } = body as Record<string, unknown>
    if (typeof planId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(planId)) {
      return NextResponse.json({ error: 'ID paket tidak valid.' }, { status: 400, headers: NO_STORE_HEADERS })
    }

    let normalizedBodyPhone = ''
    if (bodyPhone !== undefined && bodyPhone !== null && bodyPhone !== '') {
      if (typeof bodyPhone !== 'string') {
        return NextResponse.json({ error: 'Nomor telepon tidak valid.' }, { status: 400, headers: NO_STORE_HEADERS })
      }
      normalizedBodyPhone = bodyPhone.replace(/[\s-]/g, '').trim()
      if (normalizedBodyPhone && !PHONE_REGEX.test(normalizedBodyPhone)) {
        return NextResponse.json({ error: 'Format nomor telepon tidak valid (8-15 digit).' }, { status: 400, headers: NO_STORE_HEADERS })
      }
    }

    const admin = getSupabaseAdminClient()
    const { data: plan, error: planError } = await admin.from('subscription_plans')
      .select('id, name, price, duration_days')
      .eq('id', planId)
      .eq('is_active', true)
      .maybeSingle()
    if (planError) throw planError
    if (!plan) return NextResponse.json({ error: 'Paket tidak ditemukan atau sudah tidak aktif.' }, { status: 404, headers: NO_STORE_HEADERS })
    if (plan.price <= 0) return NextResponse.json({ error: 'Paket gratis tidak memerlukan pembayaran.' }, { status: 400, headers: NO_STORE_HEADERS })

    const config = getMidtransConfig()

    // Check existing active pending payment for this owner
    const { data: existingPending } = await admin.from('subscription_payments')
      .select('id, order_id, plan_id, amount, snap_token, snap_url, expires_at, created_at, status')
      .eq('owner_id', auth.user.id)
      .eq('status', 'pending')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (existingPending) {
      // Deduplication check for rapid double-clicks on the same plan
      if (
        existingPending.plan_id === plan.id &&
        existingPending.snap_token &&
        !existingPending.snap_token.startsWith('qris:') &&
        !existingPending.snap_token.startsWith('va:') &&
        existingPending.expires_at
      ) {
        const diffMs = Date.now() - new Date(existingPending.created_at).getTime()
        if (diffMs < 15000) {
          return NextResponse.json({
            orderId: existingPending.order_id,
            snapToken: existingPending.snap_token,
            paymentUrl: existingPending.snap_url,
            clientKey: config.clientKey,
            snapScriptUrl: config.snapScriptUrl,
            expiresAt: existingPending.expires_at,
            reused: true,
          }, { status: 200, headers: NO_STORE_HEADERS })
        }
      }

      // Verify on Midtrans before replacing existing pending order
      const mtStatusRes = await fetchMidtransTransactionStatus(existingPending.order_id, config).catch(() => null)
      const isMidtransNotFound =
        mtStatusRes !== null &&
        (mtStatusRes.status === 404 || String(mtStatusRes.data?.status_code ?? '') === '404')
      if (!mtStatusRes || (!mtStatusRes.ok && !isMidtransNotFound)) {
        return NextResponse.json(
          { error: 'Status tagihan sebelumnya di Midtrans belum dapat diverifikasi. Silakan coba lagi sebentar.' },
          { status: 502, headers: NO_STORE_HEADERS },
        )
      }
      if (mtStatusRes.ok && mtStatusRes.data) {
        const mapped = mapMidtransStatus(mtStatusRes.data.transaction_status, mtStatusRes.data.fraud_status)
        if (mapped === 'success' && verifyMidtransTransactionMatch(mtStatusRes.data, existingPending)) {
          await applySubscriptionPayment(admin, {
            orderId: existingPending.order_id,
            status: 'success',
            transactionId: typeof mtStatusRes.data.transaction_id === 'string' ? mtStatusRes.data.transaction_id : null,
            paidAt: parseMidtransTimestamp(mtStatusRes.data.transaction_time),
          })
          return NextResponse.json({
            error: 'Pembayaran tagihan sebelumnya sudah berhasil diterima! Halaman akan diperbarui otomatis.',
            alreadyPaid: true,
            orderId: existingPending.order_id,
          }, { status: 409, headers: NO_STORE_HEADERS })
        }
        if (mapped === 'pending') {
          const cancelRes = await cancelMidtransTransaction(existingPending.order_id, config)
          const cancelNotFound = cancelRes.status === 404 || cancelRes.statusCode === '404' || cancelRes.statusCode === '412'
          if (!cancelRes.ok && !cancelNotFound) {
            const verifyRes = await fetchMidtransTransactionStatus(existingPending.order_id, config).catch(() => null)
            if (verifyRes?.ok && verifyRes.data) {
              const reMapped = mapMidtransStatus(verifyRes.data.transaction_status, verifyRes.data.fraud_status)
              if (reMapped === 'success' && verifyMidtransTransactionMatch(verifyRes.data, existingPending)) {
                await applySubscriptionPayment(admin, {
                  orderId: existingPending.order_id,
                  status: 'success',
                  transactionId: typeof verifyRes.data.transaction_id === 'string' ? verifyRes.data.transaction_id : null,
                  paidAt: parseMidtransTimestamp(verifyRes.data.transaction_time),
                })
                return NextResponse.json({
                  error: 'Pembayaran tagihan sebelumnya sudah berhasil diterima! Halaman akan diperbarui otomatis.',
                  alreadyPaid: true,
                  orderId: existingPending.order_id,
                }, { status: 409, headers: NO_STORE_HEADERS })
              }
            }
            return NextResponse.json(
              { error: 'Tagihan sebelumnya di Midtrans gagal dibatalkan. Silakan coba lagi sebentar.' },
              { status: 502, headers: NO_STORE_HEADERS },
            )
          }
        }
      }

      const { data: cancelledRow, error: cancelDbErr } = await admin.from('subscription_payments')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', existingPending.id)
        .eq('status', 'pending')
        .select('id')
        .maybeSingle()
      if (cancelDbErr) throw cancelDbErr
      if (!cancelledRow) {
        return NextResponse.json(
          { error: 'Status tagihan sebelumnya telah berubah. Silakan muat ulang halaman.' },
          { status: 409, headers: NO_STORE_HEADERS },
        )
      }
    }

    const orderId = `FLX-${crypto.randomUUID()}`
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString()
    const { data: payment, error: paymentError } = await admin.from('subscription_payments')
      .insert({
        order_id: orderId,
        owner_id: auth.user.id,
        plan_id: plan.id,
        plan_name: plan.name,
        duration_days: plan.duration_days,
        amount: plan.price,
        expires_at: expiresAt,
      })
      .select('id')
      .single()
    if (paymentError) throw paymentError

    const finishUrl = getAbsoluteUrl('/payment/finish', request)

    const customerName = (
      (typeof bodyName === 'string' && bodyName.trim()) ||
      auth.user.profile.full_name ||
      (auth.user.user_metadata?.full_name as string) ||
      (auth.user.user_metadata?.name as string) ||
      'Pelanggan Fluxa'
    ).trim().slice(0, 50)

    // Always use authoritative authenticated email (never trust bodyEmail)
    const customerEmail = (
      auth.user.email ||
      auth.user.profile.email ||
      ''
    ).trim().slice(0, 50)

    const rawFallbackPhone = (
      auth.user.profile.phone ||
      (auth.user.user_metadata?.phone as string) ||
      (auth.user.phone as string) ||
      ''
    ).replace(/[\s-]/g, '').trim()
    const customerPhone = (normalizedBodyPhone || (PHONE_REGEX.test(rawFallbackPhone) ? rawFallbackPhone : '')).slice(0, 25)

    if (customerPhone && !auth.user.profile.phone) {
      const { error: phoneErr } = await admin
        .from('profiles')
        .update({ phone: customerPhone, updated_at: new Date().toISOString() })
        .eq('id', auth.user.id)
      if (phoneErr) console.warn('Failed to backfill profile phone:', phoneErr.message)
    }

    const snapPayload = {
      transaction_details: {
        order_id: orderId,
        gross_amount: plan.price,
      },
      customer_details: {
        first_name: customerName,
        email: customerEmail,
        ...(customerPhone ? { phone: customerPhone } : {}),
      },
      item_details: [{
        id: plan.id,
        price: plan.price,
        quantity: 1,
        name: `Fluxa ${plan.name}`.slice(0, 50),
      }],
      enabled_payments: [
        'qris',
        'gopay',
        'shopeepay',
        'bank_transfer',
        'bca_va',
        'bni_va',
        'bri_va',
        'permata_va',
        'other_va',
        'credit_card',
      ],
      expiry: { unit: 'hour', duration: 24 },
      callbacks: {
        finish: finishUrl,
      },
    }

    let snapResponse: Response
    try {
      snapResponse = await fetch(config.snapUrl, {
        method: 'POST',
        headers: {
          Authorization: midtransAuthorization(config.serverKey),
          'Content-Type': 'application/json',
          'Idempotency-Key': orderId,
        },
        body: JSON.stringify(snapPayload),
        cache: 'no-store',
        signal: AbortSignal.timeout(15_000),
      })

      if (!snapResponse.ok && snapResponse.status === 400) {
        console.warn('Midtrans Snap rejected enabled_payments constraint. Retrying with merchant defaults...')
        const fallbackPayload = {
          transaction_details: snapPayload.transaction_details,
          customer_details: snapPayload.customer_details,
          item_details: snapPayload.item_details,
          expiry: snapPayload.expiry,
          callbacks: snapPayload.callbacks,
        }
        snapResponse = await fetch(config.snapUrl, {
          method: 'POST',
          headers: {
            Authorization: midtransAuthorization(config.serverKey),
            'Content-Type': 'application/json',
            'Idempotency-Key': `${orderId}-default`,
          },
          body: JSON.stringify(fallbackPayload),
          cache: 'no-store',
          signal: AbortSignal.timeout(15_000),
        })
      }
    } catch (error) {
      const { error: updateError } = await admin.from('subscription_payments')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', payment.id)
      if (updateError) console.error('Unable to mark failed Snap checkout.', updateError)
      console.error('Midtrans Snap request failed.', error)
      return NextResponse.json({ error: 'Midtrans tidak dapat dijangkau. Silakan coba kembali.' }, { status: 502, headers: NO_STORE_HEADERS })
    }

    const snapResult: unknown = await snapResponse.json().catch(() => null)
    if (!snapResponse.ok || !snapResult || typeof snapResult !== 'object'
      || typeof (snapResult as Record<string, unknown>).token !== 'string'
      || typeof (snapResult as Record<string, unknown>).redirect_url !== 'string') {
      const { error: updateError } = await admin.from('subscription_payments')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', payment.id)
      if (updateError) throw updateError
      console.error('Midtrans Snap transaction creation failed.', { status: snapResponse.status })
      return NextResponse.json({ error: 'Transaksi belum dapat dibuat oleh Midtrans. Silakan coba kembali.' }, { status: 502, headers: NO_STORE_HEADERS })
    }

    const snap = snapResult as { token: string; redirect_url: string }
    const { error: updateError } = await admin.from('subscription_payments')
      .update({
        snap_token: snap.token,
        snap_url: snap.redirect_url,
        expires_at: expiresAt,
        updated_at: new Date().toISOString(),
      })
      .eq('id', payment.id)
    if (updateError) throw updateError

    const { error: auditErr } = await admin.from('audit_logs').insert({
      user_id: auth.user.id,
      action: 'SUBSCRIPTION_PAYMENT_ORDER_CREATED',
      table_name: 'subscription_payments',
      record_id: payment.id,
      new_data: {
        order_id: orderId,
        plan_name: plan.name,
        amount: plan.price,
        currency: 'IDR',
        status: 'pending',
        expires_at: expiresAt,
      },
    })
    if (auditErr) {
      console.error('Audit log for order creation failed (non-fatal):', auditErr)
    }

    return NextResponse.json({
      orderId,
      snapToken: snap.token,
      paymentUrl: snap.redirect_url,
      clientKey: config.clientKey,
      snapScriptUrl: config.snapScriptUrl,
      expiresAt,
    }, { status: 201, headers: NO_STORE_HEADERS })
  } catch (error) {
    console.error('Unable to create subscription checkout.', error)
    const message = error instanceof Error && error.message.includes('MIDTRANS_SERVER_KEY')
      ? 'Pembayaran belum dikonfigurasi. Hubungi administrator.'
      : 'Transaksi belum dapat dibuat. Silakan coba kembali.'
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE_HEADERS })
  }
}
