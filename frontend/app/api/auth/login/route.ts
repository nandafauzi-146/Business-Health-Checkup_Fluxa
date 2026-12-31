import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import type { UserRole } from '@/lib/supabase/types'
import { extractClientIp, verifyTurnstileToken } from '@/lib/turnstile'
import { encryptUrlPath } from '@/lib/url-crypto'

const RATE_WINDOW_MS = 5 * 60 * 1000
const RATE_MAX_REQUESTS = 15
const MAX_BODY_BYTES = 8 * 1024
const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' }
const loginRateStore = new Map<string, number[]>()

function isLoginRateLimited(ip: string): boolean {
  const now = Date.now()
  if (loginRateStore.size > 1000) {
    for (const [key, list] of loginRateStore.entries()) {
      const fresh = list.filter((ts) => now - ts < RATE_WINDOW_MS)
      if (fresh.length === 0) loginRateStore.delete(key)
      else loginRateStore.set(key, fresh)
    }
  }
  const timestamps = (loginRateStore.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS)
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    loginRateStore.set(ip, timestamps)
    return true
  }
  timestamps.push(now)
  loginRateStore.set(ip, timestamps)
  return false
}

function isUserRole(role: unknown): role is UserRole {
  return role === 'kasir' || role === 'admin' || role === 'owner' || role === 'super_admin'
}

export async function POST(request: Request) {
  try {
    const contentLength = Number(request.headers.get('content-length') || '0')
    if (contentLength > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: 'Ukuran data login terlalu besar.' },
        { status: 413, headers: NO_STORE_HEADERS },
      )
    }

    const clientIp = extractClientIp(request)
    if (isLoginRateLimited(clientIp)) {
      return NextResponse.json(
        { error: 'Terlalu banyak percobaan login. Silakan coba lagi beberapa menit lagi.' },
        { status: 429, headers: NO_STORE_HEADERS },
      )
    }

    let rawText: string
    try {
      rawText = await request.text()
    } catch {
      return NextResponse.json(
        { error: 'Data login tidak dapat dibaca.' },
        { status: 400, headers: NO_STORE_HEADERS },
      )
    }
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: 'Ukuran data login terlalu besar.' },
        { status: 413, headers: NO_STORE_HEADERS },
      )
    }

    let body: unknown
    try {
      body = JSON.parse(rawText)
    } catch {
      return NextResponse.json(
        { error: 'Format JSON tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS },
      )
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json(
        { error: 'Data login tidak valid.' },
        { status: 400, headers: NO_STORE_HEADERS },
      )
    }

    const { email, password, turnstileToken, redirect: rawRedirect } = body as Record<string, unknown>
    if (
      typeof email !== 'string' ||
      email.trim().length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    ) {
      return NextResponse.json(
        { error: 'Masukkan alamat email yang valid.' },
        { status: 400, headers: NO_STORE_HEADERS },
      )
    }
    if (typeof password !== 'string' || !password || password.length > 128) {
      return NextResponse.json(
        { error: 'Masukkan kata sandi Anda.' },
        { status: 400, headers: NO_STORE_HEADERS },
      )
    }

    // Verify Turnstile bot check FIRST before attempting signInWithPassword
    const verification = await verifyTurnstileToken(turnstileToken, {
      remoteIp: clientIp,
      expectedAction: 'login',
    })
    if (!verification.ok) {
      return NextResponse.json(
        { error: verification.error, turnstileError: true },
        { status: verification.status, headers: NO_STORE_HEADERS },
      )
    }

    const supabase = await createClient()
    const normalizedEmail = email.trim().toLowerCase()
    const { error: signInError } = await supabase.auth.signInWithPassword({
      email: normalizedEmail,
      password,
    })

    if (signInError) {
      return NextResponse.json(
        { error: 'Email atau kata sandi tidak valid. Coba lagi.', turnstileError: true },
        { status: 401, headers: NO_STORE_HEADERS },
      )
    }

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser()

    if (userError || !user) {
      return NextResponse.json(
        { error: 'Sesi login tidak dapat diverifikasi. Silakan coba lagi.', turnstileError: true },
        { status: 401, headers: NO_STORE_HEADERS },
      )
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, approval_status, registration_path')
      .eq('id', user.id)
      .single()

    if (profileError || !profile) {
      console.error('Login profile query error:', profileError)
      await supabase.auth.signOut().catch(() => {})
      const message = profileError?.message?.includes('approval_status')
        ? 'Sistem persetujuan belum siap. Minta administrator menerapkan migrasi database terbaru, lalu coba masuk kembali.'
        : 'Profil akses akun tidak dapat dibaca. Pastikan profil akun tersedia dan hubungi administrator.'
      return NextResponse.json(
        { error: message, turnstileError: true },
        { status: 403, headers: NO_STORE_HEADERS },
      )
    }

    if (
      profile.role === 'owner' &&
      profile.approval_status === 'pending' &&
      profile.registration_path === 'subscribe'
    ) {
      const target = '/owner/langganan?onboard=1'
      const redirectTo = await encryptUrlPath(target).catch(() => target)
      return NextResponse.json(
        {
          success: true,
          redirectTo,
          message: 'Login berhasil. Mengarahkan Anda ke pembayaran langganan...',
        },
        { status: 200, headers: NO_STORE_HEADERS },
      )
    }

    if (profile.approval_status !== 'approved') {
      await supabase.auth.signOut().catch(() => {})
      const message = profile.approval_status === 'pending'
        ? 'Akun kamu masih menunggu persetujuan Super Admin. Trial 7 hari dimulai setelah akun disetujui.'
        : profile.approval_status === 'rejected'
          ? 'Pendaftaran akun kamu ditolak. Hubungi administrator.'
          : 'Status persetujuan akun tidak valid. Hubungi administrator.'
      return NextResponse.json(
        { error: message, turnstileError: true },
        { status: 403, headers: NO_STORE_HEADERS },
      )
    }

    if (!isUserRole(profile.role)) {
      await supabase.auth.signOut().catch(() => {})
      return NextResponse.json(
        { error: 'Peran akun belum dikenali. Hubungi administrator.', turnstileError: true },
        { status: 403, headers: NO_STORE_HEADERS },
      )
    }

    const destinations: Record<UserRole, string> = {
      kasir: '/kasir',
      admin: '/admin',
      owner: '/owner',
      super_admin: '/super-admin',
    }
    const defaultDestination = destinations[profile.role]
    const redirectCandidate = typeof rawRedirect === 'string' ? rawRedirect : null
    const isSafeRelative = Boolean(
      redirectCandidate &&
      redirectCandidate.startsWith('/') &&
      !redirectCandidate.startsWith('//') &&
      (redirectCandidate.startsWith(defaultDestination) ||
        (profile.role === 'owner' &&
          (redirectCandidate.startsWith('/langganan') ||
            redirectCandidate.startsWith('/payment/finish')))),
    )
    const plainRedirectTo = isSafeRelative && redirectCandidate ? redirectCandidate : defaultDestination
    const redirectTo = await encryptUrlPath(plainRedirectTo).catch(() => plainRedirectTo)

    return NextResponse.json(
      {
        success: true,
        redirectTo,
        message: 'Login berhasil. Mengarahkan Anda ke Fluxa...',
      },
      { status: 200, headers: NO_STORE_HEADERS },
    )
  } catch (error) {
    console.error('Login request failed:', error)
    return NextResponse.json(
      { error: 'Terjadi kendala saat menghubungkan ke layanan login. Coba lagi.', turnstileError: true },
      { status: 500, headers: NO_STORE_HEADERS },
    )
  }
}
