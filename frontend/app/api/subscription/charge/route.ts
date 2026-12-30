import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getSupabaseAdminClient } from '@backend/index'
import {
  cancelMidtransTransaction,
  createCoreApiCharge,
  extractQrisDetailsFromMidtrans,
  fetchMidtransTransactionStatus,
  getMidtransConfig,
  mapMidtransStatus,
  parseMidtransTimestamp,
  SUPPORTED_BANKS,
  verifyMidtransTransactionMatch,
  type SupportedBank,
} from '@/lib/midtrans'
import { applySubscriptionPayment } from '@/lib/subscription-payment-sync'
import { generateQrSvgDataUrl } from '@/lib/qr-generator'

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

/**
 * GET /api/subscription/charge?orderId=FLX-...
 * Retrieves active payment details (QRIS image, VA number, payment URL) for the owner
 * without creating a new transaction.
 */
export async function GET(request: Request) {
  try {
    const auth = await requireOwner(request)
    if (auth.response) return auth.response
    if (!auth.user) return NextResponse.json({ error: 'Sesi Owner tidak valid.' }, { status: 401, headers: NO_STORE_HEADERS })

    const { searchParams } = new URL(request.url)
    const orderIdParam = (searchParams.get('orderId') || searchParams.get('order_id') || '').trim()
    if (orderIdParam && !/^FLX-[0-9a-zA-Z_-]+$/i.test(orderIdParam)) {
      return NextResponse.json({ error: 'Order ID tidak valid.' }, { status: 400, headers: NO_STORE_HEADERS })
    }

    const admin = getSupabaseAdminClient()
    let query = admin.from('subscription_payments')
      .select('id, order_id, plan_id, plan_name, amount, expires_at, created_at, status, snap_token, snap_url')
      .eq('owner_id', auth.user.id)

    if (orderIdParam) {
      query = query.eq('order_id', orderIdParam)
    } else {
      query = query.eq('status', 'pending').gt('expires_at', new Date().toISOString()).order('created_at', { ascending: false }).limit(1)
    }

    const { data: payment, error: paymentError } = await query.maybeSingle()
    if (paymentError) throw paymentError
    if (!payment) {
      return NextResponse.json({ error: 'Pembayaran tidak ditemukan.' }, { status: 404, headers: NO_STORE_HEADERS })
    }

    const isExpired = Boolean(payment.expires_at && new Date(payment.expires_at).getTime() <= Date.now())
    if (payment.status !== 'pending' || isExpired) {
      return NextResponse.json({
        orderId: payment.order_id,
        status: payment.status,
        expired: isExpired,
        paymentMethod: null,
        qrCodeUrl: null,
        qrString: null,
        vaNumber: null,
        vaBank: null,
        expiresAt: payment.expires_at,
        amount: payment.amount,
        planName: payment.plan_name,
      }, { headers: NO_STORE_HEADERS })
    }

    // 1. Direct path: stored QRIS or VA payload
    if (payment.snap_token && payment.snap_token.startsWith('qris:')) {
      const rawQr = payment.snap_token.slice(5)
      const qrCodeUrl = generateQrSvgDataUrl(rawQr)
      return NextResponse.json({
        orderId: payment.order_id,
        status: payment.status,
        paymentMethod: 'qris',
        qrCodeUrl,
        qrString: rawQr,
        paymentUrl: payment.snap_url,
        snapToken: payment.snap_token,
        snapUrl: payment.snap_url,
        expiresAt: payment.expires_at,
        amount: payment.amount,
        planName: payment.plan_name,
      }, { headers: NO_STORE_HEADERS })
    }

    if (payment.snap_token && payment.snap_token.startsWith('va:')) {
      const [, vaBank, ...rest] = payment.snap_token.split(':')
      const vaNumber = rest.join(':')
      if (vaNumber) {
        return NextResponse.json({
          orderId: payment.order_id,
          status: payment.status,
          paymentMethod: 'bank_transfer',
          vaNumber,
          vaBank,
          snapToken: payment.snap_token,
          snapUrl: payment.snap_url,
          expiresAt: payment.expires_at,
          amount: payment.amount,
          planName: payment.plan_name,
        }, { headers: NO_STORE_HEADERS })
      }
    }

    // 2. Query Midtrans if configured
    let config: ReturnType<typeof getMidtransConfig> | null = null
    try {
      config = getMidtransConfig()
    } catch {
      config = null
    }

    if (config) {
      try {
        const midtransRes = await fetchMidtransTransactionStatus(payment.order_id, config)
        if (midtransRes.ok && midtransRes.data) {
          const data = midtransRes.data
          const paymentType = typeof data.payment_type === 'string' ? data.payment_type : null

          if (paymentType === 'qris' || data.actions || data.qr_string) {
            const qris = await extractQrisDetailsFromMidtrans(data, config.serverKey, config)
            if (qris.qrCodeUrl || qris.qrString) {
              const qrCodeUrl = qris.qrCodeUrl || (qris.qrString ? generateQrSvgDataUrl(qris.qrString) : undefined)
              return NextResponse.json({
                orderId: payment.order_id,
                status: payment.status,
                midtransStatus: data.transaction_status,
                paymentMethod: 'qris',
                qrCodeUrl,
                qrString: qris.qrString,
                paymentUrl: qris.paymentUrl || payment.snap_url,
                snapToken: payment.snap_token,
                snapUrl: payment.snap_url,
                expiresAt: payment.expires_at,
                expiryTime: typeof data.expiry_time === 'string' ? data.expiry_time : undefined,
                amount: payment.amount,
                planName: payment.plan_name,
              }, { headers: NO_STORE_HEADERS })
            }
          }

          let vaNumber: string | undefined
          let vaBank: string | undefined
          const vaNumbers = Array.isArray(data.va_numbers) ? data.va_numbers as Record<string, unknown>[] : []
          if (vaNumbers.length > 0) {
            vaNumber = typeof vaNumbers[0].va_number === 'string' ? vaNumbers[0].va_number : undefined
            vaBank = typeof vaNumbers[0].bank === 'string' ? vaNumbers[0].bank : undefined
          }
          if (!vaNumber && typeof data.permata_va_number === 'string') {
            vaNumber = data.permata_va_number
            vaBank = 'permata'
          }

          if (vaNumber) {
            return NextResponse.json({
              orderId: payment.order_id,
              status: payment.status,
              midtransStatus: data.transaction_status,
              paymentMethod: 'bank_transfer',
              vaNumber,
              vaBank,
              expiresAt: payment.expires_at,
              expiryTime: typeof data.expiry_time === 'string' ? data.expiry_time : undefined,
              amount: payment.amount,
              planName: payment.plan_name,
              snapToken: payment.snap_token,
              snapUrl: payment.snap_url,
            }, { headers: NO_STORE_HEADERS })
          }
        }
      } catch {
        // Continue to fallback
      }
    }

    return NextResponse.json({
      orderId: payment.order_id,
      status: payment.status,
      paymentMethod: null,
      qrCodeUrl: null,
      qrString: null,
      expiresAt: payment.expires_at,
      amount: payment.amount,
      planName: payment.plan_name,
      snapToken: payment.snap_token,
      snapUrl: payment.snap_url,
      paymentUrl: payment.snap_url,
    }, { headers: NO_STORE_HEADERS })
  } catch (error) {
    console.error('Error fetching charge details:', error)
    return NextResponse.json({ error: 'Gagal mengambil detail pembayaran.' }, { status: 500, headers: NO_STORE_HEADERS })
  }
}

/**
 * POST /api/subscription/charge
 * Creates a Core API charge for a specific payment method (QRIS or bank_transfer).
 */
export async function POST(request: Request) {
  try {
    const auth = await requireOwner(request)
    if (auth.response) return auth.response
    if (!auth.user) return NextResponse.json({ error: 'Sesi Owner tidak valid.' }, { status: 401, headers: NO_STORE_HEADERS })

    const body: unknown = await request.json().catch(() => ({}))
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Data tidak valid.' }, { status: 400, headers: NO_STORE_HEADERS })
    }

    const { planId, paymentMethod, bank, name: bodyName, phone: bodyPhone } = body as Record<string, unknown>
    if (typeof planId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(planId)) {
      return NextResponse.json({ error: 'ID paket tidak valid.' }, { status: 400, headers: NO_STORE_HEADERS })
    }
    if (paymentMethod !== 'qris' && paymentMethod !== 'bank_transfer') {
      return NextResponse.json({ error: 'Metode pembayaran harus qris atau bank_transfer.' }, { status: 400, headers: NO_STORE_HEADERS })
    }
    if (paymentMethod === 'bank_transfer') {
      if (typeof bank !== 'string' || !SUPPORTED_BANKS.includes(bank as SupportedBank)) {
        return NextResponse.json({ error: 'Bank VA tidak didukung. Pilih: bca, bni, bri, atau permata.' }, { status: 400, headers: NO_STORE_HEADERS })
      }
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

    const admin = getSupabaseAdminClient()

    if (customerPhone && !auth.user.profile.phone) {
      const { error: phoneErr } = await admin
        .from('profiles')
        .update({ phone: customerPhone, updated_at: new Date().toISOString() })
        .eq('id', auth.user.id)
      if (phoneErr) console.warn('Failed to backfill profile phone:', phoneErr.message)
    }

    const { data: plan, error: planError } = await admin.from('subscription_plans')
      .select('id, name, price, duration_days')
      .eq('id', planId)
      .eq('is_active', true)
      .maybeSingle()
    if (planError) throw planError
    if (!plan) return NextResponse.json({ error: 'Paket tidak ditemukan atau sudah tidak aktif.' }, { status: 404, headers: NO_STORE_HEADERS })
    if (plan.price <= 0) return NextResponse.json({ error: 'Paket gratis tidak memerlukan pembayaran.' }, { status: 400, headers: NO_STORE_HEADERS })

    const config = getMidtransConfig()

    const { data: recentPayment } = await admin.from('subscription_payments')
      .select('id, plan_id, amount, order_id, snap_token, snap_url, expires_at, created_at, status, gateway_transaction_id')
      .eq('owner_id', auth.user.id)
      .eq('status', 'pending')
      .gt('expires_at', new Date().toISOString())
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()

    if (recentPayment) {
      const samePlan = recentPayment.plan_id === plan.id

      if (samePlan && paymentMethod === 'qris' && recentPayment.snap_token?.startsWith('qris:')) {
        const rawQr = recentPayment.snap_token.slice(5)
        const qrCodeUrl = generateQrSvgDataUrl(rawQr)
        return NextResponse.json({
          orderId: recentPayment.order_id,
          paymentMethod: 'qris',
          qrCodeUrl,
          qrString: rawQr,
          paymentUrl: recentPayment.snap_url,
          expiresAt: recentPayment.expires_at,
          snapToken: recentPayment.snap_token,
          snapUrl: recentPayment.snap_url,
          reused: true,
        }, { headers: NO_STORE_HEADERS })
      }

      if (samePlan && paymentMethod === 'bank_transfer' && recentPayment.snap_token?.startsWith(`va:${bank}:`)) {
        const vaNumber = recentPayment.snap_token.slice(`va:${bank}:`.length)
        if (vaNumber) {
          return NextResponse.json({
            orderId: recentPayment.order_id,
            paymentMethod: 'bank_transfer',
            vaNumber,
            vaBank: bank,
            expiresAt: recentPayment.expires_at,
            snapToken: recentPayment.snap_token,
            snapUrl: recentPayment.snap_url,
            reused: true,
          }, { headers: NO_STORE_HEADERS })
        }
      }

      const alreadyCharged = Boolean(recentPayment.snap_token || recentPayment.gateway_transaction_id)

      if (samePlan && !alreadyCharged) {
        const chargeResult = await createCoreApiCharge(
          recentPayment.order_id,
          plan.price,
          paymentMethod as 'qris' | 'bank_transfer',
          customerName,
          customerEmail,
          `Fluxa ${plan.name}`,
          paymentMethod === 'bank_transfer' ? (bank as SupportedBank) : undefined,
          config,
          customerPhone,
        )

        if (chargeResult.ok) {
          const qrCodeUrl = chargeResult.qrCodeUrl || (chargeResult.qrString ? generateQrSvgDataUrl(chargeResult.qrString) : undefined)
          const storedToken =
            paymentMethod === 'qris' && chargeResult.qrString
              ? `qris:${chargeResult.qrString}`
              : paymentMethod === 'bank_transfer' && chargeResult.vaNumber
                ? `va:${chargeResult.vaBank || bank}:${chargeResult.vaNumber}`
                : recentPayment.snap_token

          const { error: updErr } = await admin.from('subscription_payments').update({
            gateway_transaction_id: (chargeResult.rawData?.transaction_id as string) || null,
            snap_token: storedToken,
            snap_url: chargeResult.paymentUrl || recentPayment.snap_url,
            updated_at: new Date().toISOString(),
          }).eq('id', recentPayment.id)
          if (updErr) throw updErr

          return NextResponse.json({
            orderId: recentPayment.order_id,
            paymentMethod: chargeResult.paymentMethod,
            qrCodeUrl,
            qrString: chargeResult.qrString,
            paymentUrl: chargeResult.paymentUrl || recentPayment.snap_url,
            vaNumber: chargeResult.vaNumber,
            vaBank: chargeResult.vaBank,
            expiryTime: chargeResult.expiryTime,
            expiresAt: recentPayment.expires_at,
            snapToken: storedToken,
            snapUrl: chargeResult.paymentUrl || recentPayment.snap_url,
            reused: true,
          }, { headers: NO_STORE_HEADERS })
        }
      }

      // Always verify Midtrans status before replacing any existing pending order
      const mtStatusRes = await fetchMidtransTransactionStatus(recentPayment.order_id, config).catch(() => null)
      const isMidtransNotFound =
        mtStatusRes !== null &&
        (mtStatusRes.status === 404 || String(mtStatusRes.data?.status_code ?? '') === '404')
      if (!mtStatusRes || (!mtStatusRes.ok && !isMidtransNotFound)) {
        console.error('Midtrans status check failed before replacing pending order:', {
          orderId: recentPayment.order_id,
          status: mtStatusRes?.status ?? 'network_error',
        })
        return NextResponse.json(
          { error: 'Status tagihan sebelumnya di Midtrans belum dapat diverifikasi. Silakan coba lagi sebentar.' },
          { status: 502, headers: NO_STORE_HEADERS },
        )
      }
      if (mtStatusRes.ok && mtStatusRes.data) {
        const mapped = mapMidtransStatus(mtStatusRes.data.transaction_status, mtStatusRes.data.fraud_status)
        if (mapped === 'success' && verifyMidtransTransactionMatch(mtStatusRes.data, recentPayment)) {
          await applySubscriptionPayment(admin, {
            orderId: recentPayment.order_id,
            status: 'success',
            transactionId: typeof mtStatusRes.data.transaction_id === 'string' ? mtStatusRes.data.transaction_id : null,
            paidAt: parseMidtransTimestamp(mtStatusRes.data.transaction_time),
          })
          return NextResponse.json({
            error: 'Pembayaran tagihan sebelumnya sudah berhasil diterima! Halaman akan diperbarui otomatis.',
            alreadyPaid: true,
            orderId: recentPayment.order_id,
          }, { status: 409, headers: NO_STORE_HEADERS })
        }

        if (mapped === 'pending') {
          const cancelRes = await cancelMidtransTransaction(recentPayment.order_id, config)
          const cancelNotFound = cancelRes.status === 404 || cancelRes.statusCode === '404' || cancelRes.statusCode === '412'
          if (!cancelRes.ok && !cancelNotFound) {
            const verifyRes = await fetchMidtransTransactionStatus(recentPayment.order_id, config).catch(() => null)
            if (verifyRes?.ok && verifyRes.data) {
              const reMapped = mapMidtransStatus(verifyRes.data.transaction_status, verifyRes.data.fraud_status)
              if (reMapped === 'success' && verifyMidtransTransactionMatch(verifyRes.data, recentPayment)) {
                await applySubscriptionPayment(admin, {
                  orderId: recentPayment.order_id,
                  status: 'success',
                  transactionId: typeof verifyRes.data.transaction_id === 'string' ? verifyRes.data.transaction_id : null,
                  paidAt: parseMidtransTimestamp(verifyRes.data.transaction_time),
                })
                return NextResponse.json({
                  error: 'Pembayaran tagihan sebelumnya sudah berhasil diterima! Halaman akan diperbarui otomatis.',
                  alreadyPaid: true,
                  orderId: recentPayment.order_id,
                }, { status: 409, headers: NO_STORE_HEADERS })
              }
            }
            console.error('Midtrans cancel failed before replacing pending order:', {
              orderId: recentPayment.order_id,
              status: cancelRes.status,
              statusCode: cancelRes.statusCode,
            })
            return NextResponse.json(
              { error: 'Tagihan sebelumnya di Midtrans gagal dibatalkan. Silakan coba lagi sebentar.' },
              { status: 502, headers: NO_STORE_HEADERS },
            )
          }
        }
      }

      const { data: cancelledRow, error: cancelDbErr } = await admin.from('subscription_payments')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', recentPayment.id)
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

    const chargeResult = await createCoreApiCharge(
      orderId,
      plan.price,
      paymentMethod as 'qris' | 'bank_transfer',
      customerName,
      customerEmail,
      `Fluxa ${plan.name}`,
      paymentMethod === 'bank_transfer' ? (bank as SupportedBank) : undefined,
      config,
      customerPhone,
    )

    if (!chargeResult.ok) {
      const { error: failErr } = await admin.from('subscription_payments')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', payment.id)
      if (failErr) console.error('Failed to mark payment failed:', failErr.message)

      console.error('Core API charge failed:', chargeResult.errorMessage, chargeResult.rawData)
      return NextResponse.json({
        error: 'Midtrans tidak dapat memproses pembayaran. Silakan coba metode lain.',
      }, { status: 502, headers: NO_STORE_HEADERS })
    }

    const qrCodeUrl = chargeResult.qrCodeUrl || (chargeResult.qrString ? generateQrSvgDataUrl(chargeResult.qrString) : undefined)

    const storedToken =
      paymentMethod === 'qris' && chargeResult.qrString
        ? `qris:${chargeResult.qrString}`
        : paymentMethod === 'bank_transfer' && chargeResult.vaNumber
          ? `va:${chargeResult.vaBank || bank}:${chargeResult.vaNumber}`
          : undefined

    const { error: saveChargeErr } = await admin.from('subscription_payments').update({
      gateway_transaction_id: (chargeResult.rawData?.transaction_id as string) || null,
      ...(storedToken ? { snap_token: storedToken } : {}),
      ...(chargeResult.paymentUrl ? { snap_url: chargeResult.paymentUrl } : {}),
      updated_at: new Date().toISOString(),
    }).eq('id', payment.id)
    if (saveChargeErr) throw saveChargeErr

    const { error: auditErr } = await admin.from('audit_logs').insert({
      user_id: auth.user.id,
      action: 'SUBSCRIPTION_CORE_CHARGE_CREATED',
      table_name: 'subscription_payments',
      record_id: payment.id,
      new_data: {
        order_id: orderId,
        plan_name: plan.name,
        amount: plan.price,
        payment_method: paymentMethod,
        bank: bank ?? null,
        expires_at: expiresAt,
      },
    })
    if (auditErr) {
      console.error('Audit log for Core API charge failed (non-fatal):', auditErr)
    }

    return NextResponse.json({
      orderId,
      paymentMethod: chargeResult.paymentMethod,
      qrCodeUrl,
      qrString: chargeResult.qrString,
      paymentUrl: chargeResult.paymentUrl,
      vaNumber: chargeResult.vaNumber,
      vaBank: chargeResult.vaBank,
      expiryTime: chargeResult.expiryTime,
      expiresAt,
      snapToken: storedToken,
      snapUrl: chargeResult.paymentUrl,
    }, { status: 201, headers: NO_STORE_HEADERS })
  } catch (error) {
    console.error('Unable to create Core API charge.', error)
    const message = error instanceof Error && error.message.includes('MIDTRANS_SERVER_KEY')
      ? 'Pembayaran belum dikonfigurasi. Hubungi administrator.'
      : 'Transaksi belum dapat dibuat. Silakan coba kembali.'
    return NextResponse.json({ error: message }, { status: 500, headers: NO_STORE_HEADERS })
  }
}
