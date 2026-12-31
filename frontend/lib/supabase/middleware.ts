import { createServerClient } from '@supabase/ssr'
import { NextResponse, type NextRequest } from 'next/server'
import { Database } from './types'

export interface UpdateSessionOptions {
  rewriteUrl?: URL
  resolvedPathname?: string
  resolvedSearch?: string
  isEncryptedRoute?: boolean
}

export async function updateSession(request: NextRequest, options?: UpdateSessionOptions) {
  const buildRequestHeaders = () => {
    const requestHeaders = new Headers(request.headers)
    requestHeaders.set('x-pathname', options?.resolvedPathname ?? request.nextUrl.pathname)
    requestHeaders.set('x-search', options?.resolvedSearch ?? request.nextUrl.search)
    return requestHeaders
  }

  const createBaseResponse = () => {
    const response = options?.rewriteUrl
      ? NextResponse.rewrite(options.rewriteUrl, {
          request: {
            headers: buildRequestHeaders(),
          },
        })
      : NextResponse.next({
          request: {
            headers: buildRequestHeaders(),
          },
        })
    if (options?.isEncryptedRoute) {
      response.headers.set('Referrer-Policy', 'no-referrer')
      response.headers.set('X-Robots-Tag', 'noindex, nofollow')
    }
    return response
  }

  let supabaseResponse = createBaseResponse()

  const supabase = createServerClient<Database>(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return request.cookies.getAll()
        },
        setAll(cookiesToSet) {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value))
          supabaseResponse = createBaseResponse()
          cookiesToSet.forEach(({ name, value, options: cookieOptions }) =>
            supabaseResponse.cookies.set(name, value, cookieOptions)
          )
        },
      },
    }
  )

  // Do not run code between createServerClient and supabase.auth.getUser().
  // A simple mistake could make it very hard to debug issues with users being randomly logged out.
  await supabase.auth.getUser()

  return supabaseResponse
}
