import { randomUUID } from 'node:crypto'

export const TURNSTILE_DEV_TEST_SITE_KEY = '1x00000000000000000000AA'
export const TURNSTILE_DEV_TEST_SECRET_KEY = '1x0000000000000000000000000000000AA'

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify'
const MAX_TOKEN_LENGTH = 2048

export function extractClientIp(request: Request): string {
  const vercelIp = request.headers.get('x-vercel-forwarded-for')?.split(',').pop()?.trim()
  if (vercelIp) return vercelIp
  const cfIp = request.headers.get('cf-connecting-ip')?.trim()
  if (cfIp) return cfIp
  const realIp = request.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  const forwarded = request.headers.get('x-forwarded-for')?.split(',').pop()?.trim()
  return forwarded || 'unknown-client'
}

export function isTurnstileTestKey(key: string): boolean {
  return /^[123]x0{18,}AA$/i.test(key.trim())
}

export function getTurnstileSecretKey(
  env: Record<string, string | undefined> = process.env,
): string | null {
  const configured = env.TURNSTILE_SECRET_KEY?.trim()
  if (configured) {
    if (env.NODE_ENV === 'production' && isTurnstileTestKey(configured)) {
      console.error('TURNSTILE_SECRET_KEY uses a Cloudflare test key in production.')
      return null
    }
    return configured
  }
  if (env.NODE_ENV !== 'production') return TURNSTILE_DEV_TEST_SECRET_KEY
  return null
}

export type TurnstileVerifyResult =
  | { ok: true }
  | { ok: false; status: number; error: string }

interface TurnstileSiteVerifyResponse {
  success?: boolean
  action?: string
  'error-codes'?: string[]
}

export async function verifyTurnstileToken(
  token: unknown,
  options?: { remoteIp?: string; expectedAction?: string },
): Promise<TurnstileVerifyResult> {
  if (typeof token !== 'string' || !token.trim() || token.length > MAX_TOKEN_LENGTH) {
    return {
      ok: false,
      status: 400,
      error: 'Harap selesaikan verifikasi keamanan (Turnstile) terlebih dahulu.',
    }
  }

  const secret = getTurnstileSecretKey()
  if (!secret) {
    console.error('TURNSTILE_SECRET_KEY is not configured in production.')
    return {
      ok: false,
      status: 503,
      error: 'Verifikasi keamanan belum dikonfigurasi. Hubungi administrator.',
    }
  }

  const body = new URLSearchParams({
    secret,
    response: token.trim(),
    idempotency_key: randomUUID(),
  })
  if (options?.remoteIp && options.remoteIp !== 'unknown-client') {
    body.set('remoteip', options.remoteIp)
  }

  let response: Response
  try {
    response = await fetch(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      cache: 'no-store',
      signal: AbortSignal.timeout(8_000),
    })
  } catch (err) {
    console.error('Turnstile siteverify request failed:', err instanceof Error ? err.name : 'UnknownError')
    return {
      ok: false,
      status: 502,
      error: 'Layanan verifikasi keamanan sedang sibuk. Silakan coba lagi.',
    }
  }

  if (!response.ok) {
    console.error('Turnstile siteverify returned non-OK status:', response.status)
    return {
      ok: false,
      status: 502,
      error: 'Layanan verifikasi keamanan sedang sibuk. Silakan coba lagi.',
    }
  }

  const data = (await response.json().catch(() => null)) as TurnstileSiteVerifyResponse | null
  if (!data || data.success !== true) {
    return {
      ok: false,
      status: 400,
      error: 'Verifikasi keamanan gagal atau kedaluwarsa. Silakan ulangi verifikasi.',
    }
  }

  if (
    options?.expectedAction &&
    data.action &&
    secret !== TURNSTILE_DEV_TEST_SECRET_KEY &&
    data.action !== options.expectedAction
  ) {
    return {
      ok: false,
      status: 400,
      error: 'Token verifikasi tidak sesuai. Silakan ulangi verifikasi.',
    }
  }

  return { ok: true }
}
