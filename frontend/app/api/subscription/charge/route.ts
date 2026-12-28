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
  SUPPORTED_BANKS,
  type SupportedBank,
} from '@/lib/midtrans'
import { applySubscriptionPayment } from '@/lib/subscription-payment-sync'
import { generateQrSvgDataUrl } from '@/lib/qr-generator'

function getServiceClient() {
  return getSupabaseAdminClient()
}

async function requireOwner() {
  const supabase = await createClient()
  const { data: { user }, error: userError } = await supabase.auth.getUser()
  if (userError || !user) {
    return { response: NextResponse.json({ error: 'Silakan login.' }, { status: 401 }), user: null }
  }

  let { data: profile, error } = await supabase
    .from('profiles')
    .select('role, approval_status, email, full_name, phone, trial_ends_at, registration_path')
    .eq('id', user.id)
    .maybeSingle()

  if (error && String(error.message || '').includes('registration_path')) {
    const fallback = await supabase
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
    return { response: NextResponse.json({ error: 'Profil pengguna tidak ditemukan.' }, { status: 403 }), user: null }
  }

  const isApprovedOwner = profile.role === 'owner' && profile.approval_status === 'approved'
  const isPendingSubscribeOwner =
    profile.role === 'owner' &&
    profile.approval_status === 'pending' &&
    profile.registration_path === 'subscribe'

  if (!isApprovedOwner && !isPendingSubscribeOwner) {
    return {
      response: NextResponse.json(
        { error: 'Fitur ini khusus Owner yang disetujui atau sedang menyelesaikan langganan awal.' },
        { status: 403 },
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
    const auth = await requireOwner()
    if (auth.response) return auth.response
    if (!auth.user) return NextResponse.json({ error: 'Sesi Owner tidak valid.' }, { status: 401 })

    const { searchParams } = new URL(request.url)
    const orderIdParam = searchParams.get('orderId') || searchParams.get('order_id')

    const admin = getServiceClient()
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
      return NextResponse.json({ error: 'Pembayaran tidak ditemukan.' }, { status: 404 })
    }

    // 1. Direct path: if this payment record already has the QRIS or VA payload stored in snap_token:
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
      })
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
        })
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
            const qris = await extractQrisDetailsFromMidtrans(data, config.serverKey)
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
              })
            }
          }

          // Bank Transfer / VA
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
            })
          }
        }
      } catch {
        // Continue to fallback
      }
    }

    // 3. Fallback: Payment exists but no QRIS/VA method has been charged yet.
    // Return paymentMethod: null so the user can select QRIS or Virtual Account!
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
    })
  } catch (error) {
    console.error('Error fetching charge details:', error)
    return NextResponse.json({ error: 'Gagal mengambil detail pembayaran.' }, { status: 500 })
  }
}

/**
 * POST /api/subscription/charge
 * Creates a Core API charge for a specific payment method (QRIS or bank_transfer).
 *
 * Body: { planId: string, paymentMethod: 'qris' | 'bank_transfer', bank?: string }
 *
 * Returns: { orderId, paymentMethod, qrCodeUrl?, qrString?, paymentUrl?, vaNumber?, vaBank?, expiryTime?, expiresAt, snapToken?, snapUrl? }
 */
export async function POST(request: Request) {
  try {
    const auth = await requireOwner()
    if (auth.response) return auth.response
    if (!auth.user) return NextResponse.json({ error: 'Sesi Owner tidak valid.' }, { status: 401 })

    const body: unknown = await request.json().catch(() => ({}))
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Data tidak valid.' }, { status: 400 })
    }

    const { planId, paymentMethod, bank, name: bodyName, email: bodyEmail, phone: bodyPhone } = body as Record<string, unknown>
    if (typeof planId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(planId)) {
      return NextResponse.json({ error: 'ID paket tidak valid.' }, { status: 400 })
    }
    if (paymentMethod !== 'qris' && paymentMethod !== 'bank_transfer') {
      return NextResponse.json({ error: 'Metode pembayaran harus qris atau bank_transfer.' }, { status: 400 })
    }
    if (paymentMethod === 'bank_transfer') {
      if (typeof bank !== 'string' || !SUPPORTED_BANKS.includes(bank as SupportedBank)) {
        return NextResponse.json({ error: 'Bank VA tidak didukung. Pilih: bca, bni, bri, atau permata.' }, { status: 400 })
      }
    }

    const customerName = (
      (typeof bodyName === 'string' && bodyName.trim()) ||
      auth.user.profile.full_name ||
      (auth.user.user_metadata?.full_name as string) ||
      (auth.user.user_metadata?.name as string) ||
      'Pelanggan Fluxa'
    ).trim().slice(0, 50)

    const customerEmail = (
      (typeof bodyEmail === 'string' && bodyEmail.trim()) ||
      auth.user.email ||
      ''
    ).trim().slice(0, 50)

    const customerPhone = (
      (typeof bodyPhone === 'string' && bodyPhone.trim()) ||
      auth.user.profile.phone ||
      (auth.user.user_metadata?.phone as string) ||
      (auth.user.phone as string) ||
      ''
    ).trim().slice(0, 25)

    const admin = getServiceClient()

    // Save phone to profile if it wasn't saved before
    if (customerPhone && !auth.user.profile.phone) {
      await admin
        .from('profiles')
        .update({ phone: customerPhone, updated_at: new Date().toISOString() })
        .eq('id', auth.user.id)
    }

    // Fetch plan
    const { data: plan, error: planError } = await admin.from('subscription_plans')
      .select('id, name, price, duration_days')
      .eq('id', planId)
      .eq('is_active', true)
      .maybeSingle()
    if (planError) throw planError
    if (!plan) return NextResponse.json({ error: 'Paket tidak ditemukan atau sudah tidak aktif.' }, { status: 404 })
    if (plan.price <= 0) return NextResponse.json({ error: 'Paket gratis tidak memerlukan pembayaran.' }, { status: 400 })

    const config = getMidtransConfig()

    // Check active pending payment across ALL plans for this owner to prevent orphaned orders / double-charge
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

      // 1. Reuse if recentPayment is for the same plan & exact same method (and bank)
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
        })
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
          })
        }
      }

      const alreadyCharged = Boolean(recentPayment.snap_token || recentPayment.gateway_transaction_id)

      // 2. If same plan and not yet charged, attempt charging recentPayment.order_id directly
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

          await admin.from('subscription_payments').update({
            gateway_transaction_id: (chargeResult.rawData?.transaction_id as string) || null,
            snap_token: storedToken,
            snap_url: chargeResult.paymentUrl || recentPayment.snap_url,
            updated_at: new Date().toISOString(),
          }).eq('id', recentPayment.id)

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
          })
        }
      }

      // 3. Before cancelling the previous pending order, verify on Midtrans that it hasn't just settled (prevents double-charge!)
      const mtStatusRes = await fetchMidtransTransactionStatus(recentPayment.order_id, config).catch(() => null)
      const isMidtransNotFound =
        mtStatusRes !== null &&
        (mtStatusRes.status === 404 || String(mtStatusRes.data?.status_code ?? '') === '404')
      if (alreadyCharged && (!mtStatusRes || (!mtStatusRes.ok && !isMidtransNotFound))) {
        console.error('Midtrans status check failed before replacing charged pending order:', {
          orderId: recentPayment.order_id,
          status: mtStatusRes?.status ?? 'network_error',
        })
        return NextResponse.json(
          { error: 'Status tagihan sebelumnya di Midtrans belum dapat diverifikasi. Silakan coba lagi sebentar.' },
          { status: 502 },
        )
      }
      if (mtStatusRes?.ok && mtStatusRes.data) {
        const mapped = mapMidtransStatus(mtStatusRes.data.transaction_status, mtStatusRes.data.fraud_status)
        const verifiedGross = typeof mtStatusRes.data.gross_amount === 'string'
          ? Math.round(Number.parseFloat(mtStatusRes.data.gross_amount))
          : Number(mtStatusRes.data.gross_amount)
        if (mapped === 'success' && Number.isFinite(verifiedGross) && verifiedGross === recentPayment.amount) {
          await applySubscriptionPayment(admin, {
            orderId: recentPayment.order_id,
            status: 'success',
            transactionId: typeof mtStatusRes.data.transaction_id === 'string' ? mtStatusRes.data.transaction_id : null,
            paidAt: typeof mtStatusRes.data.transaction_time === 'string' ? mtStatusRes.data.transaction_time : null,
          })
          return NextResponse.json({
            error: 'Pembayaran tagihan sebelumnya sudah berhasil diterima! Halaman akan diperbarui otomatis.',
            alreadyPaid: true,
            orderId: recentPayment.order_id,
          }, { status: 409 })
        }
      }

      await cancelMidtransTransaction(recentPayment.order_id, config).catch(() => {})
      await admin.from('subscription_payments')
        .update({ status: 'cancelled', updated_at: new Date().toISOString() })
        .eq('id', recentPayment.id)
        .eq('status', 'pending')
    }

    // Create a fresh order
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

    // Create Core API charge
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
      // Mark payment as failed if Core API charge fails
      await admin.from('subscription_payments')
        .update({ status: 'failed', updated_at: new Date().toISOString() })
        .eq('id', payment.id)

      console.error('Core API charge failed:', chargeResult.errorMessage, chargeResult.rawData)
      return NextResponse.json({
        error: chargeResult.errorMessage || 'Midtrans tidak dapat memproses pembayaran. Silakan coba metode lain.',
      }, { status: 502 })
    }

    const qrCodeUrl = chargeResult.qrCodeUrl || (chargeResult.qrString ? generateQrSvgDataUrl(chargeResult.qrString) : undefined)

    // Store QRIS or VA payload in snap_token so reloads & method switches stay consistent
    const storedToken =
      paymentMethod === 'qris' && chargeResult.qrString
        ? `qris:${chargeResult.qrString}`
        : paymentMethod === 'bank_transfer' && chargeResult.vaNumber
          ? `va:${chargeResult.vaBank || bank}:${chargeResult.vaNumber}`
          : undefined

    await admin.from('subscription_payments').update({
      gateway_transaction_id: (chargeResult.rawData?.transaction_id as string) || null,
      ...(storedToken ? { snap_token: storedToken } : {}),
      ...(chargeResult.paymentUrl ? { snap_url: chargeResult.paymentUrl } : {}),
      updated_at: new Date().toISOString(),
    }).eq('id', payment.id)

    // Audit log
    try {
      await admin.from('audit_logs').insert({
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
    } catch (auditErr) {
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
    }, { status: 201 })
  } catch (error) {
    console.error('Unable to create Core API charge.', error)
    const message = error instanceof Error && error.message.includes('MIDTRANS_SERVER_KEY')
      ? 'Pembayaran belum dikonfigurasi. Hubungi administrator.'
      : 'Transaksi belum dapat dibuat. Silakan coba kembali.'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}

