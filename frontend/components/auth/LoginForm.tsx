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

export default function LoginForm({ registrationStatus }: { registrationStatus?: 'pending' | 'rejected' | null }) {
  const { phase, introSymbolRef, introNameRef, brandLogoRef, brandNameRef } = useAuthIntro()
  const emailInputRef = useRef<HTMLInputElement>(null)
  const passwordInputRef = useRef<HTMLInputElement>(null)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0)
  const [loading, setLoading] = useState(false)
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
      const rawRedirect = typeof window !== 'undefined'
        ? new URLSearchParams(window.location.search).get('redirect')
        : null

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

          <button className="login-submit login-stagger" disabled={loading} type="submit">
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
