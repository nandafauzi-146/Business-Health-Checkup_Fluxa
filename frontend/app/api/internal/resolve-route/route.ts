import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { decryptUrlToken } from '@/lib/url-crypto'
import { getRequestOrigin } from '@/lib/site-url'

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' }
const PROTECTED_PREFIXES = ['/owner', '/admin', '/kasir', '/super-admin'] as const

function isCrossSiteRequest(request: Request): boolean {
  const fetchSite = request.headers.get('sec-fetch-site')
  if (fetchSite && fetchSite.toLowerCase() === 'cross-site') return true

  const originHeader = request.headers.get('origin')
  if (originHeader) {
    try {
      const requestOrigin = new URL(getRequestOrigin(request)).origin
      if (new URL(originHeader).origin !== requestOrigin) return true
    } catch {
      return true
    }
  }
  return false
}

export async function POST(request: Request) {
  if (isCrossSiteRequest(request)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE_HEADERS })
  }

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400, headers: NO_STORE_HEADERS })
  }

  const rawPath =
    body && typeof body === 'object' && !Array.isArray(body)
      ? (body as { path?: unknown }).path
      : null

  if (typeof rawPath !== 'string' || !rawPath.trim()) {
    return NextResponse.json({ error: 'Invalid route token' }, { status: 400, headers: NO_STORE_HEADERS })
  }

  const decrypted = await decryptUrlToken(rawPath.trim())
  if (!decrypted) {
    return NextResponse.json({ error: 'Invalid route token' }, { status: 400, headers: NO_STORE_HEADERS })
  }

  const needsAuth = PROTECTED_PREFIXES.some(
    (prefix) => decrypted.pathname === prefix || decrypted.pathname.startsWith(`${prefix}/`)
  )
  if (needsAuth) {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS })
    }
  }

  return NextResponse.json(
    { pathname: decrypted.pathname, search: decrypted.search },
    { status: 200, headers: NO_STORE_HEADERS }
  )
}
