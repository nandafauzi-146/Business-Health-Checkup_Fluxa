'use client'

import { useEffect, useState, useSyncExternalStore, type ReactNode } from 'react'
import Image, { type StaticImageData } from 'next/image'
import Link from 'next/link'
import { Moon, Sun } from 'lucide-react'
import { useTheme } from '@/components/layout/ThemeProvider'
import styles from './auth.module.css'

const emptySubscribe = () => () => { }

function useIsHydrated() {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  )
}

const SLIDES = [
  {
    image: '/auth-visual.jpg',
    alt: 'Meja kasir modern dengan perangkat POS tablet di ruang usaha yang rapi',
    title: 'Kasir dan shift lebih tertib',
    description: 'Catat transaksi harian, kelola kas masuk-keluar, dan tutup shift dengan rapi dalam satu layar.',
  },
  {
    image: '/auth-visual-stock.jpg',
    alt: 'Rak penyimpanan stok dan persediaan usaha yang tersusun rapi',
    title: 'Stok dan arus kas selalu terpantau',
    description: 'Setiap penjualan langsung memperbarui persediaan dan pencatatan keuangan tanpa rekap manual.',
  },
  {
    image: '/auth-visual-health.jpg',
    alt: 'Meja kerja pemilik usaha untuk memantau laporan dan kesehatan bisnis',
    title: 'Pahami kesehatan usaha Anda',
    description: 'Ringkasan performa dan rapor finansial membantu Anda mengambil keputusan bisnis yang lebih terarah.',
  },
] as const

const SLIDE_INTERVAL_MS = 5500

export interface AuthVisualSlide {
  image: StaticImageData | string
  alt: string
  title: string
  description: string
  objectPosition?: string
}

export interface AuthShellProps {
  variant?: 'split-card' | 'centered-card'
  maxWidth?: 'sm' | 'md' | 'lg'
  cardSize?: 'default' | 'register'
  initialSlide?: number
  singleSlide?: AuthVisualSlide
  children: ReactNode
}

export default function AuthShell({
  variant = 'split-card',
  maxWidth = 'sm',
  cardSize = 'default',
  initialSlide = 0,
  singleSlide,
  children,
}: AuthShellProps) {
  const { isDark, setPreference } = useTheme()
  const hydrated = useIsHydrated()
  const safeInitialSlide = Math.max(0, Math.min(SLIDES.length - 1, initialSlide))
  const [activeSlide, setActiveSlide] = useState(safeInitialSlide)
  const [isPaused, setIsPaused] = useState(false)

  useEffect(() => {
    if (variant !== 'split-card' || singleSlide || isPaused) return
    if (typeof window === 'undefined') return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    const timer = window.setInterval(() => {
      setActiveSlide((prev) => (prev + 1) % SLIDES.length)
    }, SLIDE_INTERVAL_MS)

    return () => window.clearInterval(timer)
  }, [variant, singleSlide, isPaused, activeSlide])

  const toggleLabel = hydrated
    ? `Aktifkan mode ${isDark ? 'terang' : 'gelap'}`
    : 'Ubah tema'

  const themeButton = (
    <button
      className={styles.themeToggle}
      type="button"
      onClick={() => setPreference(isDark ? 'light' : 'dark')}
      aria-label={toggleLabel}
      title={hydrated ? `Mode ${isDark ? 'terang' : 'gelap'}` : 'Ubah tema'}
    >
      {hydrated ? (isDark ? <Sun size={16} /> : <Moon size={16} />) : <Sun size={16} opacity={0} />}
    </button>
  )

  if (variant === 'centered-card') {
    const widthClass =
      maxWidth === 'lg'
        ? styles.maxLg
        : maxWidth === 'md'
          ? styles.maxMd
          : styles.maxSm

    return (
      <div className={styles.page}>
        <main className={styles.main}>
          <div className={`${styles.standaloneCard} ${widthClass}`}>
            <div className={styles.standaloneTopBar}>
              <Link
                className={styles.standaloneBrand}
                href="/"
                aria-label="Fluxa, kembali ke beranda"
                title="Kembali ke beranda"
              >
                <Image src="/Fluxa-Logo.webp" alt="Logo Fluxa" width={28} height={28} priority />
                <span>
                  fluxa<span className={styles.brandDot}>.</span>
                </span>
              </Link>
              {themeButton}
            </div>
            {children}
          </div>
        </main>
      </div>
    )
  }

  const currentSlide = singleSlide ?? SLIDES[activeSlide] ?? SLIDES[0]
  const isRegisterCard = cardSize === 'register'

  return (
    <div className={styles.page}>
      <main className={styles.main}>
        <div className={`${styles.splitCard} ${isRegisterCard ? styles.splitCardRegister : ''}`}>
          <aside
            className={styles.visualPanel}
            aria-label="Gambaran fitur Fluxa"
            onMouseEnter={singleSlide ? undefined : () => setIsPaused(true)}
            onMouseLeave={singleSlide ? undefined : () => setIsPaused(false)}
            onFocus={singleSlide ? undefined : () => setIsPaused(true)}
            onBlur={singleSlide ? undefined : () => setIsPaused(false)}
          >
            {singleSlide ? (
              <div className={styles.visualSingleWrap}>
                <Image
                  src={singleSlide.image}
                  alt={singleSlide.alt}
                  fill
                  priority
                  placeholder={typeof singleSlide.image === 'string' ? undefined : 'blur'}
                  sizes="(max-width: 860px) 0px, 460px"
                  className={styles.visualImage}
                  style={singleSlide.objectPosition ? { objectPosition: singleSlide.objectPosition } : undefined}
                />
              </div>
            ) : (
              SLIDES.map((slide, index) => {
                const isActive = index === activeSlide
                return (
                  <div
                    key={slide.image}
                    className={`${styles.visualSlide} ${isActive ? styles.visualSlideActive : ''}`}
                    aria-hidden={!isActive}
                  >
                    <Image
                      src={slide.image}
                      alt={slide.alt}
                      fill
                      priority={index === safeInitialSlide}
                      sizes="(max-width: 860px) 0px, 440px"
                      className={styles.visualImage}
                    />
                  </div>
                )
              })
            )}
            <div className={styles.visualScrim} aria-hidden="true" />

            <Link
              className={styles.visualBrand}
              href="/"
              aria-label="Fluxa, kembali ke beranda"
              title="Kembali ke beranda"
            >
              <Image src="/Fluxa-Logo.webp" alt="" aria-hidden="true" width={24} height={24} priority />
              <span>
                fluxa<span className={styles.visualBrandDot}>.</span>
              </span>
            </Link>

            <div className={styles.visualCaption}>
              <div key={singleSlide ? 'single' : activeSlide} className={singleSlide ? undefined : styles.visualCaptionText}>
                <h2 className={styles.visualTitle}>{currentSlide.title}</h2>
                <p className={styles.visualDesc}>{currentSlide.description}</p>
              </div>
              {!singleSlide && (
                <div className={styles.visualDots} role="tablist" aria-label="Sorotan fitur Fluxa">
                  {SLIDES.map((slide, index) => {
                    const isActive = index === activeSlide
                    return (
                      <button
                        key={slide.title}
                        type="button"
                        role="tab"
                        aria-selected={isActive}
                        aria-label={`Tampilkan sorotan ${index + 1}: ${slide.title}`}
                        className={`${styles.visualDot} ${isActive ? styles.visualDotActive : ''}`}
                        onClick={() => setActiveSlide(index)}
                      />
                    )
                  })}
                </div>
              )}
            </div>
          </aside>

          <div className={`${styles.formPanel} ${isRegisterCard ? styles.formPanelRegister : ''}`}>
            <div className={styles.formThemeCorner}>{themeButton}</div>
            {children}
          </div>
        </div>
      </main>
    </div>
  )
}
