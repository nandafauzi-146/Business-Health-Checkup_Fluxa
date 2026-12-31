import { NextResponse, type NextRequest } from 'next/server'
import { updateSession } from '@/lib/supabase/middleware'
import {
  ENCRYPTED_ROUTE_PREFIX,
  decryptUrlToken,
  encryptUrlPath,
  shouldEncryptIncomingUrl,
  stripInternalParams,
} from '@/lib/url-crypto'

export async function proxy(request: NextRequest) {
  const pathname = request.nextUrl.pathname
  const method = request.method.toUpperCase()

  // Case A: Incoming encrypted route (/s/<token>) -> decrypt & rewrite internally
  if (pathname.startsWith(ENCRYPTED_ROUTE_PREFIX)) {
    const token = pathname.slice(ENCRYPTED_ROUTE_PREFIX.length)
    const decrypted = await decryptUrlToken(token)
    if (!decrypted) {
      return NextResponse.redirect(new URL('/', request.url), {
        status: 307,
        headers: { 'Cache-Control': 'private, no-store' },
      })
    }

    const rewriteUrl = new URL(decrypted.fullPath, request.url)
    const rscParam = request.nextUrl.searchParams.get('_rsc')
    if (rscParam !== null) {
      rewriteUrl.searchParams.set('_rsc', rscParam)
    }

    return await updateSession(request, {
      rewriteUrl,
      resolvedPathname: decrypted.pathname,
      resolvedSearch: decrypted.search,
      isEncryptedRoute: true,
    })
  }

  // Case B: Plaintext encryptable GET/HEAD route (non-Server-Action) -> redirect to /s/<token>
  if (
    (method === 'GET' || method === 'HEAD') &&
    !request.headers.get('next-action') &&
    shouldEncryptIncomingUrl(pathname, request.nextUrl.searchParams)
  ) {
    try {
      const cleanSearch = stripInternalParams(request.nextUrl.searchParams)
      const encryptedPath = await encryptUrlPath(`${pathname}${cleanSearch}`)
      return NextResponse.redirect(new URL(encryptedPath, request.url), {
        status: 307,
        headers: {
          'Cache-Control': 'private, no-store',
          'Referrer-Policy': 'no-referrer',
        },
      })
    } catch (error) {
      console.error('URL encryption failed in proxy:', error)
    }
  }

  // Case C: Public routes, APIs, OAuth callback, bare /login & /register, mutations
  return await updateSession(request)
}

export const config = {
  matcher: [
    '/',
    '/s/:path*',
    '/langganan',
    '/admin/:path*',
    '/owner/:path*',
    '/kasir/:path*',
    '/super-admin/:path*',
    '/api/:path*',
    '/auth/:path*',
    '/login',
    '/register',
    '/payment/:path*',
  ],
}
