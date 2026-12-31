import 'server-only'
import { getSiteUrl } from '@/lib/site-url'

interface RegistrationApprovalEmail {
  userId?: string
  email: string
  fullName: string | null | undefined
  trialEndsAt: string
}

type ResendResult =
  | { sent: true }
  | { sent: false; message: string }

function escapeHtml(value: unknown) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;')
}

function safeFormatDate(value: string): string {
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return '7 hari ke depan'
  return new Intl.DateTimeFormat('id-ID', {
    dateStyle: 'long',
    timeZone: 'Asia/Jakarta',
  }).format(parsed)
}

export async function sendRegistrationApprovalEmail({
  userId,
  email,
  fullName,
  trialEndsAt,
}: RegistrationApprovalEmail): Promise<ResendResult> {
  const apiKey = process.env.RESEND_API_KEY
  const from = process.env.RESEND_FROM_EMAIL
  if (!apiKey || !from) {
    return {
      sent: false,
      message: 'Email belum dikirim. Lengkapi RESEND_API_KEY dan RESEND_FROM_EMAIL di environment server.',
    }
  }

  const rawSiteUrl = getSiteUrl().replace(/\/+$/, '')
  const loginUrl = /^https?:\/\//i.test(rawSiteUrl) ? `${rawSiteUrl}/login` : 'https://business-health-checkup-fluxa.vercel.app/login'
  const safeLoginUrl = escapeHtml(loginUrl)
  const trialEndDate = safeFormatDate(trialEndsAt)
  const displayName = (fullName || 'Pemilik Bisnis').trim() || 'Pemilik Bisnis'
  const safeName = escapeHtml(displayName)

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  }
  if (userId) {
    headers['Idempotency-Key'] = `fluxa-registration-approval-${userId}`
  }

  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      from,
      to: [email],
      subject: 'Pendaftaran Fluxa Anda telah disetujui',
      text: [
        `Halo ${displayName},`,
        '',
        'Kabar baik! Pendaftaran akun Fluxa Anda telah disetujui.',
        `Masa uji coba gratis Anda aktif sampai ${trialEndDate}.`,
        '',
        `Masuk ke akun Anda: ${loginUrl}`,
        '',
        'Terima kasih telah menggunakan Fluxa.',
      ].join('\n'),
      html: `
        <div style="background:#f4f7fb;padding:32px 16px;font-family:Arial,sans-serif;color:#172033">
          <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #e5eaf2;border-radius:16px;padding:32px">
            <p style="margin:0 0 24px;color:#315efb;font-size:20px;font-weight:700">Fluxa</p>
            <h1 style="margin:0 0 16px;font-size:24px">Pendaftaran Anda disetujui</h1>
            <p style="font-size:15px;line-height:1.6">Halo ${safeName}, pendaftaran akun Fluxa Anda sudah disetujui. Anda kini dapat masuk dan mulai menggunakan layanan Fluxa.</p>
            <p style="font-size:15px;line-height:1.6">Masa uji coba gratis Anda aktif sampai <strong>${escapeHtml(trialEndDate)}</strong>.</p>
            <p style="margin:28px 0">
              <a href="${safeLoginUrl}" style="display:inline-block;background:#315efb;color:#fff;text-decoration:none;padding:12px 20px;border-radius:9px;font-weight:700">Masuk ke Fluxa</a>
            </p>
            <p style="margin:24px 0 0;color:#667085;font-size:13px;line-height:1.6">Jika Anda tidak merasa mendaftar di Fluxa, silakan abaikan email ini.</p>
          </div>
        </div>
      `,
    }),
    signal: AbortSignal.timeout(10000),
  })

  if (!response.ok) {
    const errorText = await response.text()
    throw new Error(`Resend request failed (${response.status}): ${errorText.slice(0, 500)}`)
  }

  return { sent: true }
}
