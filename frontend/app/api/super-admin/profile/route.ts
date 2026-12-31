import { NextResponse } from 'next/server'
import { createClient as createSupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import {
  getSuperAdminServiceClient,
  parseJsonBody,
  requireSuperAdmin,
  writeSuperAdminAudit,
} from '@/lib/supabase/super-admin'

function createEphemeralAuthClient() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  if (!url || !anonKey) throw new Error('Konfigurasi Supabase belum lengkap.')
  return createSupabaseClient(url, anonKey, {
    auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
  })
}

export async function GET() {
  try {
    const auth = await requireSuperAdmin()
    if (auth.response) return auth.response
    if (!auth.user) return NextResponse.json({ error: 'Silakan login kembali.' }, { status: 401 })

    const supabase = await createClient()
    const { data: profile, error } = await supabase.from('profiles')
      .select('full_name, phone, created_at')
      .eq('id', auth.user.id)
      .single()
    if (error) throw error
    return NextResponse.json({
      profile: { ...profile, email: auth.user.email ?? '' },
    })
  } catch (error) {
    console.error('Unable to load Super Admin profile.', error)
    return NextResponse.json({ error: 'Profil belum dapat dimuat.' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await requireSuperAdmin()
    if (auth.response) return auth.response
    if (!auth.actorId || !auth.user || !auth.user.email) {
      return NextResponse.json({ error: 'Sesi Super Admin tidak valid.' }, { status: 401 })
    }

    const parsed = await parseJsonBody(request)
    if (!parsed.ok) return parsed.response
    const input = parsed.data
    const fullName = typeof input.full_name === 'string' ? input.full_name.trim() : ''
    const phone = typeof input.phone === 'string' ? input.phone.trim() : ''
    const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : ''
    const currentPassword = input.currentPassword
    const newPassword = typeof input.newPassword === 'string' ? input.newPassword : undefined
    if (fullName.length < 2 || fullName.length > 120 || phone.length > 32
      || email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
      || (newPassword !== undefined && (newPassword.length < 12 || newPassword.length > 72))) {
      return NextResponse.json({ error: 'Nama, email, telepon, atau kata sandi tidak valid.' }, { status: 400 })
    }

    const user = auth.user
    const currentEmail = user.email!
    const supabase = await createClient()
    const emailChanged = email !== currentEmail.toLowerCase()
    const passwordChanged = typeof newPassword === 'string' && newPassword.length > 0

    if (emailChanged || passwordChanged) {
      if (typeof currentPassword !== 'string' || currentPassword.length === 0) {
        return NextResponse.json({ error: 'Masukkan kata sandi saat ini untuk mengubah kredensial.' }, { status: 400 })
      }
      // Ephemeral non-cookie client so re-auth does not mutate session cookies
      const reauthClient = createEphemeralAuthClient()
      const { error: reauthError } = await reauthClient.auth.signInWithPassword({
        email: currentEmail,
        password: currentPassword,
      })
      if (reauthError) return NextResponse.json({ error: 'Autentikasi ulang gagal. Periksa kata sandi saat ini.' }, { status: 401 })
    }

    const { data: previous, error: previousError } = await supabase.from('profiles')
      .select('full_name, phone')
      .eq('id', user.id)
      .single()
    if (previousError) throw previousError

    const changes: Record<string, string | null> = {}
    const oldValues: Record<string, string | null> = {}

    const { error: profileError } = await supabase.from('profiles')
      .update({ full_name: fullName, phone: phone || null, updated_at: new Date().toISOString() })
      .eq('id', user.id)
    if (profileError) throw profileError

    if (previous.full_name !== fullName) {
      oldValues.full_name = previous.full_name
      changes.full_name = fullName
    }
    if ((previous.phone ?? '') !== phone) {
      oldValues.phone = previous.phone
      changes.phone = phone || null
    }

    let credentialError: Error | null = null
    if (emailChanged) {
      const { error } = await supabase.auth.updateUser({ email })
      if (error) {
        credentialError = error
      } else {
        oldValues.email = currentEmail
        changes.email_change_requested = email
      }
    }
    if (!credentialError && passwordChanged) {
      const { error } = await supabase.auth.updateUser({ password: newPassword })
      if (error) {
        credentialError = error
      } else {
        changes.password_changed = 'true'
      }
    }

    if (Object.keys(changes).length) {
      await writeSuperAdminAudit(
        getSuperAdminServiceClient(),
        auth.actorId,
        emailChanged || passwordChanged ? 'SUPER_ADMIN_CREDENTIALS_UPDATED' : 'SUPER_ADMIN_PROFILE_UPDATED',
        user.id,
        oldValues,
        changes,
      )
    }

    if (credentialError) {
      throw credentialError
    }

    return NextResponse.json({
      success: true,
      emailVerificationRequired: emailChanged,
      message: emailChanged
        ? 'Perubahan profil tersimpan. Konfirmasi alamat email baru melalui tautan verifikasi yang dikirim.'
        : 'Profil berhasil diperbarui.',
    })
  } catch (error) {
    console.error('Unable to update Super Admin profile.', error)
    return NextResponse.json({ error: 'Perubahan profil belum dapat disimpan.' }, { status: 500 })
  }
}
