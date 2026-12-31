import { NextResponse } from 'next/server'
import { isTurnstileTestKey } from '@/lib/turnstile'

export const dynamic = 'force-dynamic'

export async function GET() {
  const isProd = process.env.NODE_ENV === 'production'
  const hasSupabase = Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL?.trim() &&
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY?.trim() &&
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim(),
  )

  const turnstileSite = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || ''
  const turnstileSecret = process.env.TURNSTILE_SECRET_KEY?.trim() || ''
  const hasValidTurnstile = isProd
    ? Boolean(
        turnstileSite &&
        turnstileSecret &&
        !isTurnstileTestKey(turnstileSite) &&
        !isTurnstileTestKey(turnstileSecret),
      )
    : true

  const healthy = hasSupabase && hasValidTurnstile
  return NextResponse.json(
    {
      status: healthy ? 'ok' : 'degraded',
      timestamp: new Date().toISOString(),
    },
    {
      status: healthy ? 200 : 503,
      headers: { 'Cache-Control': 'no-store' },
    },
  )
}
