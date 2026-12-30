/**
 * frontend/lib/site-url.ts
 *
 * Centralized site URL helper for FLUXA application navigation and callbacks.
 * Official production URL: https://business-health-checkup-fluxa.vercel.app
 */

export const PRODUCTION_SITE_URL = 'https://business-health-checkup-fluxa.vercel.app'
export const DEFAULT_LOCAL_URL = 'http://localhost:3000'

function getAllowedOrigins(): Set<string> {
  const allowed = new Set<string>([PRODUCTION_SITE_URL, 'https://fluxa.id', 'https://www.fluxa.id'])

  const addIfValid = (raw?: string | null) => {
    if (!raw?.trim()) return
    try {
      const normalized = raw.startsWith('http://') || raw.startsWith('https://') ? raw : `https://${raw}`
      allowed.add(new URL(normalized).origin)
    } catch {
      // ignore invalid URL env
    }
  }

  addIfValid(process.env.NEXT_PUBLIC_SITE_URL)
  addIfValid(process.env.VERCEL_PROJECT_PRODUCTION_URL)
  addIfValid(process.env.VERCEL_URL)

  if (process.env.NODE_ENV !== 'production') {
    allowed.add('http://localhost:3000')
    allowed.add('http://127.0.0.1:3000')
  }

  return allowed
}

function isTrustedOrigin(origin: string): boolean {
  try {
    const parsed = new URL(origin)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
    const allowed = getAllowedOrigins()
    if (allowed.has(parsed.origin)) return true
    if (process.env.NODE_ENV !== 'production' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
      return true
    }
    return false
  } catch {
    return false
  }
}

function normalizeEnvOrigin(raw?: string | null): string | null {
  if (!raw?.trim()) return null
  const trimmed = raw.trim()
  const withScheme = trimmed.startsWith('http://') || trimmed.startsWith('https://')
    ? trimmed
    : `https://${trimmed}`
  try {
    return new URL(withScheme).origin
  } catch {
    return null
  }
}

export function getSiteUrl(): string {
  const configured = normalizeEnvOrigin(process.env.NEXT_PUBLIC_SITE_URL)
  if (configured) {
    return configured
  }

  if (typeof window !== 'undefined' && window.location?.origin) {
    return window.location.origin.replace(/\/+$/, '')
  }

  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    return normalizeEnvOrigin(process.env.VERCEL_PROJECT_PRODUCTION_URL) ?? PRODUCTION_SITE_URL
  }

  if (process.env.VERCEL_URL) {
    return normalizeEnvOrigin(process.env.VERCEL_URL) ?? PRODUCTION_SITE_URL
  }

  if (process.env.NODE_ENV === 'production') {
    return PRODUCTION_SITE_URL
  }

  return DEFAULT_LOCAL_URL
}

/**
 * Resolves the request origin safely against an explicit allowlist,
 * preventing Host/Origin header injection and Open Redirect attacks.
 */
export function getRequestOrigin(request?: Request): string {
  const configured = normalizeEnvOrigin(process.env.NEXT_PUBLIC_SITE_URL)
  const isProd = process.env.NODE_ENV === 'production'

  if (configured && (isProd || !configured.includes('localhost'))) {
    return configured
  }

  if (request) {
    try {
      const parsed = new URL(request.url)
      if (parsed.origin && isTrustedOrigin(parsed.origin)) {
        return parsed.origin
      }
    } catch {
      // ignore parsing error
    }

    const forwardedHost = request.headers.get('x-forwarded-host')?.split(',')[0].trim()
    const forwardedProto = request.headers.get('x-forwarded-proto')?.split(',')[0].trim() === 'http' ? 'http' : 'https'
    if (forwardedHost && /^[a-z0-9.-]+(:\d{1,5})?$/i.test(forwardedHost)) {
      const candidate = `${forwardedProto}://${forwardedHost}`
      if (isTrustedOrigin(candidate)) {
        try {
          return new URL(candidate).origin
        } catch {
          // ignore invalid candidate
        }
      }
    }
  }

  return getSiteUrl()
}

export function getAbsoluteUrl(path: string, request?: Request): string {
  const base = request ? getRequestOrigin(request) : getSiteUrl()
  const cleanPath = path.startsWith('/') ? path : `/${path}`
  return `${base}${cleanPath}`
}
