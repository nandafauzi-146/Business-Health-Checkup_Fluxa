'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useState, useEffect, useCallback, type FormEvent } from 'react'
import {
  ArrowLeft,
  Check,
  Eye,
  EyeOff,
  LoaderCircle,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { getUserFacingError } from '@/lib/user-facing-error'
import { createClient } from '@/lib/supabase/client'
import { getAbsoluteUrl } from '@/lib/site-url'
import AuthShell from './AuthShell'
import TermsModal from '@/components/legal/TermsModal'
import TurnstileWidget from './TurnstileWidget'
import authRegisterVisualImg from '@/public/auth-register-visual.jpg'
import styles from './auth.module.css'

declare global {
  interface Window {
    snap?: {
      pay: (
        token: string,
        callbacks?: {
          onSuccess?: (result: unknown) => void
          onPending?: (result: unknown) => void
          onError?: (result: unknown) => void
          onClose?: () => void
        }
      ) => void
    }
  }
}

type RegisterStep = 'form' | 'choice' | 'plans' | 'trial_submitted'

type PlanItem = {
  id: string
  name: string
  description: string
  price: number
  duration_days: number
  max_users: number
  features: string[]
}

const DEFAULT_PLANS: PlanItem[] = [
  {
    id: '96b79b9e-4408-4e0a-b934-51fe349c421f',
    name: 'Starter',
    description: 'Untuk usaha rintisan yang ingin pencatatan rapi dan tertata.',
    price: 49000,
    duration_days: 30,
    max_users: 1,
    features: ['Kasir praktis & pencatatan transaksi', 'Manajemen produk & stok persediaan', 'Ringkasan laporan penjualan harian'],
  },
  {
    id: '2a325a98-0b1d-42e4-ac1a-15fd13793e77',
    name: 'Growth',
    description: 'Untuk bisnis berkembang dengan insight diagnosis kesehatan AI.',
    price: 99000,
    duration_days: 30,
    max_users: 3,
    features: ['Semua fitur Starter', 'Diagnosis Kesehatan Bisnis berbantu AI', 'FluxAI Chat Assistant', 'Analisis arus kas & piutang'],
  },
  {
    id: '0596ced8-c02c-4707-bdae-3cf680be6d17',
    name: 'Pro Business',
    description: 'Untuk operasional lengkap dengan multi-user dan prioritas.',
    price: 199000,
    duration_days: 30,
    max_users: 10,
    features: ['Semua fitur Growth', 'Dukungan hingga 10 pengguna tim', 'Laporan keuangan terperinci', 'Prioritas dukungan pelanggan'],
  },
]

const money = new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR', maximumFractionDigits: 0 })

interface RegisterFormProps {
  initialStep?: RegisterStep
  initialEmail?: string
  initialName?: string
  initialPhone?: string
  initialError?: string
  isGoogleUser?: boolean
  unregisteredGoogle?: boolean
}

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

function RegisterStepper({ activeStep }: { activeStep: 'choice' | 'plans' }) {
  const isPlans = activeStep === 'plans'
  return (
    <nav className={styles.stepper} aria-label="Tahap pendaftaran">
      <span className={`${styles.stepItem} ${styles.stepItemDone}`}>
        <span className={styles.stepDot} aria-hidden="true">
          <Check size={12} strokeWidth={2.5} />
        </span>
        <span>Data akun</span>
      </span>
      <span className={styles.stepSep} aria-hidden="true" />
      <span className={`${styles.stepItem} ${isPlans ? styles.stepItemDone : styles.stepItemActive}`}>
        <span className={styles.stepDot} aria-hidden="true">
          {isPlans ? <Check size={12} strokeWidth={2.5} /> : '2'}
        </span>
        <span>Jalur akses</span>
      </span>
      <span className={styles.stepSep} aria-hidden="true" />
      <span className={`${styles.stepItem} ${isPlans ? styles.stepItemActive : ''}`}>
        <span className={styles.stepDot} aria-hidden="true">3</span>
        <span>Pilih paket</span>
      </span>
    </nav>
  )
}

export default function RegisterForm({
  initialStep = 'form',
  initialEmail = '',
  initialName = '',
  initialPhone = '',
  initialError = '',
  isGoogleUser = false,
  unregisteredGoogle = false,
}: RegisterFormProps) {
  const router = useRouter()
  const [fullName, setFullName] = useState(initialName)
  const [email, setEmail] = useState(initialEmail)
  const [phone, setPhone] = useState(initialPhone)
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [googleLoading, setGoogleLoading] = useState(false)
  const [error, setError] = useState(initialError)
  const [step, setStep] = useState<RegisterStep>(initialStep)
  const [agreedTerms, setAgreedTerms] = useState(false)
  const [showTermsModal, setShowTermsModal] = useState(false)
  const [turnstileToken, setTurnstileToken] = useState('')
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0)
  const [plans, setPlans] = useState<PlanItem[]>([])
  const [loadingPlans, setLoadingPlans] = useState(false)
  const [selectedPlanId, setSelectedPlanId] = useState<string | null>(null)

  // Load Midtrans Snap script dynamically according to configured environment
  useEffect(() => {
    const clientKey = process.env.NEXT_PUBLIC_MIDTRANS_CLIENT_KEY || ''
    if (!clientKey) return
    const isProduction = process.env.NEXT_PUBLIC_MIDTRANS_IS_PRODUCTION === 'true'
    const snapScriptUrl = isProduction
      ? 'https://app.midtrans.com/snap/snap.js'
      : 'https://app.sandbox.midtrans.com/snap/snap.js'
    const scriptId = 'midtrans-snap-script'
    let script = document.getElementById(scriptId) as HTMLScriptElement | null
    if (!script) {
      script = document.createElement('script')
      script.id = scriptId
      script.src = snapScriptUrl
      script.setAttribute('data-client-key', clientKey)
      script.async = true
      document.body.appendChild(script)
    }
  }, [])

  const clearError = () => setError('')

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

  const resetTurnstile = useCallback(() => {
    setTurnstileToken('')
    setTurnstileResetSignal((n) => n + 1)
  }, [])

  async function handleGoogleSignUp() {
    clearError()

    if (!agreedTerms) {
      setError('Harap membaca dan menyetujui Syarat dan Ketentuan Layanan Fluxa sebelum mendaftar.')
      return
    }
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
          redirectTo: getAbsoluteUrl('/auth/callback?source=register&role=owner'),
          queryParams: {
            access_type: 'offline',
            prompt: 'consent',
          },
        },
      })

      if (oauthError) {
        throw oauthError
      }
    } catch (err: unknown) {
      console.error('Google sign-up error:', err)
      const rawMsg =
        err instanceof Error
          ? err.message
          : typeof err === 'object' && err !== null && 'msg' in err
            ? String((err as { msg?: unknown }).msg || '')
            : String(err || '')
      if (/provider is not enabled|unsupported provider/i.test(rawMsg)) {
        setError('Autentikasi Google belum diaktifkan di Supabase Dashboard. Buka menu Authentication > Providers > Google untuk mengaktifkannya.')
      } else {
        setError(getUserFacingError(err, 'Pendaftaran dengan akun Google belum dapat diproses. Coba lagi.'))
      }
      setGoogleLoading(false)
    }
  }

  const validateForm = () => {
    if (fullName.trim().length < 2) {
      setError('Nama lengkap minimal 2 karakter.')
      return false
    }

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Masukkan alamat email yang valid.')
      return false
    }

    if (password.length < 8 || password.length > 72) {
      setError('Kata sandi harus terdiri dari 8–72 karakter.')
      return false
    }

    if (!agreedTerms) {
      setError('Harap membaca dan menyetujui Syarat dan Ketentuan Layanan Fluxa untuk melanjutkan.')
      return false
    }

    if (!turnstileToken) {
      setError('Harap selesaikan verifikasi keamanan terlebih dahulu.')
      return false
    }

    return true
  }

  function handleFormContinue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    clearError()

    if (!validateForm()) {
      return
    }

    setStep('choice')
  }

  async function loadPlans() {
    setLoadingPlans(true)
    try {
      const res = await fetch('/api/subscription/plans')
      const json = (await res.json()) as { plans?: PlanItem[] }
      if (json.plans && json.plans.length > 0) {
        setPlans(json.plans)
      } else {
        setPlans(DEFAULT_PLANS)
      }
    } catch {
      setPlans(DEFAULT_PLANS)
    } finally {
      setLoadingPlans(false)
    }
  }

  function handleOpenPlans() {
    clearError()
    setStep('plans')
    if (plans.length === 0) {
      void loadPlans()
    }
  }

  async function handleSelectPlanAndPay(plan: PlanItem) {
    clearError()

    if (!phone || phone.trim().length < 8) {
      setError('Mohon masukkan nomor handphone / WhatsApp yang valid untuk penerbitan tagihan pembayaran Midtrans.')
      return
    }

    setLoading(true)
    setSelectedPlanId(plan.id)

    try {
      let accessToken = ''

      // 1. If not a Google OAuth user, register the account and log in
      if (!isGoogleUser) {
        const response = await fetch('/api/auth/register', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            full_name: fullName.trim(),
            email: email.trim().toLowerCase(),
            phone: phone.trim() || null,
            password,
            registration_path: 'subscribe',
            turnstileToken,
          }),
        })

        const result: { error?: string; success?: boolean; registrationPath?: string; turnstileError?: boolean } =
          await response.json().catch(() => ({}))

        if (!response.ok) {
          if (result.turnstileError) {
            resetTurnstile()
            setStep('form')
            setError(result.error || 'Verifikasi keamanan gagal. Silakan ulangi.')
            return
          }
          const errMsg = String(result?.error || '').toLowerCase()
          if (!errMsg.includes('terdaftar') && !errMsg.includes('already registered')) {
            throw new Error(result.error || 'Pendaftaran belum dapat diproses.')
          }
        }

        const supabase = createClient()
        if (password) {
          const { data: signInData, error: signInError } = await supabase.auth.signInWithPassword({
            email: email.trim().toLowerCase(),
            password,
          })
          if (signInError) {
            throw new Error(signInError.message || 'Gagal masuk ke akun pendaftaran.')
          }
          if (signInData?.session?.access_token) {
            accessToken = signInData.session.access_token
          }
        }
      } else {
        const supabase = createClient()
        const { data: sessionData } = await supabase.auth.getSession()
        if (sessionData?.session?.access_token) {
          accessToken = sessionData.session.access_token
        }
      }

      // 2. Create Midtrans Snap transaction with customer details (Nama, Email, No HP)
      const headers: Record<string, string> = { 'Content-Type': 'application/json' }
      if (accessToken) {
        headers['Authorization'] = `Bearer ${accessToken}`
      }

      const subRes = await fetch('/api/subscription', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          planId: plan.id,
          name: fullName.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim(),
        }),
      })

      const subData = (await subRes.json()) as {
        orderId?: string
        snapToken?: string
        paymentUrl?: string
        error?: string
      }

      if (!subRes.ok) {
        throw new Error(subData.error || 'Transaksi pembayaran belum dapat dibuat oleh Midtrans.')
      }

      // 3. Open Midtrans Snap popup directly!
      const snapPay = typeof window !== 'undefined' ? window.snap?.pay : undefined
      if (subData.snapToken && snapPay) {
        snapPay(subData.snapToken, {
          onSuccess: (res: unknown) => {
            const resObj = res as Record<string, unknown> | undefined
            const oid = typeof resObj?.order_id === 'string' ? resObj.order_id : subData.orderId
            router.push(`/payment/finish?order_id=${encodeURIComponent(oid || '')}&status=success`)
          },
          onPending: (res: unknown) => {
            const resObj = res as Record<string, unknown> | undefined
            const oid = typeof resObj?.order_id === 'string' ? resObj.order_id : subData.orderId
            router.push(`/payment/finish?order_id=${encodeURIComponent(oid || '')}&status=pending`)
          },
          onError: (res: unknown) => {
            const resObj = res as Record<string, unknown> | undefined
            const oid = typeof resObj?.order_id === 'string' ? resObj.order_id : subData.orderId
            router.push(`/payment/finish?order_id=${encodeURIComponent(oid || '')}&status=failed`)
          },
          onClose: () => {
            if (subData.orderId) {
              router.push(`/payment/finish?order_id=${encodeURIComponent(subData.orderId)}`)
            } else {
              router.push(`/owner/langganan?onboard=1&planId=${plan.id}`)
            }
          },
        })
      } else if (subData.paymentUrl) {
        window.location.assign(subData.paymentUrl)
      } else {
        router.push(`/owner/langganan?onboard=1&planId=${plan.id}`)
      }
    } catch (registrationError) {
      console.error('Registration and checkout processing failed.', registrationError)
      setError(getUserFacingError(registrationError, 'Pendaftaran belum dapat diproses. Silakan periksa data dan coba lagi.'))
    } finally {
      setLoading(false)
      setSelectedPlanId(null)
    }
  }

  async function handleSelectPath(path: 'subscribe' | 'trial') {
    clearError()

    if (path === 'subscribe') {
      handleOpenPlans()
      return
    }

    setLoading(true)

    try {
      // Google OAuth users already have a pending profile created by /auth/callback
      if (isGoogleUser) {
        const supabase = createClient()
        await supabase.auth.signOut().catch(() => {})
        setStep('trial_submitted')
        return
      }

      const response = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: fullName.trim(),
          email: email.trim().toLowerCase(),
          phone: phone.trim() || null,
          password,
          registration_path: path,
          turnstileToken,
        }),
      })

      const result: { error?: string; success?: boolean; registrationPath?: string; turnstileError?: boolean } =
        await response.json().catch(() => ({}))

      if (!response.ok) {
        if (result.turnstileError) {
          resetTurnstile()
          setStep('form')
          setError(result.error || 'Verifikasi keamanan gagal. Silakan ulangi.')
          return
        }
        throw new Error(result.error || 'Pendaftaran belum dapat diproses.')
      }

      setStep('trial_submitted')
    } catch (registrationError) {
      console.error('Registration processing failed.', registrationError)
      setError(getUserFacingError(registrationError, 'Pendaftaran belum dapat diproses. Silakan periksa data dan coba lagi.'))
    } finally {
      setLoading(false)
    }
  }

  const termsModal = (
    <TermsModal
      isOpen={showTermsModal}
      onClose={() => setShowTermsModal(false)}
      onAgree={() => {
        setAgreedTerms(true)
        clearError()
      }}
    />
  )

  if (step === 'trial_submitted') {
    return (
      <>
        <AuthShell variant="centered-card" maxWidth="sm">
          <section className={styles.confirmBody} aria-live="polite">
            <div className={styles.confirmIconWell} aria-hidden="true">
              <ShieldCheck size={24} />
            </div>
            <h1 className={styles.formTitle}>Pengajuan trial diterima</h1>
            <p className={styles.formSubtitle}>
              Terima kasih, {fullName.trim()}. Pengajuan Free Trial Anda sedang menunggu persetujuan Super Admin. Masa trial 7 hari dimulai setelah akun disetujui.
            </p>
            <div className={styles.confirmNotice}>
              Informasi persetujuan akan dikirimkan ke <strong>{email}</strong>.
            </div>
            <Link className={styles.primaryBtn} href="/">
              Kembali ke beranda
            </Link>
            <p className={styles.footerPrompt}>
              Sudah disetujui? <Link href="/login">Masuk ke akun</Link>
            </p>
          </section>
        </AuthShell>
        {termsModal}
      </>
    )
  }

  if (step === 'choice') {
    return (
      <>
        <AuthShell variant="centered-card" maxWidth="md">
          <section aria-labelledby="choice-title">
            <RegisterStepper activeStep="choice" />

            <div className={styles.centeredHeader}>
              <h1 id="choice-title" className={styles.formTitle}>
                Pilih cara memulai
              </h1>
              <p className={styles.formSubtitle}>
                Pilih jalur akses yang paling sesuai untuk usaha Anda, {fullName.trim()}.
              </p>
            </div>

            {error && (
              <p className={`${styles.feedback} ${styles.feedbackError} ${styles.bannerSpacing}`} role="alert">
                {error}
              </p>
            )}

            <div className={styles.choiceGrid}>
              <div
                role="button"
                tabIndex={0}
                className={styles.choiceCard}
                onClick={() => !loading && handleOpenPlans()}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ') && !loading) {
                    e.preventDefault()
                    handleOpenPlans()
                  }
                }}
              >
                <div className={styles.choiceTop}>
                  <h2 className={styles.choiceTitle}>Langganan sekarang</h2>
                  <span className={`${styles.badge} ${styles.badgePrimary}`}>Instan</span>
                </div>
                <p className={styles.choiceDesc}>
                  Pilih paket langganan dan selesaikan pembayaran. Akun langsung aktif tanpa menunggu verifikasi manual.
                </p>
                <ul className={styles.featureList}>
                  <li>
                    <Check size={15} aria-hidden="true" />
                    <span>Akses penuh segera setelah pembayaran terkonfirmasi</span>
                  </li>
                  <li>
                    <Check size={15} aria-hidden="true" />
                    <span>Pembayaran melalui Midtrans (QRIS, Virtual Account, dan lainnya)</span>
                  </li>
                  <li>
                    <Check size={15} aria-hidden="true" />
                    <span>Tanpa menunggu persetujuan Super Admin</span>
                  </li>
                </ul>
                <button
                  type="button"
                  className={`${styles.secondaryBtn} ${styles.choiceActionBtn}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (!loading) handleOpenPlans()
                  }}
                  disabled={loading}
                >
                  Pilih paket &amp; bayar
                </button>
              </div>

              <div
                role="button"
                tabIndex={0}
                className={styles.choiceCard}
                onClick={() => !loading && void handleSelectPath('trial')}
                onKeyDown={(e) => {
                  if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ') && !loading) {
                    e.preventDefault()
                    void handleSelectPath('trial')
                  }
                }}
              >
                <div className={styles.choiceTop}>
                  <h2 className={styles.choiceTitle}>Free Trial 7 hari</h2>
                  <span className={`${styles.badge} ${styles.badgeNeutral}`}>Gratis 7 hari</span>
                </div>
                <p className={styles.choiceDesc}>
                  Ajukan uji coba gratis selama 7 hari. Permohonan Anda akan ditinjau terlebih dahulu oleh Super Admin.
                </p>
                <ul className={styles.featureList}>
                  <li>
                    <Check size={15} aria-hidden="true" />
                    <span>Akses fitur operasional selama 7 hari tanpa biaya</span>
                  </li>
                  <li>
                    <Check size={15} aria-hidden="true" />
                    <span>Memerlukan verifikasi dan persetujuan Super Admin</span>
                  </li>
                  <li>
                    <Check size={15} aria-hidden="true" />
                    <span>Masa trial baru berjalan setelah akun disetujui</span>
                  </li>
                </ul>
                <button
                  type="button"
                  className={`${styles.secondaryBtn} ${styles.choiceActionBtn}`}
                  onClick={(e) => {
                    e.stopPropagation()
                    if (!loading) void handleSelectPath('trial')
                  }}
                  disabled={loading}
                >
                  {loading ? (
                    <>
                      <LoaderCircle size={16} className={styles.spinner} aria-hidden="true" />
                      <span>Memproses...</span>
                    </>
                  ) : (
                    'Ajukan Free Trial 7 hari'
                  )}
                </button>
              </div>
            </div>

            <div className={styles.backBtnWrap}>
              <button
                type="button"
                className={styles.backBtn}
                onClick={() => {
                  clearError()
                  setStep('form')
                }}
                disabled={loading}
              >
                <ArrowLeft size={15} aria-hidden="true" />
                <span>Ubah data pendaftaran</span>
              </button>
            </div>
          </section>
        </AuthShell>
        {termsModal}
      </>
    )
  }

  if (step === 'plans') {
    const displayedPlans = plans.length > 0 ? plans : DEFAULT_PLANS
    const phoneMissing = !phone || phone.trim() === ''

    return (
      <>
        <AuthShell variant="centered-card" maxWidth="lg">
          <section aria-labelledby="plans-title">
            <RegisterStepper activeStep="plans" />

            <div className={styles.centeredHeader}>
              <h1 id="plans-title" className={styles.formTitle}>
                Pilih paket untuk usaha Anda
              </h1>
              <p className={styles.formSubtitle}>
                Setelah memilih paket, jendela pembayaran Midtrans akan terbuka untuk menyelesaikan aktivasi.
              </p>
            </div>

            {error && (
              <p className={`${styles.feedback} ${styles.feedbackError} ${styles.bannerSpacing}`} role="alert">
                {error}
              </p>
            )}

            <div className={styles.billingBox}>
              <div className={styles.billingHeader}>
                <span className={styles.billingTitle}>Data pemesan untuk tagihan</span>
                <span className={styles.billingHint}>Digunakan untuk penerbitan tagihan Midtrans</span>
              </div>
              <div className={styles.billingGrid}>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="billing-name">
                    Nama lengkap
                  </label>
                  <input
                    id="billing-name"
                    type="text"
                    className={styles.textInput}
                    value={fullName}
                    onChange={(e) => setFullName(e.target.value)}
                    placeholder="Nama lengkap"
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="billing-email">
                    Email
                  </label>
                  <input
                    id="billing-email"
                    type="email"
                    className={styles.textInput}
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="nama@email.com"
                  />
                </div>
                <div className={styles.field}>
                  <label className={styles.label} htmlFor="billing-phone">
                    No. WhatsApp / HP {phoneMissing && <span className={styles.requiredMark}>* (wajib)</span>}
                  </label>
                  <input
                    id="billing-phone"
                    type="tel"
                    className={`${styles.textInput} ${phoneMissing ? styles.billingInputInvalid : ''}`}
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="08xxxxxxxxxx"
                  />
                </div>
              </div>
            </div>

            {loadingPlans ? (
              <div className={styles.plansLoading}>
                <LoaderCircle size={20} className={styles.spinner} aria-hidden="true" />
                <span>Memuat paket langganan...</span>
              </div>
            ) : (
              <div className={`${styles.plansGrid}${displayedPlans.length === 4 ? ` ${styles.plansGridFour}` : ''}`}>
                {displayedPlans.map((plan) => {
                  const isGrowth = plan.name.toLowerCase().includes('growth')
                  const isThisLoading = loading && selectedPlanId === plan.id
                  return (
                    <article
                      key={plan.id}
                      tabIndex={0}
                      className={styles.planCard}
                    >
                      <div className={styles.planTopRow}>
                        <h2 className={styles.planName}>{plan.name}</h2>
                        {isGrowth && (
                          <span className={`${styles.badge} ${styles.badgePrimary}`}>Paling Populer</span>
                        )}
                      </div>
                      <p className={styles.planDesc}>{plan.description}</p>
                      <div className={styles.planPriceWrap}>
                        <span className={styles.planPrice}>{money.format(plan.price)}</span>
                        <span className={styles.planDuration}>/ {plan.duration_days} hari</span>
                      </div>
                      <div className={styles.planCapacity}>
                        <UserRound size={13} aria-hidden="true" />
                        <span>Hingga {plan.max_users} pengguna tim</span>
                      </div>
                      <div className={styles.planDivider} />
                      <ul className={styles.planFeatures}>
                        {(plan.features || []).map((feat, idx) => (
                          <li key={idx}>
                            <Check size={14} aria-hidden="true" />
                            <span>{feat}</span>
                          </li>
                        ))}
                      </ul>
                      <button
                        type="button"
                        className={`${styles.secondaryBtn} ${styles.planActionBtn}`}
                        onClick={() => void handleSelectPlanAndPay(plan)}
                        disabled={loading}
                      >
                        {isThisLoading ? (
                          <>
                            <LoaderCircle size={15} className={styles.spinner} aria-hidden="true" />
                            <span>Memproses...</span>
                          </>
                        ) : (
                          'Pilih & bayar'
                        )}
                      </button>
                    </article>
                  )
                })}
              </div>
            )}

            <div className={styles.backBtnWrap}>
              <button
                type="button"
                className={styles.backBtn}
                onClick={() => {
                  clearError()
                  setStep('choice')
                }}
                disabled={loading}
              >
                <ArrowLeft size={15} aria-hidden="true" />
                <span>Kembali ke pilihan akses</span>
              </button>
            </div>
          </section>
        </AuthShell>
        {termsModal}
      </>
    )
  }

  return (
    <>
      <AuthShell
        variant="split-card"
        cardSize="register"
        singleSlide={{
          image: authRegisterVisualImg,
          alt: 'Pemilik usaha menyiapkan pendaftaran akun bisnis Fluxa di ruang toko',
          title: 'Mulai kelola usaha lebih rapi',
          description: 'Buat akun dalam beberapa menit untuk mencatat transaksi kasir, memantau stok, dan melihat laporan usaha otomatis.',
          objectPosition: 'center 25%',
        }}
      >
        <section aria-labelledby="register-title">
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
            <p className={styles.formStepTag}>Langkah 1 dari 3 · Data akun</p>
            <h1 id="register-title" className={styles.formTitle}>
              Buat akun bisnis
            </h1>
            <p className={styles.formSubtitle}>
              Daftar untuk memilih paket langganan atau mencoba gratis 7 hari.
            </p>
          </div>

          {unregisteredGoogle && (
            <p className={`${styles.feedback} ${styles.feedbackError} ${styles.bannerSpacing}`} role="alert">
              Akun Google Anda belum terdaftar di Fluxa. Silakan lakukan registrasi terlebih dahulu.
            </p>
          )}

          <form className={`${styles.form} ${styles.formCompact}`} onSubmit={handleFormContinue}>
            <div className={styles.fieldRow}>
              <div className={styles.field}>
                <label className={styles.label} htmlFor="register-name">
                  Nama lengkap
                </label>
                <input
                  id="register-name"
                  className={styles.textInput}
                  autoCapitalize="words"
                  autoComplete="name"
                  maxLength={120}
                  required
                  value={fullName}
                  onChange={(event) => {
                    setFullName(event.target.value)
                    clearError()
                  }}
                  placeholder="Nama Anda"
                  disabled={loading}
                />
              </div>

              <div className={styles.field}>
                <label className={styles.label} htmlFor="register-phone">
                  No. WhatsApp <span className={styles.optional}>(opsional)</span>
                </label>
                <input
                  id="register-phone"
                  className={styles.textInput}
                  type="tel"
                  autoComplete="tel"
                  maxLength={32}
                  value={phone}
                  onChange={(event) => {
                    setPhone(event.target.value)
                    clearError()
                  }}
                  placeholder="08xxxxxxxxxx"
                  disabled={loading}
                />
              </div>
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="register-email">
                Alamat email
              </label>
              <input
                id="register-email"
                className={styles.textInput}
                type="email"
                autoCapitalize="none"
                autoComplete="email"
                required
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value)
                  clearError()
                }}
                placeholder="nama@email.com"
                spellCheck={false}
                disabled={loading}
              />
            </div>

            <div className={styles.field}>
              <label className={styles.label} htmlFor="register-password">
                Kata sandi
              </label>
              <div className={styles.passwordWrap}>
                <input
                  id="register-password"
                  className={`${styles.textInput} ${styles.passwordInput}`}
                  type={showPassword ? 'text' : 'password'}
                  autoComplete="new-password"
                  minLength={8}
                  maxLength={72}
                  required
                  value={password}
                  onChange={(event) => {
                    setPassword(event.target.value)
                    clearError()
                  }}
                  placeholder="Minimal 8 karakter"
                  disabled={loading}
                />
                <button
                  className={styles.passwordToggle}
                  type="button"
                  onClick={(event) => {
                    event.preventDefault()
                    setShowPassword((visible) => !visible)
                  }}
                  aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                  disabled={loading}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            <label className={styles.termsLabel} htmlFor="register-agree-terms">
              <input
                type="checkbox"
                id="register-agree-terms"
                className={styles.termsCheckbox}
                checked={agreedTerms}
                onChange={(event) => {
                  setAgreedTerms(event.target.checked)
                  clearError()
                }}
                disabled={loading}
              />
              <span>
                Saya telah membaca dan menyetujui{' '}
                <button
                  type="button"
                  className={styles.termsLink}
                  onClick={(event) => {
                    event.preventDefault()
                    setShowTermsModal(true)
                  }}
                >
                  Syarat dan Ketentuan
                </button>{' '}
                Layanan Fluxa.
              </span>
            </label>

            <TurnstileWidget
              action="register"
              onVerify={handleTurnstileVerify}
              onExpire={handleTurnstileExpire}
              onError={handleTurnstileError}
              resetSignal={turnstileResetSignal}
              disabled={loading || googleLoading}
            />

            {error && (
              <p className={`${styles.feedback} ${styles.feedbackError}`} role="alert">
                {error}
              </p>
            )}

            <button className={styles.primaryBtn} type="submit" disabled={loading || googleLoading}>
              Lanjutkan
            </button>

            <div className={styles.divider} role="separator" aria-label="atau daftar dengan akun Google">
              <span className={styles.dividerLine} />
              <span>atau</span>
              <span className={styles.dividerLine} />
            </div>

            <button
              type="button"
              className={styles.googleBtn}
              onClick={handleGoogleSignUp}
              disabled={loading || googleLoading}
              aria-label="Daftar dengan akun Google"
            >
              {googleLoading ? (
                <>
                  <LoaderCircle size={16} className={styles.spinner} aria-hidden="true" />
                  <span>Menghubungkan ke Google...</span>
                </>
              ) : (
                <>
                  <GoogleIcon />
                  <span>Daftar dengan Google</span>
                </>
              )}
            </button>
          </form>

          <p className={styles.footerPrompt}>
            Sudah punya akun? <Link href="/login">Masuk</Link>
          </p>
        </section>
      </AuthShell>
      {termsModal}
    </>
  )
}
