import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getSupabaseAdminClient } from '@backend/index'
import { getRequestOrigin } from '@/lib/site-url'

export async function GET(request: Request) {
  const requestUrl = new URL(request.url)
  const code = requestUrl.searchParams.get('code')
  const source = requestUrl.searchParams.get('source') === 'login' ? 'login' : 'register'
  const origin = getRequestOrigin(request)
  const oauthError = requestUrl.searchParams.get('error')
  const errorDescription = requestUrl.searchParams.get('error_description')

  if (oauthError || errorDescription) {
    console.error('OAuth provider error:', oauthError || errorDescription)
    if (source === 'login') {
      return NextResponse.redirect(`${origin}/login?status=oauth_error`)
    }
    return NextResponse.redirect(
      `${origin}/register?error=${encodeURIComponent('Pendaftaran dengan Google dibatalkan atau mengalami kendala.')}`
    )
  }

  if (code) {
    try {
      const supabase = await createClient()
      const { data, error } = await supabase.auth.exchangeCodeForSession(code)

      if (error) {
        console.error('OAuth exchange error:', error)
        if (source === 'login') {
          return NextResponse.redirect(`${origin}/login?status=oauth_error`)
        }
        return NextResponse.redirect(
          `${origin}/register?error=${encodeURIComponent('Gagal memverifikasi sesi Google. Silakan coba lagi.')}`
        )
      }

      const user = data.user
      if (user) {
        const adminClient = getSupabaseAdminClient()

        const { data: existingProfile, error: profileQueryError } = await adminClient
          .from('profiles')
          .select('id, full_name, role, approval_status, registration_path, business_id, email')
          .eq('id', user.id)
          .maybeSingle()

        if (profileQueryError) {
          console.error('Error fetching profile in OAuth callback:', profileQueryError)
          await supabase.auth.signOut().catch(() => {})
          return NextResponse.redirect(
            `${origin}/login?error=${encodeURIComponent('Gagal memuat profil akun Anda. Silakan coba masuk kembali.')}`
          )
        }

        const fullName =
          (user.user_metadata?.full_name as string | undefined) ||
          (user.user_metadata?.name as string | undefined) ||
          user.email?.split('@')[0] ||
          'Pemilik Bisnis'
        const userEmail = user.email || ''
        const phone = (user.user_metadata?.phone as string | undefined) || null

        // Deteksi profil baru yang dibuat otomatis oleh trigger handle_new_user (role='kasir', pending, tanpa business_id/registration_path)
        const isFreshAutoProvisioned =
          existingProfile !== null &&
          existingProfile.role === 'kasir' &&
          existingProfile.approval_status === 'pending' &&
          !existingProfile.registration_path &&
          !existingProfile.business_id

        if (!existingProfile || isFreshAutoProvisioned) {
          // Saat user mencoba LOGIN memakai akun Google yang belum terdaftar:
          // bersihkan sesi dan ghost account baru, lalu arahkan ke halaman registrasi dengan notifikasi.
          if (source === 'login') {
            await supabase.auth.signOut().catch(() => {})
            if (existingProfile) {
              const { error: deleteProfileError } = await adminClient
                .from('profiles')
                .delete()
                .eq('id', user.id)
              if (deleteProfileError) {
                console.warn('Unable to delete auto-provisioned profile on unregistered Google login:', deleteProfileError.message)
              }
            }
            const { error: deleteAuthError } = await adminClient.auth.admin.deleteUser(user.id)
            if (deleteAuthError) {
              console.warn('Unable to delete auto-provisioned auth user on unregistered Google login:', deleteAuthError.message)
            }
            return NextResponse.redirect(`${origin}/register?notice=unregistered`)
          }

          const nowIso = new Date().toISOString()
          const profilePayload = {
            id: user.id,
            full_name: fullName.trim(),
            role: 'owner' as const,
            phone,
            email: userEmail,
            approval_status: 'pending' as const,
            registration_path: 'trial' as const,
            updated_at: nowIso,
          }

          const { error: upsertError } = existingProfile
            ? await adminClient
                .from('profiles')
                .update(profilePayload)
                .eq('id', user.id)
            : await adminClient
                .from('profiles')
                .insert({ ...profilePayload, created_at: nowIso })

          if (upsertError) {
            console.error('Error provisioning profile for Google OAuth user:', upsertError)
            await supabase.auth.signOut().catch(() => {})
            return NextResponse.redirect(
              `${origin}/register?error=${encodeURIComponent('Gagal membuat profil akun. Silakan coba lagi.')}`
            )
          }

          const { error: metadataError } = await adminClient.auth.admin.updateUserById(user.id, {
            user_metadata: {
              ...(user.user_metadata ?? {}),
              onboarding_tour_pending: true,
            },
          })
          if (metadataError) {
            console.warn('Unable to mark onboarding_tour_pending for new Google OAuth user:', metadataError.message)
          }

          // Hindari menyisipkan phone/PII berlebih ke query URL redirect
          return NextResponse.redirect(
            `${origin}/register?step=choice&fromGoogle=1&name=${encodeURIComponent(fullName.trim())}`
          )
        }

        if (existingProfile.approval_status === 'pending') {
          if (existingProfile.registration_path === 'subscribe') {
            return NextResponse.redirect(`${origin}/owner/langganan?onboard=1`)
          }
          await supabase.auth.signOut().catch(() => {})
          if (source === 'login') {
            return NextResponse.redirect(`${origin}/login?status=pending`)
          }
          return NextResponse.redirect(`${origin}/register?step=trial_submitted`)
        }

        if (existingProfile.approval_status === 'rejected') {
          await supabase.auth.signOut().catch(() => {})
          return NextResponse.redirect(`${origin}/login?status=rejected`)
        }

        // Fail-closed: only explicitly approved accounts may enter operational portals
        if (existingProfile.approval_status !== 'approved') {
          await supabase.auth.signOut().catch(() => {})
          return NextResponse.redirect(`${origin}/login?status=pending`)
        }

        const roleDestinations: Record<string, string> = {
          owner: '/owner',
          admin: '/admin',
          kasir: '/kasir',
          super_admin: '/super-admin',
        }

        const destination = roleDestinations[existingProfile.role]
        if (!destination) {
          await supabase.auth.signOut().catch(() => {})
          return NextResponse.redirect(`${origin}/login`)
        }
        return NextResponse.redirect(`${origin}${destination}`)
      }
    } catch (err) {
      console.error('Unexpected error during OAuth callback:', err)
      if (source === 'login') {
        return NextResponse.redirect(`${origin}/login?status=oauth_error`)
      }
      return NextResponse.redirect(
        `${origin}/register?error=${encodeURIComponent('Terjadi kendala saat memproses login Google.')}`
      )
    }
  }

  return NextResponse.redirect(source === 'login' ? `${origin}/login?status=oauth_error` : `${origin}/register`)
}
