'use client'

import { useCallback, useRef, useState, type FormEvent } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { Eye, EyeOff, LoaderCircle } from 'lucide-react'
import AuthShell from './AuthShell'
import TurnstileWidget from './TurnstileWidget'
import { createClient } from '@/lib/supabase/client'
import { getAbsoluteUrl } from '@/lib/site-url'
import { getUserFacingError } from '@/lib/user-facing-error'
import styles from './auth.module.css'

function GoogleIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="18" height="18" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      />
      <path
        fill="#34A853"
        d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      />
      <path
        fill="#FBBC05"
        d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
      />
      <path
        fill="#EA4335"
        d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
      />
    </svg>
  )
}

export default function LoginForm({
  registrationStatus,
  initialRedirect = null,
}: {
  registrationStatus?: 'pending' | 'rejected' | 'oauth_error' | null
  initialRedirect?: string | null
}) {
  const emailInputRef = useRef<HTMLInputElement>(null)
  const passwordInputRef = useRef<HTMLInputElement>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0)
  const [loading, setLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [error, setError] = useState('')
  const [errorField, setErrorField] = useState<'email' | 'password' | 'credentials' | null>(null)
  const [success, setSuccess] = useState('')
  const router = useRouter()

  const clearFeedback = useCallback(() => {
    setError('')
    setErrorField(null)
    setSuccess('')
  }, [])

  const handleTurnstileVerify = useCallback((token: string) => {
    setTurnstileToken(token)
    setError((prev) => (prev.includes('verifikasi keamanan') ? '' : prev))
  }, [])

  const handleTurnstileExpire = useCallback(() => {
    setTurnstileToken('')
  }, [])

  const handleTurnstileError = useCallback(() => {
    setTurnstileToken('')
    setError('Widget verifikasi keamanan gagal dimuat. Muat ulang halaman atau coba lagi.')
  }, [])

  const focusField = (field: 'email' | 'password') => {
    if (field === 'email') {
      emailInputRef.current?.focus()
      emailInputRef.current?.select()
      return
    }

    passwordInputRef.current?.focus()
    passwordInputRef.current?.select()
  }

  const handleGoogleLogin = async () => {
    clearFeedback()

    if (!turnstileToken) {
      setError('Harap selesaikan verifikasi keamanan terlebih dahulu.')
      return
    }

    setGoogleLoading(true)
    try {
      const supabase = createClient()
      const { error: oauthError } = await supabase.auth.signInWithOAuth({
        provider: 'google',
        options: {
          redirectTo: getAbsoluteUrl('/auth/callback?source=login'),
          queryParams: {
            prompt: 'select_account',
          },
        },
      })
      if (oauthError) {
        throw oauthError
      }
    } catch (err: unknown) {
      console.error('Google login error:', err)
      const rawMsg = err instanceof Error ? err.message : String(err || '')
      if (/provider is not enabled|unsupported provider/i.test(rawMsg)) {
        setError('Autentikasi Google belum diaktifkan di Supabase Dashboard. Buka menu Authentication > Providers > Google untuk mengaktifkannya.')
      } else {
        setError(getUserFacingError(err, 'Login dengan akun Google belum dapat diproses. Coba lagi.'))
      }
      setGoogleLoading(false)
    }
  }

  const handleLogin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const normalizedEmail = email.trim()

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('Masukkan alamat email yang valid.')
      setErrorField('email')
      setSuccess('')
      focusField('email')
      return
    }
    if (!password) {
      setError('Masukkan kata sandi Anda.')
      setErrorField('password')
      setSuccess('')
      focusField('password')
      return
    }
    if (!turnstileToken) {
      setError('Harap selesaikan verifikasi keamanan terlebih dahulu.')
      setSuccess('')
      return
    }

    setLoading(true)
    clearFeedback()

    try {
      const rawRedirect = initialRedirect || (typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('redirect')
        : null)

      const response = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: normalizedEmail,
          password,
          turnstileToken,
          redirect: rawRedirect,
        }),
      })

      const data = (await response.json().catch(() => ({}))) as {
        success?: boolean
        redirectTo?: string
        message?: string
        error?: string
        turnstileError?: boolean
      }

      if (!response.ok || !data.success || !data.redirectTo) {
        setError(data.error || 'Email atau kata sandi tidak valid. Coba lagi.')
        if (response.status === 401) {
          setErrorField('credentials')
        }
        setTurnstileToken('')
        setTurnstileResetSignal((n) => n + 1)
        return
      }

      setSuccess(data.message || 'Login berhasil. Mengarahkan Anda ke Fluxa...')
      router.replace(data.redirectTo)
      router.refresh()
    } catch {
      setError('Terjadi kendala saat menghubungkan ke layanan login. Coba lagi.')
      setTurnstileToken('')
      setTurnstileResetSignal((n) => n + 1)
    } finally {
      setLoading(false)
    }
  }

  return (
    <AuthShell variant="split-card" initialSlide={0}>
      <section aria-labelledby="login-title">
        <div className={styles.formHeader}>
          <Link
            className={styles.formBrand}
            href="/"
            aria-label="Fluxa, kembali ke beranda"
            title="Kembali ke beranda"
          >
            <Image src="/Fluxa-Logo.webp" alt="Logo Fluxa" width={28} height={28} priority />
            <span>
              fluxa<span className={styles.brandDot}>.</span>
            </span>
          </Link>
          <h1 id="login-title" className={styles.formTitle}>
            Masuk ke akun Anda
          </h1>
          <p className={styles.formSubtitle}>
            Kelola kasir, stok, dan laporan keuangan usaha Anda.
          </p>
        </div>

        {registrationStatus && (
          <p
            className={`${styles.feedback} ${styles.bannerSpacing} ${
              registrationStatus === 'pending' ? styles.feedbackSuccess : styles.feedbackError
            }`}
            role="status"
          >
            {registrationStatus === 'pending'
              ? 'Pendaftaran menunggu persetujuan Super Admin. Trial 7 hari dimulai setelah akun disetujui.'
              : registrationStatus === 'oauth_error'
                ? 'Login dengan Google dibatalkan atau mengalami kendala. Silakan coba lagi.'
                : 'Pendaftaran belum disetujui. Hubungi tim Fluxa untuk informasi lebih lanjut.'}
          </p>
        )}

        <form className={styles.form} onSubmit={handleLogin} noValidate>
          <div className={styles.field}>
            <label className={styles.label} htmlFor="email-input">
              Alamat email
            </label>
            <input
              ref={emailInputRef}
              className={styles.textInput}
              autoCapitalize="none"
              autoComplete="email"
              id="email-input"
              name="email"
              onChange={(event) => {
                setEmail(event.target.value)
                clearFeedback()
              }}
              placeholder="nama@email.com"
              spellCheck={false}
              type="email"
              value={email}
              aria-describedby={error ? 'login-error' : undefined}
              aria-invalid={errorField === 'email' || errorField === 'credentials'}
              disabled={loading}
            />
          </div>

          <div className={styles.field}>
            <label className={styles.label} htmlFor="password-input">
              Kata sandi
            </label>
            <div className={styles.passwordWrap}>
              <input
                ref={passwordInputRef}
                className={`${styles.textInput} ${styles.passwordInput}`}
                autoComplete="current-password"
                id="password-input"
                name="password"
                onChange={(event) => {
                  setPassword(event.target.value)
                  clearFeedback()
                }}
                placeholder="Masukkan kata sandi"
                type={showPassword ? 'text' : 'password'}
                value={password}
                aria-describedby={error ? 'login-error' : undefined}
                aria-invalid={errorField === 'password' || errorField === 'credentials'}
                disabled={loading}
              />
              <button
                aria-controls="password-input"
                aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                className={styles.passwordToggle}
                onClick={(event) => {
                  event.preventDefault()
                  setShowPassword((visible) => !visible)
                }}
                type="button"
                disabled={loading}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </div>

          <TurnstileWidget
            action="login"
            onVerify={handleTurnstileVerify}
            onExpire={handleTurnstileExpire}
            onError={handleTurnstileError}
            resetSignal={turnstileResetSignal}
            disabled={loading}
          />

          {error && (
            <p
              className={`${styles.feedback} ${styles.feedbackError}`}
              id="login-error"
              role="alert"
              aria-live="assertive"
            >
              {error}
            </p>
          )}
          {success && (
            <p
              className={`${styles.feedback} ${styles.feedbackSuccess}`}
              role="status"
              aria-live="polite"
            >
              {success}
            </p>
          )}

          <button className={styles.primaryBtn} disabled={loading || googleLoading} type="submit">
            {loading ? (
              <>
                <LoaderCircle className={styles.spinner} size={16} aria-hidden="true" />
                Memproses...
              </>
            ) : (
              'Masuk'
            )}
          </button>

          <div className={styles.divider} role="separator" aria-label="atau masuk dengan akun Google">
            <span className={styles.dividerLine} />
            <span>atau</span>
            <span className={styles.dividerLine} />
          </div>

          <button
            type="button"
            className={styles.googleBtn}
            onClick={handleGoogleLogin}
            disabled={loading || googleLoading}
            aria-label="Masuk dengan akun Google"
          >
            {googleLoading ? (
              <>
                <LoaderCircle size={16} className={styles.spinner} aria-hidden="true" />
                <span>Menghubungkan ke Google...</span>
              </>
            ) : (
              <>
                <GoogleIcon />
                <span>Lanjutkan dengan Google</span>
              </>
            )}
          </button>
        </form>

        <p className={styles.footerPrompt}>
          Belum punya akun? <Link href="/register">Daftar sekarang</Link>
        </p>
      </section>
    </AuthShell>
  )
}
