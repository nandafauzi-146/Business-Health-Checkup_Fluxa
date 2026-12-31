import { createHash, timingSafeEqual } from 'node:crypto'
import { generateQrSvgDataUrl } from './qr-generator'

export type MidtransPaymentStatus =
  | 'pending'
  | 'success'
  | 'failed'
  | 'expired'
  | 'cancelled'
  | 'refunded'

export function getMidtransConfig() {
  const serverKey = process.env.MIDTRANS_SERVER_KEY
  const clientKey = process.env.NEXT_PUBLIC_MIDTRANS_CLIENT_KEY ?? ''
  const isProduction = process.env.MIDTRANS_IS_PRODUCTION === 'true'

  if (!serverKey) {
    throw new Error('MIDTRANS_SERVER_KEY belum dikonfigurasi.')
  }

  return {
    serverKey,
    clientKey,
    isProduction,
    snapUrl: isProduction
      ? 'https://app.midtrans.com/snap/v1/transactions'
      : 'https://app.sandbox.midtrans.com/snap/v1/transactions',
    apiUrl: isProduction
      ? 'https://api.midtrans.com/v2'
      : 'https://api.sandbox.midtrans.com/v2',
    paymentLinkApiUrl: isProduction
      ? 'https://api.midtrans.com/v1/payment-links'
      : 'https://api.sandbox.midtrans.com/v1/payment-links',
    snapScriptUrl: isProduction
      ? 'https://app.midtrans.com/snap/snap.js'
      : 'https://app.sandbox.midtrans.com/snap/snap.js',
  }
}

export function midtransAuthorization(serverKey: string) {
  return `Basic ${Buffer.from(`${serverKey}:`).toString('base64')}`
}

export function verifyMidtransSignature(
  orderId: string,
  statusCode: string,
  grossAmount: string,
  serverKey: string,
  signatureKey: string
): boolean {
  if (!orderId || !statusCode || !grossAmount || !serverKey || !signatureKey) {
    return false
  }
  if (!/^[0-9a-f]{128}$/i.test(signatureKey)) {
    return false
  }

  const expected = createHash('sha512')
    .update(`${orderId}${statusCode}${grossAmount}${serverKey}`)
    .digest()

  let actual: Buffer
  try {
    actual = Buffer.from(signatureKey, 'hex')
  } catch {
    return false
  }

  return actual.length === expected.length && timingSafeEqual(actual, expected)
}

export function isPartialDisputeStatus(status: unknown): boolean {
  if (typeof status !== 'string') return false
  const normalized = status.toLowerCase()
  return normalized === 'partial_refund' || normalized === 'partial_chargeback'
}

export function parseMidtransTimestamp(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(trimmed)
    ? `${trimmed.replace(' ', 'T')}+07:00`
    : trimmed
  const parsed = Date.parse(normalized)
  if (!Number.isFinite(parsed)) return null
  return new Date(parsed).toISOString()
}

export function verifyMidtransTransactionMatch(
  result: Record<string, unknown>,
  payment: { order_id: string; amount: number }
): boolean {
  if (!payment.order_id || !Number.isSafeInteger(payment.amount) || payment.amount <= 0) {
    return false
  }
  if (result.order_id !== payment.order_id) {
    return false
  }
  if (result.currency && String(result.currency).toUpperCase() !== 'IDR') {
    return false
  }

  const rawGross = result.gross_amount
  if (typeof rawGross === 'string') {
    const trimmed = rawGross.trim()
    if (!/^\d+(\.0+)?$/.test(trimmed)) return false
    const numeric = Number(trimmed)
    return Number.isSafeInteger(numeric) && numeric === payment.amount
  }
  if (typeof rawGross === 'number') {
    return Number.isInteger(rawGross) && rawGross === payment.amount
  }
  return false
}

export function mapMidtransStatus(
  transactionStatus: unknown,
  fraudStatus?: unknown
): MidtransPaymentStatus | null {
  const statusStr = typeof transactionStatus === 'string' ? transactionStatus.toLowerCase() : ''
  const fraudStr = typeof fraudStatus === 'string' ? fraudStatus.toLowerCase() : ''

  switch (statusStr) {
    case 'settlement':
      return 'success'
    case 'capture':
      if (fraudStr === 'challenge') return 'pending'
      if (fraudStr === 'deny') return 'failed'
      return 'success'
    case 'pending':
      return 'pending'
    case 'expire':
      return 'expired'
    case 'cancel':
      return 'cancelled'
    case 'deny':
    case 'failure':
      return 'failed'
    case 'refund':
    case 'chargeback':
      return 'refunded'
    default:
      return null
  }
}

export async function fetchMidtransTransactionStatus(
  orderId: string,
  config?: ReturnType<typeof getMidtransConfig>
) {
  const activeConfig = config ?? getMidtransConfig()
  const response = await fetch(
    `${activeConfig.apiUrl}/${encodeURIComponent(orderId)}/status`,
    {
      headers: {
        Authorization: midtransAuthorization(activeConfig.serverKey),
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
    }
  )

  const data = (await response.json().catch(() => null)) as Record<string, unknown> | null
  const statusCode = typeof data?.status_code === 'string' ? data.status_code : ''
  const isErrorCode = statusCode.startsWith('4') || statusCode.startsWith('5')
  if (!response.ok || !data || isErrorCode) {
    return { ok: false, status: response.status, data }
  }

  return { ok: true, status: response.status, data }
}

const MAX_QR_IMAGE_BYTES = 2 * 1024 * 1024

export function isTrustedMidtransApiUrl(rawUrl: string, config: ReturnType<typeof getMidtransConfig>): boolean {
  try {
    const parsed = new URL(rawUrl)
    const allowedOrigin = new URL(config.apiUrl).origin
    return parsed.protocol === 'https:' && parsed.origin === allowedOrigin
  } catch {
    return false
  }
}

export async function fetchMidtransQrImageBytes(
  rawUrl: string,
  config: ReturnType<typeof getMidtransConfig>
): Promise<{ buffer: ArrayBuffer; contentType: string } | null> {
  if (!isTrustedMidtransApiUrl(rawUrl, config)) return null

  const qrRes = await fetch(rawUrl, {
    headers: {
      Authorization: midtransAuthorization(config.serverKey),
      Accept: 'image/png, image/jpeg, image/webp',
    },
    redirect: 'manual',
    cache: 'no-store',
    signal: AbortSignal.timeout(10_000),
  })
  if (!qrRes.ok) return null

  const rawContentType = (qrRes.headers.get('content-type') || '').split(';')[0].trim().toLowerCase()
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(rawContentType)) {
    return null
  }

  const contentLengthHeader = qrRes.headers.get('content-length')
  if (contentLengthHeader) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10)
    if (Number.isFinite(declaredLength) && declaredLength > MAX_QR_IMAGE_BYTES) {
      return null
    }
  }

  const buffer = await qrRes.arrayBuffer()
  if (buffer.byteLength === 0 || buffer.byteLength > MAX_QR_IMAGE_BYTES) {
    return null
  }

  return { buffer, contentType: rawContentType }
}

// --- Core API v2 Charge for method-specific payment details ---

export type CoreApiChargeResult = {
  ok: boolean
  paymentMethod: string
  orderId: string
  // QRIS specific
  qrCodeUrl?: string
  qrString?: string
  paymentUrl?: string
  // Bank Transfer / VA specific
  vaNumber?: string
  vaBank?: string
  // General
  expiryTime?: string
  rawData?: Record<string, unknown>
  errorMessage?: string
}

export type SupportedBank = 'bca' | 'bni' | 'bri' | 'permata'
export const SUPPORTED_BANKS: SupportedBank[] = ['bca', 'bni', 'bri', 'permata']
export const BANK_LABELS: Record<SupportedBank, string> = {
  bca: 'BCA',
  bni: 'BNI',
  bri: 'BRI',
  permata: 'Permata',
}

export async function createCoreApiCharge(
  orderId: string,
  grossAmount: number,
  paymentMethod: 'qris' | 'bank_transfer',
  customerName: string,
  customerEmail: string,
  itemName: string,
  bank?: SupportedBank,
  config?: ReturnType<typeof getMidtransConfig>,
  customerPhone?: string
): Promise<CoreApiChargeResult> {
  const activeConfig = config ?? getMidtransConfig()

  // Build payment-type-specific payload
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const payload: Record<string, any> = {
    payment_type: paymentMethod === 'qris' ? 'qris' : 'bank_transfer',
    transaction_details: {
      order_id: orderId,
      gross_amount: grossAmount,
    },
    customer_details: {
      first_name: customerName,
      email: customerEmail,
      ...(customerPhone ? { phone: customerPhone } : {}),
    },
    item_details: [{
      id: 'subscription',
      price: grossAmount,
      quantity: 1,
      name: itemName.slice(0, 50),
    }],
  }

  if (paymentMethod === 'qris') {
    payload.qris = { acquirer: 'gopay' }
  } else if (paymentMethod === 'bank_transfer' && bank) {
    payload.bank_transfer = { bank }
  }

  // Add custom expiry (24 hours from creation)
  payload.custom_expiry = {
    expiry_duration: 1440, // 24 hours in minutes
    unit: 'minute',
  }

  let response: Response
  try {
    response = await fetch(`${activeConfig.apiUrl}/charge`, {
      method: 'POST',
      headers: {
        Authorization: midtransAuthorization(activeConfig.serverKey),
        'Content-Type': 'application/json',
        Accept: 'application/json',
        'Idempotency-Key': orderId,
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    })
  } catch (err) {
    console.error('Midtrans Core API charge request failed:', err)
    return {
      ok: false,
      paymentMethod,
      orderId,
      errorMessage: 'Midtrans tidak dapat dijangkau.',
    }
  }

  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>

  const statusCode = typeof data.status_code === 'string' ? data.status_code : ''
  const isErrorStatusCode = statusCode.startsWith('4') || statusCode.startsWith('5')
  if (!response.ok || isErrorStatusCode) {
    return {
      ok: false,
      paymentMethod,
      orderId,
      errorMessage: typeof data.status_message === 'string'
        ? data.status_message
        : 'Midtrans charge gagal.',
      rawData: data,
    }
  }

  const result: CoreApiChargeResult = {
    ok: true,
    paymentMethod,
    orderId,
    expiryTime: typeof data.expiry_time === 'string' ? data.expiry_time : undefined,
    rawData: data,
  }

  // Extract QRIS details: QR image (with Server Key), raw qr_string, and alternative payment url
  if (paymentMethod === 'qris') {
    if (typeof data.qr_string === 'string') {
      result.qrString = data.qr_string
    }

    const actions = Array.isArray(data.actions) ? data.actions as Record<string, unknown>[] : []
    const generateQr = actions.find(
      (a) => a.name === 'generate-qr-code' && typeof a.url === 'string'
    )
    const deeplink = actions.find(
      (a) => (a.name === 'deeplink-redirect' || a.name === 'qr-code-url') && typeof a.url === 'string'
    )
    if (deeplink && typeof deeplink.url === 'string') {
      result.paymentUrl = deeplink.url
    }

    // Direct Midtrans QR-code endpoint requires HTTP Basic Auth with Server Key.
    // Fetch on the server using Server Key and encode to base64 Data URL so the frontend browser can render without 401.
    if (generateQr && typeof generateQr.url === 'string') {
      try {
        const fetched = await fetchMidtransQrImageBytes(generateQr.url, activeConfig)
        if (fetched) {
          const base64 = Buffer.from(fetched.buffer).toString('base64')
          result.qrCodeUrl = `data:${fetched.contentType};base64,${base64}`
        }
      } catch (qrErr) {
        console.error('Failed to fetch QRIS image directly from Midtrans:', qrErr)
      }
    }

    // High-fidelity fallback: Generate QR Code SVG Data URL from raw EMVCo qr_string if direct image fetch failed
    if (!result.qrCodeUrl && result.qrString) {
      try {
        result.qrCodeUrl = generateQrSvgDataUrl(result.qrString)
      } catch (qrGenErr) {
        console.error('Failed to generate fallback QR SVG:', qrGenErr)
      }
    }
  }

  // Extract VA number from va_numbers array
  if (paymentMethod === 'bank_transfer') {
    const vaNumbers = Array.isArray(data.va_numbers) ? data.va_numbers as Record<string, unknown>[] : []
    if (vaNumbers.length > 0) {
      result.vaNumber = typeof vaNumbers[0].va_number === 'string' ? vaNumbers[0].va_number : undefined
      result.vaBank = typeof vaNumbers[0].bank === 'string' ? vaNumbers[0].bank : undefined
    }
    // Permata uses permata_va_number at top level
    if (!result.vaNumber && typeof data.permata_va_number === 'string') {
      result.vaNumber = data.permata_va_number
      result.vaBank = 'permata'
    }
    if (!result.vaNumber) {
      return {
        ok: false,
        paymentMethod,
        orderId,
        errorMessage: typeof data.status_message === 'string'
          ? data.status_message
          : 'Nomor Virtual Account tidak tersedia dari Midtrans.',
        rawData: data,
      }
    }
  }

  if (paymentMethod === 'qris' && !result.qrCodeUrl && !result.qrString) {
    return {
      ok: false,
      paymentMethod,
      orderId,
      errorMessage: typeof data.status_message === 'string'
        ? data.status_message
        : 'Kode QRIS tidak tersedia dari Midtrans.',
      rawData: data,
    }
  }

  return result
}

export async function extractQrisDetailsFromMidtrans(
  data: Record<string, unknown>,
  serverKey: string,
  config?: ReturnType<typeof getMidtransConfig>
): Promise<{ qrCodeUrl?: string; qrString?: string; paymentUrl?: string }> {
  const qrString = typeof data.qr_string === 'string' ? data.qr_string : undefined
  const actions = Array.isArray(data.actions) ? data.actions as Record<string, unknown>[] : []
  const generateQr = actions.find(
    (a) => a.name === 'generate-qr-code' && typeof a.url === 'string'
  )
  const deeplink = actions.find(
    (a) => (a.name === 'deeplink-redirect' || a.name === 'qr-code-url') && typeof a.url === 'string'
  )
  const paymentUrl = deeplink && typeof deeplink.url === 'string' ? deeplink.url : undefined

  let qrCodeUrl: string | undefined

  if (generateQr && typeof generateQr.url === 'string') {
    try {
      const activeConfig = config ?? { ...getMidtransConfig(), serverKey }
      const fetched = await fetchMidtransQrImageBytes(generateQr.url, activeConfig)
      if (fetched) {
        const base64 = Buffer.from(fetched.buffer).toString('base64')
        qrCodeUrl = `data:${fetched.contentType};base64,${base64}`
      }
    } catch (err) {
      console.warn('Error fetching QR image from Midtrans endpoint:', err)
    }
  }

  if (!qrCodeUrl && qrString) {
    try {
      qrCodeUrl = generateQrSvgDataUrl(qrString)
    } catch (err) {
      console.error('Error generating fallback QR SVG from qrString:', err)
    }
  }

  return { qrCodeUrl, qrString, paymentUrl }
}

export async function cancelMidtransTransaction(
  orderId: string,
  config?: ReturnType<typeof getMidtransConfig>
) {
  const activeConfig = config ?? getMidtransConfig()
  try {
    const response = await fetch(
      `${activeConfig.apiUrl}/${encodeURIComponent(orderId)}/cancel`,
      {
        method: 'POST',
        headers: {
          Authorization: midtransAuthorization(activeConfig.serverKey),
          Accept: 'application/json',
        },
        cache: 'no-store',
        signal: AbortSignal.timeout(10_000),
      }
    )
    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
    const statusCode = typeof data.status_code === 'string' ? data.status_code : ''
    const isErrorCode = statusCode.startsWith('4') || statusCode.startsWith('5')
    return { ok: response.ok && !isErrorCode, status: response.status, statusCode }
  } catch (err) {
    console.error('Midtrans cancel request failed:', err)
    return { ok: false, status: 502, statusCode: '' }
  }
}

// --- Midtrans Payment Link API (v1) ---

export type MidtransPaymentLinkItem = {
  id: string
  name: string
  price: number
  quantity: number
  brand?: string
  category?: string
  merchant_name?: string
}

export type MidtransPaymentLinkPayload = {
  transaction_details: {
    order_id: string
    gross_amount: number
    payment_link_id?: string
  }
  title: string
  item_details?: MidtransPaymentLinkItem[]
  usage_limit?: number
  expiry?: {
    start_time?: string
    duration: number
    unit: 'days' | 'hours' | 'minutes'
  }
  customer_required?: boolean
  customer_details?: {
    first_name?: string
    last_name?: string
    email?: string
    phone?: string
    notes?: string
  }
  enabled_payments?: string[]
}

export type MidtransPaymentLinkResult = {
  ok: boolean
  status: number
  orderId?: string
  paymentUrl?: string
  qrUrl?: string
  errorMessage?: string
  raw?: unknown
}

export async function createMidtransPaymentLink(
  payload: MidtransPaymentLinkPayload,
  config?: ReturnType<typeof getMidtransConfig>
): Promise<MidtransPaymentLinkResult> {
  const activeConfig = config ?? getMidtransConfig()

  try {
    const response = await fetch(activeConfig.paymentLinkApiUrl, {
      method: 'POST',
      headers: {
        Authorization: midtransAuthorization(activeConfig.serverKey),
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    })

    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>

    if (!response.ok || !data.payment_url) {
      const errorMsg =
        (Array.isArray(data.error_messages) ? (data.error_messages as string[]).join(', ') : null) ||
        (typeof data.message === 'string' ? data.message : null) ||
        (typeof data.status_message === 'string' ? data.status_message : null) ||
        `Midtrans Payment Link API error (${response.status})`

      return {
        ok: false,
        status: response.status,
        orderId: payload.transaction_details.order_id,
        errorMessage: errorMsg,
        raw: data,
      }
    }

    return {
      ok: true,
      status: response.status,
      orderId: typeof data.order_id === 'string' ? data.order_id : payload.transaction_details.order_id,
      paymentUrl: data.payment_url as string,
      qrUrl: typeof data.qr_url === 'string' ? data.qr_url : undefined,
      raw: data,
    }
  } catch (err) {
    return {
      ok: false,
      status: 500,
      orderId: payload.transaction_details.order_id,
      errorMessage: err instanceof Error ? err.message : 'Koneksi ke Midtrans Payment Link gagal.',
    }
  }
}

export async function getMidtransPaymentLink(
  orderId: string,
  config?: ReturnType<typeof getMidtransConfig>
): Promise<{ ok: boolean; status: number; data?: Record<string, unknown>; error?: string }> {
  const activeConfig = config ?? getMidtransConfig()

  try {
    const response = await fetch(`${activeConfig.paymentLinkApiUrl}/${encodeURIComponent(orderId)}`, {
      headers: {
        Authorization: midtransAuthorization(activeConfig.serverKey),
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    })

    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (!response.ok) {
      return { ok: false, status: response.status, error: (data.message as string) || 'Payment Link tidak ditemukan.' }
    }

    return { ok: true, status: response.status, data }
  } catch (err) {
    return { ok: false, status: 500, error: err instanceof Error ? err.message : 'Koneksi ke Midtrans gagal.' }
  }
}

export async function deleteMidtransPaymentLink(
  orderId: string,
  config?: ReturnType<typeof getMidtransConfig>
): Promise<{ ok: boolean; status: number; message?: string }> {
  const activeConfig = config ?? getMidtransConfig()

  try {
    const response = await fetch(`${activeConfig.paymentLinkApiUrl}/${encodeURIComponent(orderId)}`, {
      method: 'DELETE',
      headers: {
        Authorization: midtransAuthorization(activeConfig.serverKey),
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(12_000),
    })

    const data = (await response.json().catch(() => ({}))) as Record<string, unknown>
    return {
      ok: response.ok,
      status: response.status,
      message: typeof data.message === 'string' ? data.message : undefined,
    }
  } catch {
    return { ok: false, status: 500 }
  }
}
