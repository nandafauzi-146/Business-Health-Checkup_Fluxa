'use client'

import { useCallback, useRef, useState, type FormEvent } from 'react'
import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import {
  ArrowRight,
  ArrowLeft,
  BarChart3,
  Eye,
  EyeOff,
  Hand,
  LoaderCircle,
  LockKeyhole,
  Mail,
  ShoppingCart,
  Sparkles,
} from 'lucide-react'
import { AnimatedBackground, AuthIntro, useAuthIntro } from './AuthVisuals'
import TurnstileWidget from './TurnstileWidget'
import { createClient } from '@/lib/supabase/client'
import { getAbsoluteUrl } from '@/lib/site-url'
import { getUserFacingError } from '@/lib/user-facing-error'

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

function FeatureHighlights() {
  const features = [
    { icon: ShoppingCart, text: 'POS Kasir cepat' },
    { icon: BarChart3, text: 'Business Health AI' },
    { icon: Sparkles, text: 'Rekomendasi aktif' },
  ]

  return (
    <div className="login-features login-stagger" aria-label="Fitur Fluxa">
      {features.map(({ icon: Icon, text }) => (
        <div className="login-feature" key={text}>
          <Icon size={15} aria-hidden="true" />
          <span>{text}</span>
        </div>
      ))}
    </div>
  )
}

export default function LoginForm({
  registrationStatus,
  initialRedirect = null,
}: {
  registrationStatus?: 'pending' | 'rejected' | 'oauth_error' | null
  initialRedirect?: string | null
}) {
  const { phase, introSymbolRef, introNameRef, brandLogoRef, brandNameRef } = useAuthIntro()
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
    <main className="login-bg">
      <AnimatedBackground />
      {phase !== 'login' && (
        <AuthIntro phase={phase} symbolRef={introSymbolRef} nameRef={introNameRef} />
      )}
      <section
        className={`login-card is-${phase}`}
        aria-labelledby="login-title"
        aria-hidden={phase !== 'login'}
        inert={phase !== 'login'}
      >
        <header className="login-brand login-stagger">
          <div className="login-brand-logo" ref={brandLogoRef}>
            <Image src="/Fluxa-Logo.webp" alt="" aria-hidden="true" width={42} height={42} priority />
          </div>
          <div>
            <p className="login-brand-name" ref={brandNameRef}>Fluxa</p>
            <p className="login-brand-tagline">Kasir + Business Health AI</p>
          </div>
        </header>

        <div className="login-welcome login-stagger">
          <h1 id="login-title">Selamat datang <span aria-hidden="true"><Hand size={22} /></span></h1>
          <p>Masuk ke akun Anda untuk melanjutkan</p>
        </div>

        {registrationStatus && (
          <p className={`login-feedback ${registrationStatus === 'pending' ? 'login-feedback-success' : 'login-feedback-error'}`} role="status">
            {registrationStatus === 'pending'
              ? 'Pendaftaran menunggu persetujuan Super Admin. Trial 7 hari dimulai setelah akun disetujui.'
              : registrationStatus === 'oauth_error'
                ? 'Login dengan Google dibatalkan atau mengalami kendala. Silakan coba lagi.'
                : 'Pendaftaran belum disetujui. Hubungi tim Fluxa untuk informasi lebih lanjut.'}
          </p>
        )}

        <form className="login-form" onSubmit={handleLogin} noValidate>
          <div className="login-field login-stagger">
            <label htmlFor="email-input">Alamat email</label>
            <div className="login-input-wrap">
              <Mail size={17} aria-hidden="true" />
              <input
                ref={emailInputRef}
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
          </div>

          <div className="login-field login-stagger">
            <label htmlFor="password-input">Kata sandi</label>
            <div className="login-input-wrap">
              <LockKeyhole size={17} aria-hidden="true" />
              <input
                ref={passwordInputRef}
                autoComplete="current-password"
                id="password-input"
                name="password"
                onChange={(event) => {
                  setPassword(event.target.value)
                  clearFeedback()
                }}
                placeholder="Kata sandi Anda"
                type={showPassword ? 'text' : 'password'}
                value={password}
                aria-describedby={error ? 'login-error' : undefined}
                aria-invalid={errorField === 'password' || errorField === 'credentials'}
                disabled={loading}
              />
              <button
                aria-controls="password-input"
                aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                className="login-password-toggle"
                onClick={(event) => {
                  event.preventDefault()
                  setShowPassword((visible) => !visible)
                }}
                type="button"
                disabled={loading}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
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
            <p className="login-feedback login-feedback-error" id="login-error" role="alert" aria-live="assertive">
              {error}
            </p>
          )}
          {success && (
            <p className="login-feedback login-feedback-success" role="status" aria-live="polite">
              {success}
            </p>
          )}

          <button className="login-submit login-stagger" disabled={loading || googleLoading} type="submit">
            {loading ? (
              <>
                <LoaderCircle className="login-spinner" size={18} aria-hidden="true" />
                Memproses...
              </>
            ) : (
              <>
                <ArrowRight size={18} aria-hidden="true" />
                Masuk
              </>
            )}
          </button>

          <div className="register-divider login-stagger" role="separator" aria-label="atau masuk dengan akun Google">
            <span className="register-divider-line" />
            <span className="register-divider-text">atau</span>
            <span className="register-divider-line" />
          </div>

          <button
            type="button"
            className="register-google-btn login-stagger"
            onClick={handleGoogleLogin}
            disabled={loading || googleLoading}
            aria-label="Masuk dengan akun Google"
          >
            {googleLoading ? (
              <>
                <LoaderCircle size={17} className="login-spinner" aria-hidden="true" />
                <span>Menghubungkan ke Google...</span>
              </>
            ) : (
              <>
                <GoogleIcon />
                <span>Masuk dengan Akun Google</span>
              </>
            )}
          </button>
        </form>

        <p className="login-register-prompt">Belum punya akun? <Link href="/register">Daftar & ajukan trial 7 hari</Link></p>
        <Link className="auth-back-link" href="/">
          <ArrowLeft size={15} aria-hidden="true" />
          Beranda
        </Link>
        <FeatureHighlights />
      </section>
    </main>
  )
}
