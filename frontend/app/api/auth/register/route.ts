import { NextResponse } from 'next/server'
import { getSupabaseAdminClient } from '@backend/index'

const RATE_WINDOW_MS = 10 * 60 * 1000
const RATE_MAX_REQUESTS = 5
const MAX_BODY_BYTES = 8 * 1024
const registerRateStore = new Map<string, number[]>()

function extractClientIp(request: Request): string {
  const vercelIp = request.headers.get('x-vercel-forwarded-for')?.split(',').pop()?.trim()
  if (vercelIp) return vercelIp
  const cfIp = request.headers.get('cf-connecting-ip')?.trim()
  if (cfIp) return cfIp
  const realIp = request.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  const forwarded = request.headers.get('x-forwarded-for')?.split(',').pop()?.trim()
  return forwarded || 'unknown-client'
}

function isRegisterRateLimited(ip: string): boolean {
  const now = Date.now()
  if (registerRateStore.size > 1000) {
    for (const [key, list] of registerRateStore.entries()) {
      const fresh = list.filter((ts) => now - ts < RATE_WINDOW_MS)
      if (fresh.length === 0) registerRateStore.delete(key)
      else registerRateStore.set(key, fresh)
    }
  }
  const timestamps = (registerRateStore.get(ip) ?? []).filter((ts) => now - ts < RATE_WINDOW_MS)
  if (timestamps.length >= RATE_MAX_REQUESTS) {
    registerRateStore.set(ip, timestamps)
    return true
  }
  timestamps.push(now)
  registerRateStore.set(ip, timestamps)
  return false
}

function getAdminClient() {
  return getSupabaseAdminClient()
}

async function upsertRegistrationProfile(
  adminClient: ReturnType<typeof getAdminClient>,
  userId: string,
  fullName: string,
  phone: string | null,
  email: string,
  registrationPath: 'subscribe' | 'trial',
) {
  let businessId: string | null = null
  const { data: business, error: businessError } = await adminClient
    .from('businesses')
    .upsert(
      { owner_id: userId, name: `Bisnis ${fullName}` },
      { onConflict: 'owner_id' },
    )
    .select('id')
    .maybeSingle()

  if (businessError) {
    throw businessError
  }
  if (business?.id) {
    businessId = business.id
  }

  const profileWithApproval: Record<string, unknown> = {
    id: userId,
    full_name: fullName,
    role: 'owner',
    phone,
    email,
    registration_path: registrationPath,
    approval_status: 'pending',
    approved_at: null,
    trial_started_at: null,
    trial_ends_at: null,
    updated_at: new Date().toISOString(),
  }

  if (businessId) {
    profileWithApproval.business_id = businessId
  }

  const { error } = await adminClient.from('profiles').upsert(profileWithApproval)
  if (error) throw error
}

export async function POST(request: Request) {
  try {
    const contentLength = Number(request.headers.get('content-length') || '0')
    if (contentLength > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Ukuran data pendaftaran terlalu besar.' }, { status: 413 })
    }

    const clientIp = extractClientIp(request)
    if (isRegisterRateLimited(clientIp)) {
      return NextResponse.json(
        { error: 'Terlalu banyak percobaan pendaftaran. Silakan coba lagi beberapa menit lagi.' },
        { status: 429 },
      )
    }

    let rawText: string
    try {
      rawText = await request.text()
    } catch {
      return NextResponse.json({ error: 'Data pendaftaran tidak dapat dibaca.' }, { status: 400 })
    }
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Ukuran data pendaftaran terlalu besar.' }, { status: 413 })
    }

    let body: unknown
    try {
      body = JSON.parse(rawText)
    } catch {
      return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 })
    }
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return NextResponse.json({ error: 'Data pendaftaran tidak valid.' }, { status: 400 })
    }

    const { full_name, email, password, phone, registration_path } = body as Record<string, unknown>
    if (typeof full_name !== 'string' || full_name.trim().length < 2 || full_name.trim().length > 120) {
      return NextResponse.json({ error: 'Nama harus diisi (2–120 karakter).' }, { status: 400 })
    }
    if (
      typeof email !== 'string' ||
      email.trim().length > 254 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
    ) {
      return NextResponse.json({ error: 'Masukkan alamat email yang valid.' }, { status: 400 })
    }
    if (
      typeof password !== 'string' ||
      password.trim().length < 8 ||
      password.length > 72
    ) {
      return NextResponse.json({ error: 'Kata sandi harus terdiri dari 8–72 karakter non-spasi.' }, { status: 400 })
    }
    if (phone !== undefined && phone !== null && (typeof phone !== 'string' || phone.length > 32)) {
      return NextResponse.json({ error: 'Nomor telepon tidak valid.' }, { status: 400 })
    }

    const validPath: 'subscribe' | 'trial' =
      registration_path === 'subscribe' ? 'subscribe' : 'trial'

    const normalizedEmail = email.trim().toLowerCase()
    const normalizedPhone = typeof phone === 'string' ? phone.trim() || null : null
    const adminClient = getAdminClient()

    // NOTE: Email confirmation tetap mengikuti konfigurasi alur onboarding Fluxa;
    // samarkan pesan error agar tidak membuka enumerasi email terdaftar.
    const { data: authData, error: authError } = await adminClient.auth.admin.createUser({
      email: normalizedEmail,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: full_name.trim(),
        phone: normalizedPhone,
        onboarding_tour_pending: true,
      },
    })

    if (authError) {
      console.warn('Registration auth createUser rejected:', authError.code || authError.message)
      return NextResponse.json({
        error: 'Pendaftaran belum dapat diproses. Periksa kembali data Anda atau coba masuk.',
      }, { status: 400 })
    }

    const user = authData.user

    try {
      await upsertRegistrationProfile(
        adminClient,
        user.id,
        full_name.trim(),
        normalizedPhone,
        normalizedEmail,
        validPath,
      )
    } catch (profileError) {
      const { error: cleanupError } = await adminClient.auth.admin.deleteUser(user.id)
      if (cleanupError) {
        console.error('Unable to remove account after profile creation failed.', cleanupError)
      }

      console.error('Unable to create pending registration profile.', profileError)
      return NextResponse.json(
        { error: 'Pendaftaran belum dapat disimpan. Silakan coba lagi beberapa saat.' },
        { status: 500 },
      )
    }

    return NextResponse.json(
      {
        success: true,
        approvalStatus: 'pending',
        registrationPath: validPath,
        userId: user.id,
      },
      { status: 201 },
    )
  } catch (error) {
    console.error('Registration request failed.', error)
    return NextResponse.json({ error: 'Terjadi kendala saat memproses pendaftaran.' }, { status: 500 })
  }
}
