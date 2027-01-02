'use client'

import Image from 'next/image'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useEffect, useRef, useState, type MouseEvent } from 'react'
import {
  ArrowRight,
  BarChart3,
  Bot,
  Building2,
  Check,
  ChevronDown,
  ChevronRight,
  CircleDollarSign,
  ClipboardCheck,
  Coffee,
  Database,
  FileSpreadsheet,
  Headset,
  Package,
  ShieldCheck,
  ShoppingBag,
  ShoppingCart,
  Sparkles,
  Sun,
  TrendingUp,
  Users,
  UtensilsCrossed,
  Wallet,
  Moon,
  Tag,
  CreditCard,
  Activity,
  Layers,
} from 'lucide-react'
import { useTheme } from '@/components/layout/ThemeProvider'
import type { LandingCMSContent, PackageItem, PublicSubscriptionPlan } from '@/lib/cms'
import defaultContent from '@/content/landing-default.json'
import CustomerServiceWidget from './CustomerServiceWidget'
import DashboardPreview from './DashboardPreview'
import TermsModal from '@/components/legal/TermsModal'
import landingPosImg from '@/public/landing-pos.jpg'
import landingStockImg from '@/public/landing-stock.jpg'
import landingOwnerImg from '@/public/landing-owner.jpg'
import heroPosDevicesImg from '@/public/hero-pos-devices.jpg'
import styles from './landingpage.module.css'

function WhatsAppIcon({ size = 18, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
    >
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L0 24l6.335-1.662c1.746.953 3.71 1.456 5.711 1.457h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  )
}

const ICON_MAP: Record<string, React.ComponentType<{ size?: number; className?: string; strokeWidth?: number }>> = {
  ShoppingCart,
  BarChart3,
  Bot,
  Package,
  Wallet,
  Users,
  ShieldCheck,
  Sparkles,
  TrendingUp,
  Database,
  CircleDollarSign,
  ClipboardCheck,
  Headset,
  Tag,
  CreditCard,
  Activity,
  Layers,
}

function resolveIcon(name: string, fallback = Sparkles) {
  return ICON_MAP[name] || fallback
}

function formatEyebrow(value: string | undefined, fallback: string) {
  const raw = (value || fallback).trim()
  if (!raw) return fallback
  if (raw === raw.toUpperCase()) {
    const normalized = raw.charAt(0).toUpperCase() + raw.slice(1).toLowerCase()
    return normalized.replace(/\bfluxa\b/gi, 'Fluxa')
  }
  return raw
}

const defaultPackages = [
  {
    name: 'Starter',
    description: 'Cocok untuk usaha perorangan yang ingin pencatatan kasir dan laporan harian lebih rapi.',
    features: ['Kasir dan pencatatan transaksi cepat', 'Manajemen data produk, harga, dan stok', 'Ringkasan laporan penjualan harian'],
  },
  {
    name: 'Growth',
    description: 'Tepat untuk usaha yang ingin memantau laba bersih dan evaluasi bisnis secara berkala.',
    features: ['Semua fitur di paket Starter', 'Analisis kesehatan bisnis berbasis AI', 'Laporan laba kotor, kas, dan piutang', 'Pantauan tren penjualan produk'],
    featured: true,
  },
  {
    name: 'Multi-cabang',
    description: 'Dirancang untuk bisnis dengan beberapa cabang dan tim operasional yang berkembang.',
    features: ['Semua fitur di paket Growth', 'Pengaturan peran tim (Owner, Admin, Kasir)', 'Pendampingan dan bantuan implementasi'],
  },
]

const SPOTLIGHT_PHOTOS = {
  0: {
    src: landingPosImg,
    alt: 'Kasir menyerahkan tas belanja kepada pelanggan yang membayar menggunakan ponsel',
    objectPosition: 'center 25%',
  },
  3: {
    src: landingStockImg,
    alt: 'Staf toko memeriksa dan menata kardus persediaan barang di rak ruang stok',
    objectPosition: 'center 30%',
  },
} as const

type IndustryRowTone = 'blue' | 'emerald' | 'amber'

const INDUSTRY_SOLUTIONS: Array<{
  id: string
  label: string
  icon: typeof Coffee
  audience: string
  headline: string
  description: string
  highlights: string[]
  previewTitle: string
  previewBadge: string
  previewLeadLabel: string
  previewLeadValue: string
  previewRows: Array<{ label: string; meta: string; value: string; tone: IndustryRowTone }>
  previewFootnote: string
}> = [
    {
      id: 'fnb',
      label: 'Kedai Kopi & F&B',
      icon: Coffee,
      audience: 'Untuk kedai kopi, kafe, & rumah makan',
      headline: 'Resep terpotong otomatis, antrean kasir tetap cepat.',
      description: 'Setiap gelas atau menu yang terjual langsung mengurangi stok bahan baku sesuai resep dan satuan, tanpa perlu hitung ulang di akhir hari.',
      highlights: [
        'Potongan stok bahan baku & sub-bahan otomatis per transaksi',
        'Tutup shift kasir rapi dengan rekonsiliasi kas masuk-keluar',
        'Pantau menu terlaris dan margin laba kotor secara harian',
      ],
      previewTitle: 'Potongan Bahan Baku Otomatis',
      previewBadge: 'Transaksi #1042',
      previewLeadLabel: 'Kopi Susu Gula Aren · 2 gelas',
      previewLeadValue: 'Rp 48.000',
      previewRows: [
        { label: 'Biji Kopi Espresso', meta: 'Resep 18 gr × 2', value: '-36 gr', tone: 'blue' },
        { label: 'Susu Fresh Milk', meta: 'Resep 120 ml × 2', value: '-240 ml', tone: 'blue' },
        { label: 'Gula Aren Cair', meta: 'Resep 20 ml × 2', value: '-40 ml', tone: 'emerald' },
      ],
      previewFootnote: 'Stok bahan baku langsung diperbarui secara real-time',
    },
    {
      id: 'retail',
      label: 'Toko Retail & Butik',
      icon: ShoppingBag,
      audience: 'Untuk toko pakaian, aksesoris, & minimarket',
      headline: 'Pantau stok menipis dan tagihan supplier dalam satu layar.',
      description: 'Kelola ratusan SKU produk, atur promo atau diskon musiman, serta catat hutang supplier dan kasbon karyawan secara terstruktur.',
      highlights: [
        'Pengingat otomatis saat persediaan produk mendekati batas minimum',
        'Pencatatan hutang supplier, piutang, dan cicilan yang rapi',
        'Dukungan diskon, promo aktif, dan persetujuan refund oleh Admin',
      ],
      previewTitle: 'Ringkasan Stok & Supplier',
      previewBadge: 'Update langsung',
      previewLeadLabel: 'Status persediaan harian',
      previewLeadValue: '142 SKU aktif',
      previewRows: [
        { label: 'Kemeja Linen Navy (L)', meta: 'Sisa 4 pcs · Batas min 6', value: 'Perlu restok', tone: 'amber' },
        { label: 'Tote Bag Kanvas Polos', meta: 'Sisa 28 pcs · Penjualan stabil', value: 'Stok aman', tone: 'emerald' },
        { label: 'Tagihan Supplier Tekstil', meta: 'Jatuh tempo 3 hari lagi', value: 'Rp 2.400.000', tone: 'blue' },
      ],
      previewFootnote: 'Notifikasi stok & tempo pembayaran tercatat otomatis',
    },
    {
      id: 'bakery',
      label: 'Bakery & Kuliner',
      icon: UtensilsCrossed,
      audience: 'Untuk toko roti, katering, & usaha kuliner harian',
      headline: 'Kelola shift pagi–sore dan biaya operasional tanpa selisih.',
      description: 'Atur paket promo jam ramai, catat belanja harian bahan segar, dan pastikan laporan kas tutup shift selalu cocok dengan uang fisik.',
      highlights: [
        'Rekonsiliasi kas tutup shift untuk mencegah selisih laci kasir',
        'Pencatatan biaya operasional & belanja bahan harian terpisah kategori',
        'Ekspor laporan penjualan siap pakai ke Excel (.xlsx), CSV, & PDF',
      ],
      previewTitle: 'Kontrol Shift & Promo Harian',
      previewBadge: 'Shift Pagi · Aktif',
      previewLeadLabel: 'Kasir Rina · 07.00 – 15.00',
      previewLeadValue: '64 transaksi',
      previewRows: [
        { label: 'Promo Paket Roti Pagi (-15%)', meta: 'Dipakai 19 pelanggan hari ini', value: 'Aktif', tone: 'emerald' },
        { label: 'Belanja Bahan Segar Harian', meta: 'Kategori biaya operasional', value: 'Rp 385.000', tone: 'blue' },
        { label: 'Rekonsiliasi Kas Tutup Shift', meta: 'Uang fisik sesuai catatan sistem', value: 'Selisih Rp 0', tone: 'emerald' },
      ],
      previewFootnote: 'Riwayat shift tersimpan otomatis untuk dicek Owner',
    },
    {
      id: 'multi',
      label: 'Usaha Multi-Cabang',
      icon: Building2,
      audience: 'Untuk pemilik bisnis dengan tim operasional terpisah',
      headline: 'Bagi hak akses tim, pantau kesehatan usaha dari mana saja.',
      description: 'Pisahkan wewenang Owner, Admin, dan Kasir dengan audit log per aktivitas, lalu evaluasi profitabilitas bisnis lewat rapor AI.',
      highlights: [
        'Pemisahan portal khusus Owner, Admin operasional, dan Kasir POS',
        'Audit log tercatat otomatis untuk transaksi, stok, dan persetujuan refund',
        'Rapor kesehatan bisnis 6 dimensi & asisten keuangan FluxAI',
      ],
      previewTitle: 'Pembagian Peran & Kontrol Tim',
      previewBadge: '3 Peran Aktif',
      previewLeadLabel: 'Isolasi data & hak akses terstruktur',
      previewLeadValue: 'Audit aktif',
      previewRows: [
        { label: 'Owner', meta: 'Laporan keuangan, arus kas, & rapor AI', value: 'Akses penuh', tone: 'blue' },
        { label: 'Admin', meta: 'Produk, stok, biaya, & persetujuan refund', value: 'Operasional', tone: 'blue' },
        { label: 'Kasir', meta: 'Transaksi POS, shift, & riwayat pribadi', value: 'Kasir POS', tone: 'emerald' },
      ],
      previewFootnote: 'Setiap perubahan penting terekam dalam log aktivitas',
    },
  ]

const TRUST_CAPABILITIES = [
  {
    icon: CreditCard,
    tone: 'blue' as const,
    title: 'Pembayaran Midtrans',
    detail: 'QRIS & Virtual Account terverifikasi otomatis',
  },
  {
    icon: FileSpreadsheet,
    tone: 'blue' as const,
    title: 'Ekspor Laporan Siap Pakai',
    detail: 'Unduh laporan ke Excel (.xlsx), CSV, & PDF',
  },
  {
    icon: Users,
    tone: 'blue' as const,
    title: 'Hak Akses Multi-Peran',
    detail: 'Portal terpisah untuk Owner, Admin, & Kasir',
  },
  {
    icon: ShieldCheck,
    tone: 'emerald' as const,
    title: 'Data Usaha Terisolasi',
    detail: 'Enkripsi sesi & pemisahan data per bisnis',
  },
] as const

const AI_CHART_POINTS = [
  { label: 'Jan', score: 40, leftPct: 2, topPct: 70, delta: 'Awal periode', tone: 'muted' as const, insight: 'Pencatatan kasir mulai terstruktur setiap hari.' },
  { label: 'Feb', score: 52, leftPct: 21, topPct: 55, delta: '+12 poin', tone: 'positive' as const, insight: 'Arus kas mulai terbaca rapi tanpa hitung manual.' },
  { label: 'Mar', score: 60, leftPct: 40, topPct: 46.25, delta: '+8 poin', tone: 'positive' as const, insight: 'Produk terlaris teridentifikasi untuk fokus stok.' },
  { label: 'Apr', score: 58, leftPct: 59, topPct: 49.375, delta: '-2 poin', tone: 'muted' as const, insight: 'Penurunan ringan saat biaya operasional meningkat.' },
  { label: 'Mei', score: 74, leftPct: 78, topPct: 30.625, delta: '+16 poin', tone: 'positive' as const, insight: 'Restok lebih tepat waktu menjaga ketersediaan menu.' },
  { label: 'Jun', score: 82, leftPct: 97, topPct: 17.5, delta: '+18 poin', tone: 'positive' as const, insight: 'Penjualan meningkat 18% dibanding bulan lalu.' },
]

function ExampleChart() {
  const [inView, setInView] = useState(false)
  const [count, setCount] = useState(0)
  const [selectedIdx, setSelectedIdx] = useState<number>(5)
  const [hasInteracted, setHasInteracted] = useState(false)
  const cardRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = cardRef.current
    if (!el) return

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduceMotion) {
      const frame = requestAnimationFrame(() => {
        setInView(true)
        setCount(82)
      })
      return () => cancelAnimationFrame(frame)
    }

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) {
          setInView(true)
          observer.disconnect()
        }
      },
      { threshold: 0.2 }
    )

    observer.observe(el)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    if (!inView || hasInteracted) return
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduceMotion) {
      const frame = requestAnimationFrame(() => setCount(82))
      return () => cancelAnimationFrame(frame)
    }

    const target = 82
    const duration = 1200
    const start = performance.now()

    let frameId: number
    const step = (now: number) => {
      const elapsed = now - start
      const progress = Math.min(elapsed / duration, 1)
      const eased = 1 - Math.pow(1 - progress, 3)
      setCount(Math.round(eased * target))

      if (progress < 1) {
        frameId = requestAnimationFrame(step)
      }
    }

    frameId = requestAnimationFrame(step)
    return () => cancelAnimationFrame(frameId)
  }, [inView, hasInteracted])

  const activePoint = AI_CHART_POINTS[selectedIdx]
  const displayScore = hasInteracted ? activePoint.score : count

  const selectMonth = (idx: number) => {
    setHasInteracted(true)
    setSelectedIdx(idx)
  }

  return (
    <div className={styles.chartCard} ref={cardRef}>
      <div className={styles.chartHeader}>
        <div>
          <h3>Performa Bisnis</h3>
        </div>
        <span className={styles.chartPeriod}>
          {hasInteracted ? `6 bulan terakhir · ${activePoint.label}` : '6 bulan terakhir'}
        </span>
      </div>

      <div className={styles.chartValueRow}>
        <div className={styles.chartScoreBadge}>
          <TrendingUp size={16} />
        </div>
        <div className={styles.chartScoreText}>
          <strong>{displayScore}</strong>
          <span>/100</span>
        </div>
        <span
          className={`${styles.chartTrend} ${activePoint.tone === 'muted' ? styles.chartTrendMuted : ''}`}
          aria-live="polite"
        >
          {activePoint.tone === 'positive' && <TrendingUp size={13} />}
          {activePoint.delta}
        </span>
      </div>

      <div
        className={styles.chart}
        role="img"
        aria-label="Grafik performa bisnis yang meningkat dari 40 ke 82 selama enam bulan terakhir"
      >
        <div className={styles.chartGrid}>
          <span>100</span>
          <span>75</span>
          <span>50</span>
          <span>25</span>
        </div>

        <div className={styles.chartPlotArea}>
          <svg viewBox="0 0 500 160" preserveAspectRatio="none" aria-hidden="true">
            <defs>
              <linearGradient id="chart-growth-fill" x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.28" />
                <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
              </linearGradient>
              <linearGradient id="chart-growth-stroke" x1="0" x2="1" y1="0" y2="0">
                <stop offset="0%" stopColor="#3b82f6" />
                <stop offset="100%" stopColor="#60a5fa" />
              </linearGradient>
            </defs>

            <path
              className={`${styles.chartFillPath} ${inView ? styles.chartFillVisible : ''}`}
              d="M 10 112 C 55 104, 70 92, 105 88 C 145 84, 165 76, 200 74 C 240 72, 255 81, 295 79 C 335 76, 355 55, 390 49 C 425 42, 455 33, 485 28 L 485 160 L 10 160 Z"
              fill="url(#chart-growth-fill)"
            />

            <path
              className={`${styles.chartLinePath} ${inView ? styles.chartLineAnimated : ''}`}
              d="M 10 112 C 55 104, 70 92, 105 88 C 145 84, 165 76, 200 74 C 240 72, 255 81, 295 79 C 335 76, 355 55, 390 49 C 425 42, 455 33, 485 28"
              fill="none"
              stroke="url(#chart-growth-stroke)"
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
              vectorEffect="non-scaling-stroke"
            />
          </svg>

          {/* Hairline vertical guide + distortion-free circular HTML marker */}
          <div
            className={`${styles.chartGuideLine} ${inView ? styles.chartEndpointVisible : ''}`}
            style={{ left: `${activePoint.leftPct}%` }}
            aria-hidden="true"
          />
          <div
            className={`${styles.chartMarker} ${inView ? styles.chartEndpointVisible : ''}`}
            style={{ left: `${activePoint.leftPct}%`, top: `${activePoint.topPct}%` }}
            aria-hidden="true"
          >
            <span className={styles.chartMarkerPulse} />
            <span className={styles.chartMarkerDot} />
          </div>

          <div className={styles.chartHitZones}>
            {AI_CHART_POINTS.map((pt, idx) => (
              <button
                key={pt.label}
                type="button"
                className={styles.chartHitBtn}
                onMouseEnter={() => selectMonth(idx)}
                onFocus={() => selectMonth(idx)}
                onClick={() => selectMonth(idx)}
                aria-label={`Lihat performa bulan ${pt.label}: skor ${pt.score} dari 100`}
              />
            ))}
          </div>
        </div>
      </div>

      <div className={styles.chartMonths}>
        {AI_CHART_POINTS.map((pt, idx) => (
          <button
            key={pt.label}
            type="button"
            className={`${styles.chartMonthBtn} ${idx === selectedIdx ? styles.chartMonthBtnActive : ''}`}
            onMouseEnter={() => selectMonth(idx)}
            onClick={() => selectMonth(idx)}
            aria-pressed={idx === selectedIdx}
          >
            {pt.label}
          </button>
        ))}
      </div>

      <button
        type="button"
        className={`${styles.insight} ${inView ? styles.insightVisible : ''}`}
        onClick={() => selectMonth((selectedIdx + 1) % AI_CHART_POINTS.length)}
        aria-label="Lihat ringkasan bulan berikutnya"
      >
        <div className={styles.insightIcon}>
          <TrendingUp size={16} />
        </div>
        <div className={styles.insightContent}>
          <strong>{hasInteracted ? `Tren Penjualan · ${activePoint.label}` : 'Tren Penjualan'}</strong>
          <p>{activePoint.insight}</p>
        </div>
        <ArrowRight size={15} className={styles.insightArrow} />
      </button>
    </div>
  )
}

const rupiah = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
})

function mapDbPlansToPackages(plans: PublicSubscriptionPlan[]): PackageItem[] {
  const featuredIndex = plans.length >= 2 ? 1 : 0
  return plans.map((plan, idx) => {
    const periodLabel = plan.duration_days === 30 ? 'bulan' : `${plan.duration_days} hari`
    return {
      id: plan.id,
      name: plan.name,
      description: plan.description || 'Akses fitur operasional Fluxa sesuai kebutuhan usaha Anda.',
      priceLabel: plan.price > 0 ? rupiah.format(plan.price) : 'Gratis',
      priceSublabel: `per ${periodLabel} · hingga ${plan.max_users} pengguna`,
      featured: idx === featuredIndex,
      badge: idx === featuredIndex ? 'Paling Populer' : '',
      features: plan.features.length > 0
        ? plan.features
        : [
          `Kapasitas hingga ${plan.max_users} pengguna kasir & staf`,
          'Sistem Kasir (POS) & manajemen shift kasir',
          'Laporan keuangan, stok, hutang & piutang',
        ],
    }
  })
}

let hasPlayedOpening = false

export default function LandingPage({
  content,
  plans = [],
}: {
  content?: LandingCMSContent
  plans?: PublicSubscriptionPlan[]
}) {
  const router = useRouter()
  const { isDark, setPreference } = useTheme()
  const [openingArmed] = useState(() => !hasPlayedOpening)
  const [showOpening, setShowOpening] = useState(() => !hasPlayedOpening)
  const [isLeaving, setIsLeaving] = useState(false)
  const [isScrolled, setIsScrolled] = useState(false)
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [showTermsModal, setShowTermsModal] = useState(false)
  const mainRef = useRef<HTMLElement>(null)
  const scrollSentinelRef = useRef<HTMLDivElement>(null)
  const packageTabsRef = useRef<HTMLDivElement>(null)
  const packageGridRef = useRef<HTMLDivElement>(null)
  const packageScrollLockRef = useRef<number | null>(null)
  const navTimeoutRef = useRef<number | null>(null)

  const cms = content || (defaultContent as unknown as LandingCMSContent)
  const hasLivePlans = plans.length > 0
  const displayPackages: PackageItem[] = hasLivePlans
    ? mapDbPlansToPackages(plans)
    : ((Array.isArray(cms.pricing?.packages) ? cms.pricing.packages : defaultPackages) as PackageItem[])
  const hasFourOrMorePlans = displayPackages.length >= 4

  const [selectedPlan, setSelectedPlan] = useState<string>(() => {
    const featured = displayPackages.find(p => p.featured)
    return featured ? featured.name : (displayPackages[0]?.name || 'Growth')
  })

  const centerActivePackageTab = (idx: number) => {
    const tabsEl = packageTabsRef.current
    if (!tabsEl || tabsEl.scrollWidth <= tabsEl.clientWidth + 4) return
    const tabBtn = tabsEl.children[idx] as HTMLElement | undefined
    if (!tabBtn) return
    tabsEl.scrollTo({
      left: Math.max(0, tabBtn.offsetLeft - (tabsEl.clientWidth - tabBtn.clientWidth) / 2),
      behavior: 'smooth',
    })
  }

  const scrollToPackage = (idx: number, planName: string) => {
    setSelectedPlan(planName)
    centerActivePackageTab(idx)
    const container = packageGridRef.current
    if (!container || container.scrollWidth <= container.clientWidth + 8) return
    const card = container.children[idx] as HTMLElement | undefined
    if (!card) return
    if (packageScrollLockRef.current !== null) {
      window.clearTimeout(packageScrollLockRef.current)
    }
    packageScrollLockRef.current = window.setTimeout(() => {
      packageScrollLockRef.current = null
    }, 450)
    container.scrollTo({
      left: Math.max(0, card.offsetLeft - 16),
      behavior: 'smooth',
    })
  }

  const handlePackageScroll = () => {
    if (packageScrollLockRef.current !== null) return
    const container = packageGridRef.current
    if (!container || container.scrollWidth <= container.clientWidth + 8) return
    const targetLeft = container.scrollLeft + 16
    let closestIdx = 0
    let minDist = Infinity
    for (let i = 0; i < container.children.length; i++) {
      const card = container.children[i] as HTMLElement
      const dist = Math.abs(card.offsetLeft - targetLeft)
      if (dist < minDist) {
        minDist = dist
        closestIdx = i
      }
    }
    const plan = displayPackages[closestIdx]
    if (plan && plan.name !== selectedPlan) {
      setSelectedPlan(plan.name)
      centerActivePackageTab(closestIdx)
    }
  }

  useEffect(() => {
    const container = packageGridRef.current
    if (container && container.scrollWidth > container.clientWidth + 8) {
      const initialIdx = displayPackages.findIndex((p) => p.name === selectedPlan)
      if (initialIdx > 0) {
        const card = container.children[initialIdx] as HTMLElement | undefined
        if (card) {
          container.scrollLeft = Math.max(0, card.offsetLeft - 16)
        }
      }
    }
    return () => {
      if (packageScrollLockRef.current !== null) {
        window.clearTimeout(packageScrollLockRef.current)
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const [activeIndustry, setActiveIndustry] = useState<string>('fnb')
  const currentIndustry = INDUSTRY_SOLUTIONS.find((item) => item.id === activeIndustry) ?? INDUSTRY_SOLUTIONS[0]

  const rawWhatsappDigits = (cms.contact?.whatsappNumber || '').replace(/\D/g, '')
  const whatsappDigits = rawWhatsappDigits || '628980148297'

  const getPlanWhatsappUrl = (planName: string) => {
    const msg = `Halo tim Fluxa, saya tertarik dengan paket ${planName}. Mohon informasi lebih lanjut mengenai detail harga dan cara aktivasinya. Terima kasih.`
    return `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(msg)}`
  }

  const whatsappUrl = `https://wa.me/${whatsappDigits}?text=${encodeURIComponent(cms.contact?.whatsappMessage || '')}`
  const featuresList = Array.isArray(cms.features) ? cms.features : []
  const spotlightFeatures = ([0, 3] as const)
    .map((idx) => (featuresList[idx] ? { item: featuresList[idx], photo: SPOTLIGHT_PHOTOS[idx], idx } : null))
    .filter((entry): entry is { item: (typeof featuresList)[number]; photo: (typeof SPOTLIGHT_PHOTOS)[0 | 3]; idx: 0 | 3 } => entry !== null)
  const supportingFeatures = featuresList.filter((_, idx) => idx !== 0 && idx !== 3)
  const stepsList = Array.isArray(cms.steps) ? cms.steps : []
  const faqsList = (Array.isArray(cms.faqs) ? cms.faqs : []).map((faq) => {
    if (hasLivePlans && /belum dicantumkan/i.test(faq.answer)) {
      return {
        ...faq,
        answer:
          'Harga setiap paket sudah tercantum langsung pada bagian Pilihan Paket di atas. Anda dapat langsung mendaftar dan memilih pembayaran instan via Midtrans (QRIS & Virtual Account) atau mengajukan Free Trial 7 hari (verifikasi Super Admin).',
      }
    }
    return faq
  })

  useEffect(() => {
    hasPlayedOpening = true
    if (!showOpening) return
    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const timeout = window.setTimeout(() => setShowOpening(false), reduceMotion ? 0 : 960)
    return () => window.clearTimeout(timeout)
  }, [showOpening])

  useEffect(() => {
    const sentinel = scrollSentinelRef.current
    const updateScrollState = () => {
      const sentinelPassed = sentinel ? sentinel.getBoundingClientRect().bottom <= 0 : false
      const scrollTop = Math.max(
        window.scrollY || 0,
        document.documentElement.scrollTop || 0,
        document.body.scrollTop || 0
      )
      setIsScrolled(sentinelPassed || scrollTop > 20)
    }

    let observer: IntersectionObserver | null = null
    if (sentinel && typeof IntersectionObserver !== 'undefined') {
      observer = new IntersectionObserver(
        (entries) => {
          const entry = entries[0]
          if (!entry) return
          setIsScrolled(!entry.isIntersecting && entry.boundingClientRect.top < 0)
        },
        { root: null, threshold: 0 }
      )
      observer.observe(sentinel)
    }

    updateScrollState()
    window.addEventListener('scroll', updateScrollState, { passive: true })
    document.addEventListener('scroll', updateScrollState, { passive: true, capture: true })
    return () => {
      observer?.disconnect()
      window.removeEventListener('scroll', updateScrollState)
      document.removeEventListener('scroll', updateScrollState, true)
    }
  }, [])

  useEffect(() => {
    if (!mobileMenuOpen) return
    const prevBodyOverflow = document.body.style.overflow
    const prevHtmlOverflow = document.documentElement.style.overflow
    document.body.style.overflow = 'hidden'
    document.documentElement.style.overflow = 'hidden'
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileMenuOpen(false)
    }
    const desktopMq = window.matchMedia('(min-width: 768px)')
    const onViewportChange = (e: MediaQueryListEvent) => {
      if (e.matches) setMobileMenuOpen(false)
    }
    window.addEventListener('keydown', onKeyDown)
    desktopMq.addEventListener('change', onViewportChange)
    return () => {
      document.body.style.overflow = prevBodyOverflow
      document.documentElement.style.overflow = prevHtmlOverflow
      window.removeEventListener('keydown', onKeyDown)
      desktopMq.removeEventListener('change', onViewportChange)
    }
  }, [mobileMenuOpen])

  useEffect(() => {
    const root = mainRef.current
    if (!root) return

    const targets = Array.from(root.querySelectorAll<HTMLElement>('[data-reveal]'))
    if (targets.length === 0) return

    const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    if (reduceMotion) {
      targets.forEach((el) => {
        el.setAttribute('data-revealed', 'true')
        el.removeAttribute('data-reveal-delay')
      })
      return
    }

    const timeouts: number[] = []
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            const target = entry.target as HTMLElement
            target.setAttribute('data-revealed', 'true')
            const timeoutId = window.setTimeout(() => {
              target.removeAttribute('data-reveal-delay')
            }, 950)
            timeouts.push(timeoutId)
            observer.unobserve(target)
          }
        })
      },
      { threshold: 0.06, rootMargin: '0px 0px -24px 0px' }
    )

    targets.forEach((el) => observer.observe(el))
    return () => {
      observer.disconnect()
      timeouts.forEach((id) => window.clearTimeout(id))
    }
  }, [])

  useEffect(() => {
    const handlePageShow = () => setIsLeaving(false)
    window.addEventListener('pageshow', handlePageShow)
    return () => {
      window.removeEventListener('pageshow', handlePageShow)
      if (navTimeoutRef.current !== null) {
        window.clearTimeout(navTimeoutRef.current)
      }
    }
  }, [])

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        setMobileMenuOpen(false)
      }
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  function handlePageClick(event: MouseEvent<HTMLElement>) {
    if (!(event.target instanceof Element)) return

    const anchor = event.target.closest('a')
    if (!anchor || anchor.target === '_blank' || event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return

    let destination: URL
    try {
      destination = new URL(anchor.href, window.location.href)
    } catch {
      return
    }
    if (destination.origin !== window.location.origin) return

    if (destination.pathname === window.location.pathname && destination.hash) {
      let targetId = ''
      try {
        targetId = decodeURIComponent(destination.hash.slice(1))
      } catch {
        return
      }
      const target = document.getElementById(targetId)
      if (!target) return

      event.preventDefault()
      target.scrollIntoView({
        behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        block: 'start',
      })
      setMobileMenuOpen(false)
      window.history.pushState(null, '', destination.hash)
      return
    }

    if (destination.hash || destination.pathname === window.location.pathname) return

    event.preventDefault()
    if (isLeaving) return

    setIsLeaving(true)
    setMobileMenuOpen(false)
    if (navTimeoutRef.current !== null) {
      window.clearTimeout(navTimeoutRef.current)
    }
    navTimeoutRef.current = window.setTimeout(() => {
      navTimeoutRef.current = null
      router.push(`${destination.pathname}${destination.search}${destination.hash}`)
    }, 420)
  }

  return (
    <main
      ref={mainRef}
      className={`${styles.page}${openingArmed ? ` ${styles.pageWithOpening}` : ''}${isLeaving ? ` ${styles.isLeaving}` : ''}`}
      onClick={handlePageClick}
    >
      <div ref={scrollSentinelRef} className={styles.scrollSentinel} aria-hidden="true" />
      {showOpening && (
        <div className={styles.openingReveal} aria-hidden="true">
          <div className={styles.openingBrand}>
            <span className={styles.openingMask}>
              <span className={styles.openingMark}>
                <Image
                  className={styles.openingLogo}
                  src="/Fluxa-Logo.webp"
                  alt=""
                  width={42}
                  height={42}
                  priority
                />
                <span className={styles.openingWordmark}>
                  fluxa<span className={styles.openingDot}>.</span>
                </span>
              </span>
            </span>
          </div>
        </div>
      )}

      {/* 1. Navbar */}
      <header
        className={`${styles.header}${isScrolled || mobileMenuOpen ? ` ${styles.headerScrolled}` : ''}`}
        data-scrolled={isScrolled || mobileMenuOpen ? 'true' : 'false'}
      >
        <div className={styles.navWrap}>
          <Link className={styles.brand} href="/" aria-label="Fluxa, beranda">
            <Image src="/Fluxa-Logo.webp" alt="Logo Fluxa" width={32} height={32} priority />
            <span>fluxa<span className={styles.brandDot}>.</span></span>
          </Link>

          <nav className={styles.desktopNav} aria-label="Navigasi utama">
            <a href="#fitur">Fitur</a>
            <a href="#cara-kerja">Cara kerja</a>
            <a href="#paket">Paket</a>
            <a href="#kontak">Kontak</a>
          </nav>

          <div className={styles.navActions}>
            <button
              className={styles.themeToggle}
              type="button"
              onClick={() => setPreference(isDark ? 'light' : 'dark')}
              aria-label={`Aktifkan mode ${isDark ? 'terang' : 'gelap'}`}
              title={`Mode ${isDark ? 'terang' : 'gelap'}`}
            >
              {isDark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <span className={styles.navActionDivider} aria-hidden="true" />
            <Link className={styles.loginLink} href="/login">Masuk</Link>
            <Link className={styles.navCta} href="/register">
              <span>Daftar</span>
              <ArrowRight size={15} />
            </Link>
          </div>

          <div className={styles.tabletThemeWrap}>
            <button
              className={styles.themeToggle}
              type="button"
              onClick={() => setPreference(isDark ? 'light' : 'dark')}
              aria-label={`Aktifkan mode ${isDark ? 'terang' : 'gelap'}`}
              title={`Mode ${isDark ? 'terang' : 'gelap'}`}
            >
              {isDark ? <Sun size={16} /> : <Moon size={16} />}
            </button>
            <Link
              className={styles.mobileHeaderCta}
              href="/register"
              onClick={() => setMobileMenuOpen(false)}
            >
              Daftar
            </Link>
            <button
              className={`${styles.hamburgerBtn}${mobileMenuOpen ? ` ${styles.hamburgerBtnOpen}` : ''}`}
              type="button"
              onClick={() => setMobileMenuOpen(prev => !prev)}
              aria-label={mobileMenuOpen ? 'Tutup navigasi' : 'Buka navigasi'}
              aria-expanded={mobileMenuOpen}
            >
              <span />
              <span />
              <span />
            </button>
          </div>
        </div>

        {mobileMenuOpen && (
          <div className={styles.mobileBackdrop} onClick={() => setMobileMenuOpen(false)}>
            <div className={styles.mobileMenuPanel} onClick={e => e.stopPropagation()}>
              <nav className={styles.mobileNavList} aria-label="Navigasi seluler">
                <a href="#fitur" onClick={() => setMobileMenuOpen(false)}>
                  <span>Fitur</span>
                  <ChevronRight size={15} />
                </a>
                <a href="#solusi" onClick={() => setMobileMenuOpen(false)}>
                  <span>Solusi usaha</span>
                  <ChevronRight size={15} />
                </a>
                <a href="#cara-kerja" onClick={() => setMobileMenuOpen(false)}>
                  <span>Cara kerja</span>
                  <ChevronRight size={15} />
                </a>
                <a href="#paket" onClick={() => setMobileMenuOpen(false)}>
                  <span>Paket</span>
                  <ChevronRight size={15} />
                </a>
                <a href="#faq" onClick={() => setMobileMenuOpen(false)}>
                  <span>FAQ</span>
                  <ChevronRight size={15} />
                </a>
                <a href="#kontak" onClick={() => setMobileMenuOpen(false)}>
                  <span>Kontak</span>
                  <ChevronRight size={15} />
                </a>
              </nav>

              <div className={styles.mobileDivider} />

              <div className={styles.mobileNavBottom}>
                <Link className={styles.mobileLoginLink} href="/login" onClick={() => setMobileMenuOpen(false)}>
                  Masuk
                </Link>
                <Link className={styles.mobileRegisterBtn} href="/register" onClick={() => setMobileMenuOpen(false)}>
                  <span>Daftar</span>
                  <ArrowRight size={15} />
                </Link>
              </div>
            </div>
          </div>
        )}
      </header>

      {/* 2. Hero Section */}
      <section className={styles.hero}>
        <div className={styles.heroBackdrop} aria-hidden="true">
          <div className={styles.heroAmbientGlow} />
        </div>

        <div className={styles.heroInner}>
          <div className={styles.heroCopy}>
            <div className={styles.heroEyebrowBar}>
              <span className={styles.heroEyebrowText}>
                {cms.hero?.eyebrow || 'Aplikasi Bisnis UMKM'}
              </span>
              <span className={styles.eyebrowDivider} aria-hidden="true" />
              <span className={styles.heroStamp}>
                {cms.hero?.badge || 'Catat penjualan & pantau stok'}
              </span>
            </div>

            <h1>
              {cms.hero?.title || 'Bisnis lebih terarah.'}
              <br />
              <span>{cms.hero?.titleHighlight || 'Tumbuh lebih percaya diri.'}</span>
            </h1>

            <p className={styles.heroDescription}>
              {cms.hero?.description || 'Kelola transaksi kasir, pantau persediaan barang, dan lihat laporan keuangan usaha Anda dalam satu aplikasi yang praktis.'}
            </p>

            <div className={styles.heroActions}>
              <Link className={styles.primaryButton} href="/register">
                {cms.hero?.ctaText || 'Coba gratis 7 hari'}
                <ArrowRight size={17} />
              </Link>
              <a className={styles.secondaryButton} href="#cara-kerja">
                {cms.hero?.ctaSecondaryText || 'Lihat cara kerja'}
              </a>
            </div>

            <div className={styles.trustNote}>
              <ShieldCheck size={16} />
              {cms.hero?.trustNote || 'Data usaha Anda tersimpan dengan aman'}
            </div>
          </div>

          <div className={styles.heroMediaCol}>
            <Image
              src={heroPosDevicesImg}
              alt="Perangkat kasir modern Fluxa pada layar monitor POS, tablet, printer struk thermal, dan smartphone"
              fill
              priority
              placeholder="blur"
              sizes="(max-width: 1023px) 100vw, 56vw"
              className={styles.heroDevicesImg}
            />
          </div>
        </div>
      </section>

      {/* 3. Flagship Interactive Dashboard Preview */}
      <section className={styles.previewSection} aria-label="Pratinjau dashboard Fluxa">
        <DashboardPreview />
      </section>

      {/* 3b. Trust Strip (Real Technical Capabilities) */}
      <section className={styles.trustStripSection} aria-label="Keunggulan platform Fluxa">
        <div className={styles.sectionWrap}>
          <ul className={styles.trustStripGrid} data-reveal="">
            {TRUST_CAPABILITIES.map((item, idx) => {
              const CapIcon = item.icon
              return (
                <li className={styles.trustStripItem} key={idx}>
                  <span
                    className={`${styles.trustStripIcon} ${item.tone === 'emerald' ? styles.trustStripIconEmerald : ''}`}
                    aria-hidden="true"
                  >
                    <CapIcon size={18} strokeWidth={2} />
                  </span>
                  <div className={styles.trustStripCopy}>
                    <strong>{item.title}</strong>
                    <span>{item.detail}</span>
                  </div>
                </li>
              )
            })}
          </ul>
        </div>
      </section>

      {/* 4. Enam Fitur Utama (Asymmetric Bento Grid) */}
      <section className={styles.featureSection} id="fitur">
        <div className={styles.sectionWrap} data-reveal="">
          <div className={styles.sectionHeading}>
            <span className={styles.eyebrow}>Fitur utama</span>
            <h2>
              Operasional lebih rapi,
              <br />
              <span>langkah bisnis lebih pasti.</span>
            </h2>
            <p>Mulai dari pencatatan kasir hingga laporan keuangan, semua tersusun rapi agar Anda bisa fokus mengembangkan usaha.</p>
          </div>

          {spotlightFeatures.length > 0 && (
            <div className={styles.featureShowcaseGrid}>
              {spotlightFeatures.map(({ item, photo, idx }) => {
                const IconComponent = resolveIcon(item.icon)
                return (
                  <article className={styles.featurePhotoCard} key={`spotlight-${idx}`}>
                    <div className={styles.featurePhotoMedia}>
                      <Image
                        src={photo.src}
                        alt={photo.alt}
                        fill
                        placeholder="blur"
                        sizes="(max-width: 680px) 100vw, 560px"
                        className={styles.featurePhoto}
                        style={{ objectPosition: photo.objectPosition }}
                      />
                    </div>
                    <div className={styles.featurePhotoBody}>
                      <div className={styles.featureTitleRow}>
                        <span className={styles.featureIconSm}>
                          <IconComponent size={17} strokeWidth={2} />
                        </span>
                        <h3 className={styles.featurePhotoTitle}>{item.title}</h3>
                      </div>
                      <p className={styles.featureDesc}>{item.description}</p>
                    </div>
                  </article>
                )
              })}
            </div>
          )}

          {supportingFeatures.length > 0 && (
            <div className={styles.featureCompactGrid}>
              {supportingFeatures.map((item, idx) => {
                const IconComponent = resolveIcon(item.icon)
                return (
                  <article className={styles.featureCompactCard} key={`support-${idx}`}>
                    <span className={styles.bentoIconWell}>
                      <IconComponent size={19} strokeWidth={2} />
                    </span>
                    <h3 className={styles.featureCompactTitle}>{item.title}</h3>
                    <p className={styles.featureCompactDesc}>{item.description}</p>
                  </article>
                )
              })}
            </div>
          )}
        </div>
      </section>

      {/* 4b. Solusi per Jenis Usaha */}
      <section className={styles.industrySection} id="solusi">
        <div className={styles.sectionWrap} data-reveal="">
          <div className={styles.sectionHeading}>
            <span className={styles.eyebrow}>Solusi per jenis usaha</span>
            <h2>
              Cocok untuk berbagai
              <br />
              <span>jenis usaha UMKM.</span>
            </h2>
            <p>Pilih kategori usaha Anda untuk melihat bagaimana Fluxa membantu operasional harian tetap rapi dan terukur.</p>
          </div>

          <div className={styles.industryTabs} role="tablist" aria-label="Pilih jenis usaha">
            {INDUSTRY_SOLUTIONS.map((item) => {
              const TabIcon = item.icon
              const isActive = item.id === currentIndustry.id
              return (
                <button
                  key={item.id}
                  id={`industry-tab-${item.id}`}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-controls={`industry-panel-${item.id}`}
                  className={`${styles.industryTab} ${isActive ? styles.industryTabActive : ''}`}
                  onClick={() => setActiveIndustry(item.id)}
                >
                  <TabIcon size={16} strokeWidth={2} aria-hidden="true" />
                  <span>{item.label}</span>
                </button>
              )
            })}
          </div>

          <div
            key={currentIndustry.id}
            id={`industry-panel-${currentIndustry.id}`}
            role="tabpanel"
            aria-labelledby={`industry-tab-${currentIndustry.id}`}
            className={styles.industryPanel}
          >
            <div className={styles.industryCopy}>
              <span className={styles.industryAudience}>{currentIndustry.audience}</span>
              <h3>{currentIndustry.headline}</h3>
              <p>{currentIndustry.description}</p>
              <ul className={styles.industryList}>
                {currentIndustry.highlights.map((point, idx) => (
                  <li key={idx}>
                    <Check size={15} strokeWidth={2.4} aria-hidden="true" />
                    <span>{point}</span>
                  </li>
                ))}
              </ul>
              <Link href="/register" className={styles.textLink}>
                Mulai coba gratis 7 hari <ArrowRight size={15} />
              </Link>
            </div>

            <div className={styles.industryPreviewCard}>
              <div className={styles.industryPreviewHead}>
                <span className={styles.industryPreviewTitle}>{currentIndustry.previewTitle}</span>
                <span className={styles.industryPreviewBadge}>{currentIndustry.previewBadge}</span>
              </div>

              <div className={styles.industryPreviewLead}>
                <span className={styles.industryLeadLabel}>{currentIndustry.previewLeadLabel}</span>
                <strong className={styles.industryLeadValue}>{currentIndustry.previewLeadValue}</strong>
              </div>

              <div className={styles.industryPreviewRows}>
                {currentIndustry.previewRows.map((row, idx) => {
                  const toneClass =
                    row.tone === 'emerald'
                      ? styles.industryToneEmerald
                      : row.tone === 'amber'
                        ? styles.industryToneAmber
                        : styles.industryToneBlue
                  return (
                    <div className={styles.industryPreviewRow} key={idx}>
                      <div className={styles.industryRowText}>
                        <strong>{row.label}</strong>
                        <span>{row.meta}</span>
                      </div>
                      <span className={`${styles.industryRowPill} ${toneClass}`}>{row.value}</span>
                    </div>
                  )
                })}
              </div>

              <div className={styles.industryPreviewFoot}>
                <ShieldCheck size={14} aria-hidden="true" />
                <span>{currentIndustry.previewFootnote}</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* 5. FluxAI */}
      <section className={styles.aiSection}>
        <div className={styles.aiBackdropGlow} aria-hidden="true" />
        <div className={`${styles.sectionWrap} ${styles.aiLayout}`} data-reveal="">
          <div className={styles.aiCopy}>
            <span className={styles.eyebrow}>
              {formatEyebrow(cms.aiInsight?.eyebrow, 'Analisis usaha')}
            </span>
            <h2>
              {cms.aiInsight?.title || 'Bukan sekadar angka.'}
              <br />
              <span>{cms.aiInsight?.titleHighlight || 'Pahami arah bisnis Anda.'}</span>
            </h2>
            <p>
              {cms.aiInsight?.description || 'Fluxa membaca pola transaksi harian Anda, lalu merangkumnya menjadi informasi ringkas yang siap dijadikan panduan langkah berikutnya.'}
            </p>
            <ul className={styles.checkList}>
              {(cms.aiInsight?.checklist || [
                'Evaluasi kesehatan usaha secara berkala',
                'Pantau tren penjualan dan arus kas',
                'Saran praktis berdasarkan data usaha',
              ]).map((checkItem, idx) => (
                <li key={idx}>
                  <Check size={16} strokeWidth={2.4} className={styles.checkIcon} />
                  <span>{checkItem}</span>
                </li>
              ))}
            </ul>
            <a href="#cara-kerja" className={styles.textLink}>
              Lihat cara kerja Fluxa <ArrowRight size={16} />
            </a>
          </div>

          <div>
            <ExampleChart />
          </div>
        </div>
      </section>

      {/* 6. Cara Kerja */}
      <section className={styles.howSection} id="cara-kerja">
        <div className={styles.sectionWrap} data-reveal="">
          <div className={styles.sectionHeading}>
            <span className={styles.eyebrow}>Cara kerja</span>
            <h2>
              Dari transaksi harian
              <br />
              <span>menjadi langkah nyata.</span>
            </h2>
          </div>

          <div className={styles.steps}>
            <div className={styles.stepsConnector} aria-hidden="true" />
            {stepsList.map((step, idx) => {
              const StepIcon = resolveIcon(step.icon, Database)
              const stepNumber = step.number || `0${idx + 1}`
              return (
                <article className={styles.stepCard} key={idx}>
                  <div className={styles.stepCardTop}>
                    <span className={styles.stepIconBadge}>
                      <StepIcon size={19} strokeWidth={2} />
                    </span>
                    <span className={styles.stepNumber}>{stepNumber}</span>
                  </div>

                  <h3 className={styles.stepTitle}>{step.title}</h3>
                  <p className={styles.stepDescription}>{step.description}</p>

                  <div className={styles.stepFooter}>
                    <div className={styles.stepDivider} />
                    <span className={styles.stepMeta}>{step.detail}</span>
                  </div>
                </article>
              )
            })}
          </div>
        </div>
      </section>

      {/* 7. Pricing */}
      <section className={styles.pricingSection} id="paket">
        <div className={styles.sectionWrap} data-reveal="">
          <div className={styles.sectionHeading}>
            <span className={styles.eyebrow}>{formatEyebrow(cms.pricing?.eyebrow, 'Pilihan paket')}</span>
            <h2>
              {cms.pricing?.title || 'Paket yang tumbuh'}
              <br />
              <span>{cms.pricing?.titleHighlight || 'bersama bisnis Anda.'}</span>
            </h2>
            <p>
              {cms.pricing?.description || 'Mulai dengan coba gratis 7 hari, lalu pilih paket yang paling sesuai dengan tahap perkembangan usaha Anda.'}
            </p>
          </div>
          {displayPackages.length > 1 && (
            <div
              ref={packageTabsRef}
              className={`${styles.packageMobileTabs}${hasFourOrMorePlans ? ` ${styles.packageMobileTabsMany}` : ''}`}
              role="tablist"
              aria-label="Pilih paket langganan"
            >
              {displayPackages.map((plan, idx) => {
                const isActive = selectedPlan === plan.name
                return (
                  <button
                    key={plan.id || plan.name || idx}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    className={`${styles.packageMobileTab} ${isActive ? styles.packageMobileTabActive : ''}`}
                    onClick={() => scrollToPackage(idx, plan.name)}
                  >
                    <span>{plan.name}</span>
                  </button>
                )
              })}
            </div>
          )}
          <div
            className={`${styles.packageGrid}${hasFourOrMorePlans ? ` ${styles.packageGridFour}` : ''}`}
            ref={packageGridRef}
            onScroll={handlePackageScroll}
          >
            {displayPackages.map((plan, idx) => {
              const isSelected = selectedPlan === plan.name
              return (
                <article
                  className={`${styles.packageCard} ${isSelected ? styles.packageCardSelected : ''}`}
                  key={plan.id || plan.name || idx}
                  tabIndex={0}
                  onClick={() => scrollToPackage(idx, plan.name)}
                >
                  <div className={styles.packageCardTop}>
                    <div className={styles.packageTitleRow}>
                      <h3 className={styles.packageName}>{plan.name}</h3>
                      {plan.featured && (
                        <span className={styles.popularBadge}>{plan.badge || 'Paling Populer'}</span>
                      )}
                    </div>
                    <p className={styles.packageDescription}>{plan.description}</p>
                  </div>

                  <div className={styles.packagePriceWrap}>
                    <div className={styles.packagePrice}>{plan.priceLabel || 'Hubungi kami'}</div>
                    <small className={styles.packagePriceSub}>{plan.priceSublabel || 'Hubungi tim kami untuk detail harga'}</small>
                  </div>

                  {plan.id ? (
                    <Link
                      className={styles.packageButton}
                      href={`/register?planId=${encodeURIComponent(plan.id)}`}
                      onClick={(e) => {
                        e.stopPropagation()
                        setSelectedPlan(plan.name)
                      }}
                    >
                      Pilih Paket <ArrowRight size={15} />
                    </Link>
                  ) : (
                    <a
                      className={styles.packageButton}
                      href={getPlanWhatsappUrl(plan.name)}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => {
                        setSelectedPlan(plan.name)
                      }}
                    >
                      {cms.pricing?.buttonText || 'Tanyakan paket'} <ArrowRight size={15} />
                    </a>
                  )}

                  <div className={styles.packageDivider} />

                  <div className={styles.packageFeaturesWrap}>
                    <span className={styles.packageIncludes}>Yang termasuk:</span>
                    <ul className={styles.packageFeaturesList}>
                      {(plan.features || []).map((feature, fIdx) => (
                        <li key={fIdx}>
                          <Check size={15} />
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                </article>
              )
            })}
          </div>
          <p className={styles.pricingFootnote}>
            <ShieldCheck size={15} aria-hidden="true" />
            <span>Tanpa biaya tersembunyi · Coba gratis 7 hari · Pembayaran otomatis &amp; aman via Midtrans</span>
          </p>
        </div>
      </section>

      {/* 8. FAQ */}
      <section className={styles.faqSection} id="faq">
        <div className={`${styles.sectionWrap} ${styles.faqLayout}`} data-reveal="">
          <div className={styles.faqIntro}>
            <span className={styles.eyebrow}>FAQ</span>
            <h2>
              Pertanyaan yang
              <br />
              <span>sering ditanyakan.</span>
            </h2>
            <p>Belum menemukan jawaban? Hubungi tim Fluxa untuk informasi lebih lanjut.</p>
            <a className={styles.textLink} href={whatsappUrl} target="_blank" rel="noopener noreferrer">
              Hubungi kami via WhatsApp <ArrowRight size={16} />
            </a>
          </div>
          <div className={styles.faqList}>
            {faqsList.map((faq, idx) => (
              <details className={styles.faqItem} key={idx}>
                <summary>
                  <span>{faq.question}</span>
                  <ChevronDown size={17} className={styles.faqChevron} />
                </summary>
                <p>{faq.answer}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* 9. Kontak dan WhatsApp CTA */}
      <section className={styles.contactSection} id="kontak">
        <div className={styles.contactCard} data-reveal="">
          <div className={styles.contactIconBox} aria-hidden="true">
            <WhatsAppIcon size={24} />
          </div>
          <div className={styles.contactTextContent}>
            <span className={styles.contactEyebrow}>{formatEyebrow(cms.contact?.eyebrow, 'Konsultasi')}</span>
            <h2 className={styles.contactHeading}>
              {cms.contact?.heading ? (
                cms.contact.heading.includes('bisnis Anda') ? (
                  <>
                    {cms.contact.heading.split('bisnis Anda')[0]}
                    <span>bisnis Anda{cms.contact.heading.split('bisnis Anda')[1]}</span>
                  </>
                ) : (
                  cms.contact.heading
                )
              ) : (
                <>Mari bicarakan kebutuhan <span>bisnis Anda.</span></>
              )}
            </h2>
            <p className={styles.contactDescription}>
              {cms.contact?.description || 'Tim Fluxa siap membantu menjawab pertanyaan seputar fitur, masa coba gratis, dan paket yang paling cocok untuk usaha Anda.'}
            </p>
          </div>
          <a
            className={styles.contactWhatsappButton}
            href={whatsappUrl}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="Tanya tim Fluxa via WhatsApp"
          >
            <WhatsAppIcon size={16} />
            <span>{cms.contact?.buttonText || 'Tanya via WhatsApp'}</span>
            <ArrowRight size={15} />
          </a>
        </div>
      </section>

      {/* 10. CTA Registrasi */}
      <section className={styles.trialSection} id="trial">
        <div className={styles.trialFrame} data-reveal="">
          <div className={styles.trialContent}>
            <span className={styles.trialPill}>
              {formatEyebrow(cms.trialBanner?.pill, 'Mulai bersama Fluxa')}
            </span>
            <h2>
              {cms.trialBanner?.title || 'Mulai bisnis Anda'}
              <br />
              <span>
                {cms.trialBanner?.titleHighlight
                  ? (cms.trialBanner.titleHighlight.trim().startsWith('dengan ')
                    ? cms.trialBanner.titleHighlight.trim()
                    : `dengan ${cms.trialBanner.titleHighlight.trim()}`)
                  : 'dengan cara yang fleksibel.'}
              </span>
            </h2>
            <p>
              {cms.trialBanner?.description || 'Daftar sekarang untuk mencoba seluruh fitur selama 7 hari gratis, atau langsung pilih paket langganan sesuai kebutuhan.'}
            </p>
            <Link className={styles.trialButton} href="/register">
              {cms.trialBanner?.ctaText || 'Mulai Sekarang'}
              <ArrowRight size={17} />
            </Link>
            <span className={styles.trialFootnote}>
              <ShieldCheck size={15} />
              {cms.trialBanner?.footnote || 'Langganan instan melalui Midtrans atau coba gratis selama 7 hari.'}
            </span>
          </div>
          <div className={styles.trialMedia}>
            <Image
              src={landingOwnerImg}
              alt="Dua pendiri usaha menata produk di toko baru mereka pada pagi hari pembukaan"
              fill
              placeholder="blur"
              sizes="(max-width: 860px) 100vw, 520px"
              className={styles.trialPhoto}
              style={{ objectPosition: 'right 25%' }}
            />
            <div className={styles.trialMediaScrim} aria-hidden="true" />
          </div>
        </div>
      </section>

      {/* 11. Footer */}
      <footer className={styles.footer}>
        <div className={styles.footerInner}>
          <div className={styles.footerBrandCol}>
            <Link className={styles.brand} href="/" aria-label="Fluxa, beranda">
              <Image src="/Fluxa-Logo.webp" alt="" width={32} height={32} />
              <span>fluxa<span className={styles.brandDot}>.</span></span>
            </Link>
            <p>{cms.footer?.tagline || 'Pencatatan rapi, usaha makin berkembang.'}</p>
            <span className={styles.footerSubDesc}>
              Sistem kasir (POS) dan analisis kesehatan bisnis untuk UMKM Indonesia.
            </span>
          </div>

          <div className={styles.footerCol}>
            <h3 className={styles.footerColTitle}>Produk</h3>
            <div className={styles.footerColList}>
              <a href="#fitur">Fitur Utama</a>
              <a href="#solusi">Solusi Usaha</a>
              <a href="#cara-kerja">Cara Kerja</a>
              <a href="#paket">Pilihan Paket</a>
            </div>
          </div>

          <div className={styles.footerCol}>
            <h3 className={styles.footerColTitle}>Bantuan</h3>
            <div className={styles.footerColList}>
              <a href="#faq">FAQ</a>
              <a href="#kontak">Konsultasi</a>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className={styles.footerWaLink}
              >
                <WhatsAppIcon size={14} />
                <span>WhatsApp Tim Fluxa</span>
              </a>
            </div>
          </div>

          <div className={styles.footerCol}>
            <h3 className={styles.footerColTitle}>Akun &amp; Legal</h3>
            <div className={styles.footerColList}>
              <Link href="/login">Masuk</Link>
              <Link href="/register">Daftar Gratis</Link>
              <button
                type="button"
                className={styles.footerLinkBtn}
                onClick={() => setShowTermsModal(true)}
              >
                Syarat &amp; Ketentuan
              </button>
            </div>
          </div>
        </div>

        <div className={styles.footerBottom}>
          <span className={styles.copyrightText}>
            © {new Date().getFullYear()} Fluxa. {cms.footer?.copyright || 'Semua hak dilindungi.'}
          </span>
          <span className={styles.footerMetaNote}>POS &amp; Analisis Kesehatan Bisnis UMKM</span>
        </div>
      </footer>

      <TermsModal isOpen={showTermsModal} onClose={() => setShowTermsModal(false)} />

      <CustomerServiceWidget />
    </main>
  )
}
