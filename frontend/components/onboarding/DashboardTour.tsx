'use client'

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, ChevronRight, Sparkles, X } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { useResolvedRoute } from '@/components/providers/ResolvedRouteProvider'
import { secureGetItem, secureSetItem } from '@/lib/secure-storage'
import styles from './dashboard-tour.module.css'

export type TourRole = 'owner' | 'admin' | 'kasir'

interface TourStep {
  id: string
  selector: string
  badge: string
  title: string
  description: string
  isSidebar?: boolean
  preferredPlacement?: 'right' | 'bottom' | 'left' | 'top'
}

interface DashboardTourProps {
  userId: string
  role: TourRole
  shouldAutoStart: boolean
  userName?: string
  accessLocked?: boolean
}

interface RectBox {
  top: number
  left: number
  width: number
  height: number
}

const TOUR_STEPS: Record<TourRole, TourStep[]> = {
  owner: [
    {
      id: 'owner-dashboard',
      selector: '[data-tour="nav-owner-dashboard"]',
      badge: 'Navigasi Utama',
      title: 'Menu Dashboard Utama',
      description: 'Tombol ini menampilkan ringkasan omzet 7 hari, laba kotor, transaksi terbaru, produk terlaris, dan status kesehatan bisnis Anda dalam satu layar.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'owner-users',
      selector: '[data-tour="nav-owner-users"]',
      badge: 'Tim & Akses',
      title: 'Tambah Tim Admin & Kasir',
      description: 'Gunakan menu ini untuk membuat akun Admin dan Kasir bagi staf usaha Anda, lengkap dengan pengaturan hak akses per peran.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'owner-stok',
      selector: '[data-tour="nav-owner-stok"]',
      badge: 'Persediaan',
      title: 'Monitoring Stok & Gudang',
      description: 'Pantau sisa persediaan produk, nilai aset stok, serta daftar barang yang menipis agar operasional penjualan tidak terhenti.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'owner-rapor',
      selector: '[data-tour="nav-owner-rapor"]',
      badge: 'Diagnosis AI',
      title: 'Business Health (Diagnosis AI)',
      description: 'Jalankan analisis rasio keuangan seperti margin laba, arus kas, dan ketahanan kas (cash runway) untuk memantau kesehatan bisnis secara berkala.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'owner-laporan',
      selector: '[data-tour="nav-owner-laporan"]',
      badge: 'Laporan',
      title: 'Laporan Bulanan & Keuangan',
      description: 'Lihat rekap omzet, HPP, biaya operasional, dan laba bersih setiap bulan untuk mendukung keputusan usaha berbasis data.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'owner-langganan',
      selector: '[data-tour="nav-owner-langganan"]',
      badge: 'Langganan',
      title: 'Status Trial & Langganan',
      description: 'Periksa sisa masa percobaan, riwayat pembayaran, atau aktifkan paket langganan untuk menjaga akses operasional dan fitur AI tetap berjalan.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'owner-export',
      selector: '[data-tour="owner-export-btn"]',
      badge: 'Ekspor Data',
      title: 'Ekspor Laporan Dashboard',
      description: 'Unduh ringkasan performa bisnis dari dashboard ke format laporan yang rapi untuk keperluan arsip atau rapat evaluasi.',
      preferredPlacement: 'bottom',
    },
    {
      id: 'owner-search',
      selector: '[data-tour="topbar-search"]',
      badge: 'Pintasan',
      title: 'Pencarian Cepat Menu',
      description: 'Ketik nama menu seperti stok, laporan, atau pengguna di kolom ini untuk berpindah halaman lebih cepat tanpa menelusuri sidebar.',
      preferredPlacement: 'bottom',
    },
    {
      id: 'owner-replay',
      selector: '[data-tour="topbar-tour-btn"]',
      badge: 'Bantuan',
      title: 'Ulangi Panduan Kapan Saja',
      description: 'Jika Anda atau tim ingin mengulas fungsi tombol kembali nanti, cukup klik tombol tanda tanya ini untuk membuka panduan interaktif dari awal.',
      preferredPlacement: 'bottom',
    },
  ],
  admin: [
    {
      id: 'admin-produk',
      selector: '[data-tour="nav-admin-produk"]',
      badge: 'Katalog',
      title: 'Kelola Produk',
      description: 'Tambahkan produk baru, atur harga modal (HPP), harga jual, kategori, dan batas minimum stok sebelum transaksi dimulai.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'admin-stok',
      selector: '[data-tour="nav-admin-stok"]',
      badge: 'Inventaris',
      title: 'Stok & Kartu Stok',
      description: 'Catat barang masuk, penyesuaian stok, serta periksa kartu stok agar jumlah fisik dan sistem selalu selaras.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'admin-shift',
      selector: '[data-tour="nav-admin-shift"]',
      badge: 'Kas Harian',
      title: 'Buka / Tutup Shift',
      description: 'Pantau shift kasir yang sedang aktif, modal awal kas, serta selisih kas saat penutupan shift harian.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'admin-transaksi',
      selector: '[data-tour="nav-admin-transaksi"]',
      badge: 'Penjualan',
      title: 'Transaksi & Persetujuan Refund',
      description: 'Tinjau seluruh riwayat penjualan toko serta setujui atau tolak pengajuan refund dari kasir. Tanda angka merah menunjukkan refund yang menunggu.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'admin-users',
      selector: '[data-tour="nav-admin-users"]',
      badge: 'Tim Kasir',
      title: 'Kelola Akun Kasir',
      description: 'Buat dan kelola akun login untuk staf kasir di usaha Anda agar setiap transaksi tercatat sesuai petugasnya.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'admin-replay',
      selector: '[data-tour="topbar-tour-btn"]',
      badge: 'Bantuan',
      title: 'Ulangi Panduan Kapan Saja',
      description: 'Klik tombol tanda tanya ini kapan pun Anda ingin membuka kembali panduan pengenalan tombol dashboard Admin.',
      preferredPlacement: 'bottom',
    },
  ],
  kasir: [
    {
      id: 'kasir-pos',
      selector: '[data-tour="nav-kasir-pos"]',
      badge: 'Transaksi',
      title: 'Kasir / POS',
      description: 'Buka halaman kasir utama untuk memilih produk, menerapkan diskon, menerima pembayaran tunai atau non-tunai, dan mencetak struk pelanggan.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'kasir-riwayat',
      selector: '[data-tour="nav-kasir-riwayat"]',
      badge: 'Riwayat',
      title: 'Riwayat Transaksi',
      description: 'Periksa daftar transaksi yang telah selesai, cetak ulang struk pelanggan, atau ajukan refund jika terjadi kesalahan input.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'kasir-notif',
      selector: '[data-tour="topbar-notif"]',
      badge: 'Info Promo',
      title: 'Notifikasi Promo & Diskon',
      description: 'Tombol lonceng menampilkan informasi voucher atau promo aktif yang dapat diterapkan langsung saat melayani transaksi pelanggan.',
      preferredPlacement: 'bottom',
    },
    {
      id: 'kasir-logout',
      selector: '[data-tour="sidebar-logout"]',
      badge: 'Penutupan Shift',
      title: 'Tutup Shift & Keluar',
      description: 'Jika shift masih aktif, tombol ini akan memandu Anda menghitung kas akhir dan menutup shift terlebih dahulu sebelum keluar akun.',
      isSidebar: true,
      preferredPlacement: 'right',
    },
    {
      id: 'kasir-replay',
      selector: '[data-tour="topbar-tour-btn"]',
      badge: 'Bantuan',
      title: 'Ulangi Panduan Kapan Saja',
      description: 'Klik tombol tanda tanya ini kapan saja untuk memutar ulang panduan penggunaan layar kasir.',
      preferredPlacement: 'bottom',
    },
  ],
}

const SPOTLIGHT_PADDING = 6
const VIEWPORT_MARGIN = 12
const CARD_GAP = 14

function clamp(val: number, min: number, max: number) {
  if (max < min) return min
  return Math.min(Math.max(val, min), max)
}

function isElementVisible(el: Element | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false
  const rect = el.getBoundingClientRect()
  if (rect.width <= 0 || rect.height <= 0) return false
  const style = window.getComputedStyle(el)
  return style.display !== 'none' && style.visibility !== 'hidden' && style.opacity !== '0'
}

function dispatchSidebarState(open: boolean) {
  window.dispatchEvent(new CustomEvent('fluxa_tour_sidebar', { detail: { open } }))
}

export default function DashboardTour({
  userId,
  role,
  shouldAutoStart,
  userName,
  accessLocked = false,
}: DashboardTourProps) {
  const router = useRouter()
  const { pathname, search } = useResolvedRoute()
  const tourParamConsumedRef = useRef(false)
  const maskId = `fluxa-tour-mask-${useId().replace(/[^a-zA-Z0-9_-]/g, '')}`
  const rootRef = useRef<HTMLDivElement>(null)
  const cardRef = useRef<HTMLDivElement>(null)
  const primaryBtnRef = useRef<HTMLButtonElement>(null)
  const previousFocusRef = useRef<HTMLElement | null>(null)
  const resizeObserverRef = useRef<ResizeObserver | null>(null)

  const [isOpen, setIsOpen] = useState(false)
  const [stepIndex, setStepIndex] = useState(0)
  const [targetRect, setTargetRect] = useState<RectBox | null>(null)
  const [cardPos, setCardPos] = useState<{ top: number; left: number }>({ top: 80, left: 16 })
  const [viewport, setViewport] = useState<{ width: number; height: number }>({ width: 1280, height: 720 })

  const steps = useMemo(() => TOUR_STEPS[role], [role])
  const currentStep = steps[stepIndex] ?? null
  const logicalStorageKey = `onboarding_done_v1:${userId}`
  const storageKey = `fluxa_onboarding_done_v1:${userId}`
  const isDashboardRoot = pathname === `/${role}`

  const persistCompletion = useCallback(() => {
    void secureSetItem('local', logicalStorageKey, true, 'pref', storageKey)
    try {
      const supabase = createClient()
      void supabase.auth.updateUser({
        data: { onboarding_tour_pending: false, onboarding_tour_done_v1: true },
      }).catch(() => {
        // non-blocking metadata sync
      })
    } catch {
      // ignore client init errors
    }
  }, [logicalStorageKey, storageKey])

  const openTour = useCallback(() => {
    previousFocusRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    setStepIndex(0)
    setIsOpen(true)
  }, [])

  const finishTour = useCallback((shouldPersist = true) => {
    setIsOpen(false)
    dispatchSidebarState(false)
    if (shouldPersist) {
      persistCompletion()
    }
    const prev = previousFocusRef.current
    if (prev && typeof prev.focus === 'function' && document.contains(prev)) {
      window.requestAnimationFrame(() => prev.focus())
    }
  }, [persistCompletion])

  // Auto-start on dashboard root for new users or ?tour=1
  useEffect(() => {
    if (!isDashboardRoot || accessLocked) return

    const params = new URLSearchParams(search || (typeof window !== 'undefined' ? window.location.search : ''))
    if (params.get('tour') === '1' && !tourParamConsumedRef.current) {
      tourParamConsumedRef.current = true
      router.replace(`/${role}`)
      const timer = window.setTimeout(() => openTour(), 80)
      return () => window.clearTimeout(timer)
    }

    if (!shouldAutoStart) return undefined

    let cancelled = false
    let timer: number | undefined
    void secureGetItem<boolean>('local', logicalStorageKey, {
      scope: 'pref',
      legacyKey: storageKey,
    }).then((locallyDone) => {
      if (cancelled || locallyDone === true) return
      timer = window.setTimeout(() => openTour(), 600)
    })

    return () => {
      cancelled = true
      if (timer !== undefined) window.clearTimeout(timer)
    }
  }, [isDashboardRoot, accessLocked, shouldAutoStart, logicalStorageKey, storageKey, search, role, router, openTour])

  // Manual replay listener
  useEffect(() => {
    const handleStart = () => {
      if (!accessLocked) openTour()
    }
    window.addEventListener('fluxa_start_onboarding_tour', handleStart)
    return () => window.removeEventListener('fluxa_start_onboarding_tour', handleStart)
  }, [accessLocked, openTour])

  // Promote container to top layer via native Popover API when supported
  useEffect(() => {
    const el = rootRef.current
    if (!el) return
    if (isOpen) {
      try {
        if (typeof (el as HTMLElement & { showPopover?: () => void }).showPopover === 'function') {
          ;(el as HTMLElement & { showPopover: () => void }).showPopover()
        }
      } catch {
        // fallback uses fixed positioning & z-index
      }
      window.requestAnimationFrame(() => primaryBtnRef.current?.focus())
    } else {
      try {
        if (typeof (el as HTMLElement & { hidePopover?: () => void }).hidePopover === 'function') {
          ;(el as HTMLElement & { hidePopover: () => void }).hidePopover()
        }
      } catch {
        // ignore if already hidden or unsupported
      }
    }
  }, [isOpen])

  // Coordinate sidebar expansion & measure target position
  const measureAndPosition = useCallback(() => {
    if (!currentStep) return
    const vw = window.innerWidth
    const vh = window.innerHeight
    setViewport({ width: vw, height: vh })

    const el = document.querySelector(currentStep.selector)
    const cardEl = cardRef.current
    const cardWidth = cardEl ? cardEl.offsetWidth : Math.min(350, vw - 24)
    const cardHeight = cardEl ? cardEl.offsetHeight : 230

    if (!isElementVisible(el)) {
      setTargetRect(null)
      setCardPos({
        top: clamp(Math.round((vh - cardHeight) / 2), VIEWPORT_MARGIN, vh - cardHeight - VIEWPORT_MARGIN),
        left: clamp(Math.round((vw - cardWidth) / 2), VIEWPORT_MARGIN, vw - cardWidth - VIEWPORT_MARGIN),
      })
      return
    }

    const raw = el.getBoundingClientRect()
    const box: RectBox = {
      top: Math.max(4, raw.top - SPOTLIGHT_PADDING),
      left: Math.max(4, raw.left - SPOTLIGHT_PADDING),
      width: Math.min(vw - 8, raw.width + SPOTLIGHT_PADDING * 2),
      height: Math.min(vh - 8, raw.height + SPOTLIGHT_PADDING * 2),
    }
    setTargetRect(box)

    if (vw < 640) {
      setCardPos({
        top: Math.max(VIEWPORT_MARGIN, vh - cardHeight - VIEWPORT_MARGIN),
        left: VIEWPORT_MARGIN,
      })
      return
    }

    const preferred = currentStep.preferredPlacement ?? (currentStep.isSidebar ? 'right' : 'bottom')
    const order: Array<'right' | 'bottom' | 'left' | 'top'> =
      preferred === 'right'
        ? ['right', 'bottom', 'top', 'left']
        : preferred === 'left'
          ? ['left', 'bottom', 'top', 'right']
          : preferred === 'top'
            ? ['top', 'bottom', 'right', 'left']
            : ['bottom', 'top', 'right', 'left']

    const fitsRight = box.left + box.width + CARD_GAP + cardWidth <= vw - VIEWPORT_MARGIN
    const fitsLeft = box.left - CARD_GAP - cardWidth >= VIEWPORT_MARGIN
    const fitsBottom = box.top + box.height + CARD_GAP + cardHeight <= vh - VIEWPORT_MARGIN
    const fitsTop = box.top - CARD_GAP - cardHeight >= VIEWPORT_MARGIN

    let chosen: 'right' | 'bottom' | 'left' | 'top' = preferred
    for (const candidate of order) {
      if (candidate === 'right' && fitsRight) { chosen = 'right'; break }
      if (candidate === 'left' && fitsLeft) { chosen = 'left'; break }
      if (candidate === 'bottom' && fitsBottom) { chosen = 'bottom'; break }
      if (candidate === 'top' && fitsTop) { chosen = 'top'; break }
    }

    let top = VIEWPORT_MARGIN
    let left = VIEWPORT_MARGIN

    if (chosen === 'right') {
      left = box.left + box.width + CARD_GAP
      top = box.top + box.height / 2 - cardHeight / 2
    } else if (chosen === 'left') {
      left = box.left - cardWidth - CARD_GAP
      top = box.top + box.height / 2 - cardHeight / 2
    } else if (chosen === 'top') {
      left = box.left + box.width / 2 - cardWidth / 2
      top = box.top - cardHeight - CARD_GAP
    } else {
      left = box.left + box.width / 2 - cardWidth / 2
      top = box.top + box.height + CARD_GAP
    }

    setCardPos({
      top: clamp(Math.round(top), VIEWPORT_MARGIN, vh - cardHeight - VIEWPORT_MARGIN),
      left: clamp(Math.round(left), VIEWPORT_MARGIN, vw - cardWidth - VIEWPORT_MARGIN),
    })
  }, [currentStep])

  useEffect(() => {
    if (!isOpen || !currentStep) return

    dispatchSidebarState(Boolean(currentStep.isSidebar))

    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const targetEl = document.querySelector(currentStep.selector)
    if (targetEl instanceof HTMLElement) {
      targetEl.scrollIntoView({
        behavior: prefersReducedMotion ? 'auto' : 'smooth',
        block: 'center',
        inline: 'nearest',
      })
    }

    // Immediate measure + follow-up once sidebar transition (240ms) finishes
    measureAndPosition()
    const settleTimer = window.setTimeout(measureAndPosition, 280)
    const lateTimer = window.setTimeout(measureAndPosition, 450)

    const onViewportChange = () => measureAndPosition()
    window.addEventListener('resize', onViewportChange)
    window.addEventListener('scroll', onViewportChange, true)

    if (typeof ResizeObserver !== 'undefined') {
      resizeObserverRef.current?.disconnect()
      const observer = new ResizeObserver(measureAndPosition)
      if (targetEl instanceof HTMLElement) observer.observe(targetEl)
      if (cardRef.current) observer.observe(cardRef.current)
      resizeObserverRef.current = observer
    }

    return () => {
      window.clearTimeout(settleTimer)
      window.clearTimeout(lateTimer)
      window.removeEventListener('resize', onViewportChange)
      window.removeEventListener('scroll', onViewportChange, true)
      resizeObserverRef.current?.disconnect()
    }
  }, [isOpen, currentStep, measureAndPosition])

  // Ensure sidebar tour override resets on unmount
  useEffect(() => () => {
    dispatchSidebarState(false)
  }, [])

  const goNext = useCallback(() => {
    for (let i = stepIndex + 1; i < steps.length; i++) {
      if (steps[i].isSidebar || isElementVisible(document.querySelector(steps[i].selector))) {
        setStepIndex(i)
        return
      }
    }
    finishTour(true)
  }, [stepIndex, steps, finishTour])

  const goPrev = useCallback(() => {
    for (let i = stepIndex - 1; i >= 0; i--) {
      if (steps[i].isSidebar || isElementVisible(document.querySelector(steps[i].selector))) {
        setStepIndex(i)
        return
      }
    }
  }, [stepIndex, steps])

  // Keyboard navigation
  useEffect(() => {
    if (!isOpen) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        finishTour(true)
      } else if (event.key === 'ArrowRight') {
        event.preventDefault()
        goNext()
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault()
        goPrev()
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, finishTour, goNext, goPrev])

  if (!isOpen || !currentStep) return null

  const isFirst = stepIndex === 0
  const isLast = stepIndex === steps.length - 1
  const progressPct = Math.round(((stepIndex + 1) / steps.length) * 100)
  const greetingName = userName?.trim()
  const displayTitle = isFirst && greetingName
    ? `Selamat datang, ${greetingName}!`
    : currentStep.title

  return (
    <div
      ref={rootRef}
      {...({ popover: 'manual' } as Record<string, string>)}
      className={styles.tourRoot}
    >
      <svg
        className={styles.backdropSvg}
        width={viewport.width}
        height={viewport.height}
        viewBox={`0 0 ${viewport.width} ${viewport.height}`}
        aria-hidden="true"
      >
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width={viewport.width} height={viewport.height} fill="white" />
            {targetRect && (
              <rect
                x={targetRect.left}
                y={targetRect.top}
                width={targetRect.width}
                height={targetRect.height}
                rx="12"
                ry="12"
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width={viewport.width}
          height={viewport.height}
          className={styles.backdropFill}
          mask={`url(#${maskId})`}
        />
      </svg>

      {targetRect && (
        <div
          className={styles.spotlightRing}
          style={{
            top: targetRect.top,
            left: targetRect.left,
            width: targetRect.width,
            height: targetRect.height,
          }}
          aria-hidden="true"
        />
      )}

      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="fluxa-tour-title"
        aria-describedby="fluxa-tour-desc"
        className={styles.card}
        style={{
          top: cardPos.top,
          left: cardPos.left,
        }}
      >
        <div className={styles.cardHeader}>
          <span className={styles.badge}>
            <Sparkles size={12} aria-hidden="true" />
            {currentStep.badge}
          </span>
          <button
            type="button"
            className={styles.closeBtn}
            aria-label="Tutup panduan"
            onClick={() => finishTour(true)}
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <h2 id="fluxa-tour-title" className={styles.title}>
          {displayTitle}
        </h2>
        <p id="fluxa-tour-desc" className={styles.description}>
          {isFirst && greetingName ? `${currentStep.title}: ${currentStep.description}` : currentStep.description}
        </p>

        <div className={styles.progressTrack} aria-hidden="true">
          <div className={styles.progressFill} style={{ width: `${progressPct}%` }} />
        </div>

        <div className={styles.footer}>
          <span className={styles.stepCounter}>
            {stepIndex + 1} dari {steps.length}
          </span>
          <div className={styles.actions}>
            {!isLast && (
              <button
                type="button"
                className={styles.btnGhost}
                onClick={() => finishTour(true)}
              >
                Lewati
              </button>
            )}
            {!isFirst && (
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={goPrev}
              >
                <ChevronLeft size={14} aria-hidden="true" />
                Kembali
              </button>
            )}
            <button
              ref={primaryBtnRef}
              type="button"
              className={styles.btnPrimary}
              onClick={goNext}
            >
              {isLast ? 'Selesai' : 'Lanjut'}
              {!isLast && <ChevronRight size={14} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
