'use client'

import Image from 'next/image'
import { useMemo, useState } from 'react'
import {
  BarChart3,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Minus,
  Plus,
  Receipt,
  RotateCcw,
  ShoppingBag,
  Sparkles,
  Store,
  TrendingUp,
} from 'lucide-react'
import styles from './landingpage.module.css'

type DashboardTab = 'ringkasan' | 'kasir' | 'stok' | 'laporan' | 'ai'
type PeriodKey = '7d' | '30d'
type StockFilter = 'semua' | 'aman' | 'menipis'

interface SalesPoint {
  label: string
  revenue: number
  revenueLabel: string
  transactions: number
}

const SALES_DATA: Record<
  PeriodKey,
  {
    periodLabel: string
    shortLabel: string
    totalSales: string
    salesDelta: string
    totalTransactions: string
    trxDelta: string
    compareLabel: string
    yMax: number
    yTicks: string[]
    points: SalesPoint[]
    report: {
      gross: string
      cogs: string
      opex: string
      netProfit: string
      profitPct: number
      cogsPct: number
      opexPct: number
      categories: { name: string; revenue: string; share: string }[]
    }
  }
> = {
  '7d': {
    periodLabel: '7 hari terakhir',
    shortLabel: '7 hari',
    totalSales: 'Rp 12,8 jt',
    salesDelta: '12,4%',
    totalTransactions: '248',
    trxDelta: '9,3%',
    compareLabel: 'dari 7 hari sebelumnya',
    yMax: 3,
    yTicks: ['3 jt', '2 jt', '1 jt', '0'],
    points: [
      { label: 'Sen', revenue: 1.2, revenueLabel: 'Rp 1,2 jt', transactions: 24 },
      { label: 'Sel', revenue: 1.6, revenueLabel: 'Rp 1,6 jt', transactions: 31 },
      { label: 'Rab', revenue: 1.5, revenueLabel: 'Rp 1,5 jt', transactions: 29 },
      { label: 'Kam', revenue: 1.8, revenueLabel: 'Rp 1,8 jt', transactions: 35 },
      { label: 'Jum', revenue: 2.0, revenueLabel: 'Rp 2,0 jt', transactions: 39 },
      { label: 'Sab', revenue: 2.1, revenueLabel: 'Rp 2,1 jt', transactions: 41 },
      { label: 'Min', revenue: 2.6, revenueLabel: 'Rp 2,6 jt', transactions: 49 },
    ],
    report: {
      gross: 'Rp 12,8 jt',
      cogs: 'Rp 6,1 jt',
      opex: 'Rp 2,4 jt',
      netProfit: 'Rp 4,3 jt',
      profitPct: 34,
      cogsPct: 48,
      opexPct: 18,
      categories: [
        { name: 'Minuman', revenue: 'Rp 7,4 jt', share: '58%' },
        { name: 'Makanan', revenue: 'Rp 4,1 jt', share: '32%' },
        { name: 'Tambahan', revenue: 'Rp 1,3 jt', share: '10%' },
      ],
    },
  },
  '30d': {
    periodLabel: '30 hari terakhir',
    shortLabel: '30 hari',
    totalSales: 'Rp 51,4 jt',
    salesDelta: '16,8%',
    totalTransactions: '1.012',
    trxDelta: '11,2%',
    compareLabel: 'dari 30 hari sebelumnya',
    yMax: 16,
    yTicks: ['16 jt', '12 jt', '8 jt', '0'],
    points: [
      { label: 'Mgg 1', revenue: 10.8, revenueLabel: 'Rp 10,8 jt', transactions: 214 },
      { label: 'Mgg 2', revenue: 12.1, revenueLabel: 'Rp 12,1 jt', transactions: 241 },
      { label: 'Mgg 3', revenue: 13.7, revenueLabel: 'Rp 13,7 jt', transactions: 268 },
      { label: 'Mgg 4', revenue: 14.8, revenueLabel: 'Rp 14,8 jt', transactions: 289 },
    ],
    report: {
      gross: 'Rp 51,4 jt',
      cogs: 'Rp 24,2 jt',
      opex: 'Rp 9,1 jt',
      netProfit: 'Rp 18,1 jt',
      profitPct: 35,
      cogsPct: 47,
      opexPct: 18,
      categories: [
        { name: 'Minuman', revenue: 'Rp 29,8 jt', share: '58%' },
        { name: 'Makanan', revenue: 'Rp 16,4 jt', share: '32%' },
        { name: 'Tambahan', revenue: 'Rp 5,2 jt', share: '10%' },
      ],
    },
  },
}

const MODULE_TABS: { id: DashboardTab; label: string }[] = [
  { id: 'ringkasan', label: 'Ringkasan' },
  { id: 'kasir', label: 'Kasir' },
  { id: 'stok', label: 'Stok' },
  { id: 'laporan', label: 'Laporan' },
  { id: 'ai', label: 'Rapor AI' },
]

const POS_PRODUCTS = [
  { id: 'kopi', name: 'Kopi Susu Gula Aren', price: 22000 },
  { id: 'croissant', name: 'Croissant Butter', price: 28000 },
  { id: 'matcha', name: 'Matcha Latte', price: 26000 },
  { id: 'teh', name: 'Es Teh Leci', price: 18000 },
]

interface StockItem {
  id: string
  name: string
  stock: number
  min: number
  unit: string
}

const INITIAL_STOCK: StockItem[] = [
  { id: 'biji', name: 'Biji Kopi Arabika', stock: 12, min: 5, unit: 'kg' },
  { id: 'susu', name: 'Susu UHT Full Cream', stock: 4, min: 10, unit: 'L' },
  { id: 'gula', name: 'Gula Aren Cair', stock: 8, min: 4, unit: 'L' },
  { id: 'cup', name: 'Cup 16oz + Tutup', stock: 45, min: 100, unit: 'pcs' },
]

const AI_DIMENSIONS = [
  {
    id: 'profit',
    label: 'Profitabilitas',
    score: 86,
    status: 'Sehat' as const,
    summary: 'Margin laba bersih berada di angka 34% dari total omzet periode ini, terjaga stabil di atas rata-rata operasional harian.',
    action: 'Pertahankan komposisi produk minuman yang menyumbang 58% penjualan dengan margin tertinggi.',
  },
  {
    id: 'cash',
    label: 'Arus Kas',
    score: 80,
    status: 'Sehat' as const,
    summary: 'Arus kas masuk konsisten sepanjang pekan dengan puncak transaksi pada Jumat hingga Minggu.',
    action: 'Sisihkan sebagian saldo kas mingguan untuk jadwal restok bahan baku sebelum akhir pekan.',
  },
  {
    id: 'stock',
    label: 'Perputaran Stok',
    score: 78,
    status: 'Perlu perhatian' as const,
    summary: 'Dua bahan operasional (Susu UHT dan Cup 16oz) berada di bawah batas aman sehingga berisiko menghambat jam ramai.',
    action: 'Lakukan restok minimal 2 hari sebelum akhir pekan agar ketersediaan menu utama tetap terjaga.',
  },
  {
    id: 'trend',
    label: 'Tren Penjualan',
    score: 84,
    status: 'Sehat' as const,
    summary: 'Penjualan meningkat 18% dibanding bulan lalu dengan kenaikan jumlah transaksi di setiap pekan.',
    action: 'Manfaatkan jam ramai akhir pekan untuk menawarkan paket bundling kopi dan makanan.',
  },
]

const idrFormatter = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  maximumFractionDigits: 0,
})

function buildSmoothPath(coords: { x: number; y: number }[]) {
  if (coords.length === 0) return ''
  if (coords.length === 1) return `M ${coords[0].x} ${coords[0].y}`
  let d = `M ${coords[0].x} ${coords[0].y}`
  for (let i = 0; i < coords.length - 1; i++) {
    const p0 = coords[i]
    const p1 = coords[i + 1]
    const midX = (p0.x + p1.x) / 2
    d += ` C ${midX} ${p0.y}, ${midX} ${p1.y}, ${p1.x} ${p1.y}`
  }
  return d
}

export default function DashboardPreview() {
  const [activeTab, setActiveTab] = useState<DashboardTab>('ringkasan')
  const [period, setPeriod] = useState<PeriodKey>('7d')
  const [selectedPointIdx, setSelectedPointIdx] = useState<number>(6)
  const [hasPointInteracted, setHasPointInteracted] = useState(false)

  // Kasir mini-POS state
  const [cart, setCart] = useState<Record<string, number>>({ kopi: 2, croissant: 1 })
  const [paymentMethod, setPaymentMethod] = useState<'QRIS' | 'Tunai'>('QRIS')
  const [trxCount, setTrxCount] = useState<number>(248)
  const [lastReceipt, setLastReceipt] = useState<{ number: number; total: number; method: string } | null>(null)

  // Stok mini-inventory state
  const [stockItems, setStockItems] = useState<StockItem[]>(INITIAL_STOCK)
  const [stockFilter, setStockFilter] = useState<StockFilter>('semua')

  // Rapor AI state
  const [activeDimensionId, setActiveDimensionId] = useState<string>(AI_DIMENSIONS[0].id)

  const dataset = SALES_DATA[period]
  const safePointIdx = Math.min(selectedPointIdx, dataset.points.length - 1)
  const activePoint = dataset.points[safePointIdx]

  const chartGeometry = useMemo(() => {
    const width = 340
    const height = 100
    const padTop = 8
    const padBottom = 6
    const usableH = height - padTop - padBottom
    const len = dataset.points.length
    const coords = dataset.points.map((pt, i) => {
      const x = len === 1 ? width / 2 : (i / (len - 1)) * width
      const ratio = Math.min(Math.max(pt.revenue / dataset.yMax, 0), 1)
      const y = height - padBottom - ratio * usableH
      return {
        x,
        y,
        leftPct: (x / width) * 100,
        topPct: (y / height) * 100,
      }
    })
    const linePath = buildSmoothPath(coords)
    const areaPath = `${linePath} L ${coords[coords.length - 1].x} ${height - padBottom} L ${coords[0].x} ${height - padBottom} Z`
    return { coords, linePath, areaPath, baselineY: height - padBottom }
  }, [dataset])

  const cartLines = POS_PRODUCTS.filter((p) => (cart[p.id] || 0) > 0).map((p) => ({
    ...p,
    qty: cart[p.id] || 0,
    subtotal: (cart[p.id] || 0) * p.price,
  }))
  const cartTotal = cartLines.reduce((sum, item) => sum + item.subtotal, 0)
  const cartItemCount = cartLines.reduce((sum, item) => sum + item.qty, 0)

  const updateCartQty = (productId: string, delta: number) => {
    setLastReceipt(null)
    setCart((prev) => ({ ...prev, [productId]: Math.max(0, (prev[productId] || 0) + delta) }))
  }

  const handleCheckout = () => {
    if (cartTotal <= 0) return
    const nextNumber = trxCount + 1
    setTrxCount(nextNumber)
    setLastReceipt({ number: nextNumber, total: cartTotal, method: paymentMethod })
  }

  const lowStockCount = stockItems.filter((item) => item.stock < item.min).length
  const safeStockCount = stockItems.length - lowStockCount
  const stockModified = stockItems.some((item, idx) => item.stock !== INITIAL_STOCK[idx].stock)
  const filteredStock = stockItems.filter((item) => {
    if (stockFilter === 'aman') return item.stock >= item.min
    if (stockFilter === 'menipis') return item.stock < item.min
    return true
  })

  const activeDimension = AI_DIMENSIONS.find((d) => d.id === activeDimensionId) || AI_DIMENSIONS[0]

  const togglePeriod = () => {
    const nextPeriod: PeriodKey = period === '7d' ? '30d' : '7d'
    setPeriod(nextPeriod)
    setSelectedPointIdx(SALES_DATA[nextPeriod].points.length - 1)
    setHasPointInteracted(false)
  }

  const selectPoint = (idx: number) => {
    setHasPointInteracted(true)
    setSelectedPointIdx(idx)
  }

  return (
    <div className={styles.previewContainer}>
      <div className={styles.dashboardCard}>
        {/* App Top Bar */}
        <div className={styles.dashboardTop}>
          <div className={styles.dashHeaderLeft}>
            <div className={styles.dashBrandChip}>
              <Image src="/Fluxa-Logo.webp" alt="" width={18} height={18} />
              <span>fluxa<b className={styles.brandDot}>.</b></span>
            </div>
          </div>

          <div className={styles.dashModuleTabs} role="tablist" aria-label="Modul pratinjau Fluxa">
            {MODULE_TABS.map((tab) => {
              const isActive = activeTab === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  className={`${styles.dashModuleTab} ${isActive ? styles.dashModuleTabActive : ''}`}
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            className={styles.dashPeriodBtn}
            onClick={togglePeriod}
            aria-label="Ubah rentang waktu pratinjau"
            title="Klik untuk beralih antara 7 hari dan 30 hari"
          >
            <Calendar size={13} />
            <span>{dataset.periodLabel}</span>
          </button>
        </div>

        {/* Mobile/Tablet Scrollable Tabs */}
        <div className={styles.dashMobileTabs} role="tablist" aria-label="Modul pratinjau Fluxa">
          {MODULE_TABS.map((tab) => {
            const isActive = activeTab === tab.id
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                className={`${styles.dashModuleTab} ${isActive ? styles.dashModuleTabActive : ''}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.label}
              </button>
            )
          })}
        </div>

        {/* Fixed-floor panel body for zero CLS on tab switch */}
        <div className={styles.dashPanelBody}>
          {activeTab === 'ringkasan' && (
            <div role="tabpanel">
              <div className={styles.dashSubHeader}>
                <div className={styles.dashTitleGroup}>
                  <span className={styles.dashHeaderIcon}>
                    <Store size={15} />
                  </span>
                  <span className={styles.dashTitle}>Ringkasan Bisnis</span>
                </div>
                <span className={styles.dashLiveBadge}>
                  <span className={styles.dashLiveDot} />
                  Operasional normal
                </span>
              </div>

              <div className={styles.metricGrid}>
                <div className={styles.metric}>
                  <div className={styles.metricHeader}>
                    <span className={styles.metricLabel}>Total Penjualan</span>
                    <span className={styles.metricIconWrap}>
                      <ShoppingBag size={14} />
                    </span>
                  </div>
                  <strong className={styles.metricValue}>{dataset.totalSales}</strong>
                  <small className={styles.metricTrend}>
                    <span className={styles.positive}><TrendingUp size={12} aria-hidden="true" /> {dataset.salesDelta}</span>
                    <span>{dataset.compareLabel}</span>
                  </small>
                </div>

                <div className={styles.metric}>
                  <div className={styles.metricHeader}>
                    <span className={styles.metricLabel}>Jumlah Transaksi</span>
                    <span className={styles.metricIconWrap}>
                      <Receipt size={14} />
                    </span>
                  </div>
                  <strong className={styles.metricValue}>{dataset.totalTransactions}</strong>
                  <small className={styles.metricTrend}>
                    <span className={styles.positive}><TrendingUp size={12} aria-hidden="true" /> {dataset.trxDelta}</span>
                    <span>{dataset.compareLabel}</span>
                  </small>
                </div>

                <div className={styles.metric}>
                  <div className={styles.metricHeader}>
                    <span className={styles.metricLabel}>Performa Bisnis</span>
                    <span className={`${styles.metricIconWrap} ${styles.metricIconViolet}`}>
                      <TrendingUp size={14} />
                    </span>
                  </div>
                  <strong className={styles.metricValue}>82<span className={styles.metricDenom}>/100</span></strong>
                  <small className={styles.metricTrend}>
                    <span className={styles.positive}><TrendingUp size={12} aria-hidden="true" /> +18 poin</span>
                    <span>6 bulan terakhir</span>
                  </small>
                </div>

                <div className={styles.metric}>
                  <div className={styles.metricHeader}>
                    <span className={styles.metricLabel}>Status Bisnis</span>
                    <span className={`${styles.metricIconWrap} ${styles.metricIconEmerald}`}>
                      <Store size={14} />
                    </span>
                  </div>
                  <strong className={styles.metricValue}>Terpantau</strong>
                  <small className={styles.metricTrend}>
                    <span>{lowStockCount > 0 ? `${lowStockCount} stok perlu restok` : 'Operasional berjalan normal'}</span>
                  </small>
                </div>
              </div>

              <div className={styles.dashWorkspace}>
                <div className={styles.miniChart}>
                  <div className={styles.miniChartHeader}>
                    <div className={styles.dashChartHeadLeft}>
                      <span className={styles.miniChartTitle}>Performa Penjualan</span>
                      {hasPointInteracted && (
                        <span className={styles.dashChartReadout} aria-live="polite">
                          {activePoint.label} · <strong>{activePoint.revenueLabel}</strong> · {activePoint.transactions} transaksi
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      className={styles.miniChartDropdown}
                      onClick={togglePeriod}
                      aria-label="Ganti rentang hari grafik"
                    >
                      <span>{dataset.shortLabel}</span>
                      <ChevronDown size={13} />
                    </button>
                  </div>

                  <div className={styles.chartWrapper}>
                    <div className={styles.chartYAxis} aria-hidden="true">
                      {dataset.yTicks.map((tick) => (
                        <span key={tick}>{tick}</span>
                      ))}
                    </div>
                    <div className={styles.dashChartPlotArea}>
                      <svg viewBox="0 0 340 100" preserveAspectRatio="none" aria-hidden="true">
                        <defs>
                          <linearGradient id="mini-fill" x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.28" />
                            <stop offset="100%" stopColor="#3b82f6" stopOpacity="0" />
                          </linearGradient>
                        </defs>
                        <line x1="0" y1="8" x2="340" y2="8" stroke="currentColor" strokeOpacity="0.1" strokeDasharray="3 3" />
                        <line x1="0" y1="36" x2="340" y2="36" stroke="currentColor" strokeOpacity="0.1" strokeDasharray="3 3" />
                        <line x1="0" y1="65" x2="340" y2="65" stroke="currentColor" strokeOpacity="0.1" strokeDasharray="3 3" />
                        <line x1="0" y1={chartGeometry.baselineY} x2="340" y2={chartGeometry.baselineY} stroke="currentColor" strokeOpacity="0.12" />
                        <path d={chartGeometry.areaPath} fill="url(#mini-fill)" />
                        <path
                          d={chartGeometry.linePath}
                          fill="none"
                          stroke="#3b82f6"
                          strokeWidth="2.5"
                          strokeLinecap="round"
                          vectorEffect="non-scaling-stroke"
                        />
                      </svg>

                      <div
                        className={styles.dashChartGuide}
                        style={{ left: `${chartGeometry.coords[safePointIdx].leftPct}%` }}
                        aria-hidden="true"
                      />
                      <div
                        className={styles.dashChartMarker}
                        style={{
                          left: `${chartGeometry.coords[safePointIdx].leftPct}%`,
                          top: `${chartGeometry.coords[safePointIdx].topPct}%`,
                        }}
                        aria-hidden="true"
                      >
                        <span className={styles.dashChartMarkerRing} />
                        <span className={styles.dashChartMarkerDot} />
                      </div>

                      <div
                        className={styles.dashChartHitZones}
                        style={{ gridTemplateColumns: `repeat(${dataset.points.length}, minmax(0, 1fr))` }}
                      >
                        {dataset.points.map((pt, i) => (
                          <button
                            key={pt.label}
                            type="button"
                            className={styles.chartHitBtn}
                            onMouseEnter={() => selectPoint(i)}
                            onFocus={() => selectPoint(i)}
                            onClick={() => selectPoint(i)}
                            aria-label={`${pt.label}: ${pt.revenueLabel}, ${pt.transactions} transaksi`}
                          />
                        ))}
                      </div>
                    </div>
                  </div>

                  <div className={styles.miniChartLabels}>
                    {dataset.points.map((pt, i) => (
                      <button
                        key={pt.label}
                        type="button"
                        className={`${styles.dashChartLabelBtn} ${hasPointInteracted && i === safePointIdx ? styles.dashChartLabelBtnActive : ''}`}
                        onMouseEnter={() => selectPoint(i)}
                        onClick={() => selectPoint(i)}
                        aria-pressed={i === safePointIdx}
                      >
                        {pt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className={styles.dashBottomCards}>
                  <button
                    type="button"
                    className={styles.bottomCardSales}
                    onClick={() => setActiveTab('laporan')}
                  >
                    <span className={styles.bottomCardIconBlue}>
                      <BarChart3 size={16} />
                    </span>
                    <div className={styles.bottomCardContent}>
                      <div className={styles.bottomCardTitleRow}>
                        <strong>Ringkasan penjualan</strong>
                        <ChevronRight size={13} className={styles.bottomCardArrow} />
                      </div>
                      <p>Penjualan tertinggi terjadi pada akhir pekan.</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    className={styles.bottomCardStatus}
                    onClick={() => setActiveTab('stok')}
                  >
                    <span className={styles.bottomCardIconGreen}>
                      <Store size={16} />
                    </span>
                    <div className={styles.bottomCardContent}>
                      <div className={styles.bottomCardTitleRow}>
                        <strong>Bisnis terpantau</strong>
                        <ChevronRight size={13} className={styles.bottomCardArrow} />
                      </div>
                      <p>{lowStockCount > 0 ? `${lowStockCount} bahan di bawah batas minimum.` : 'Operasional berjalan normal.'}</p>
                    </div>
                  </button>

                  <button
                    type="button"
                    className={styles.bottomCardTrend}
                    onClick={() => setActiveTab('ai')}
                  >
                    <span className={styles.bottomCardIconViolet}>
                      <Sparkles size={16} />
                    </span>
                    <div className={styles.bottomCardContent}>
                      <div className={styles.bottomCardTitleRow}>
                        <strong>Tren Penjualan</strong>
                        <ChevronRight size={13} className={styles.bottomCardArrow} />
                      </div>
                      <p>Penjualan meningkat 18% dibanding bulan lalu.</p>
                    </div>
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'kasir' && (
            <div role="tabpanel">
              <div className={styles.dashSubHeader}>
                <div className={styles.dashTitleGroup}>
                  <span className={styles.dashHeaderIcon}>
                    <Receipt size={15} />
                  </span>
                  <span className={styles.dashTitle}>Simulasi Kasir POS</span>
                </div>
                <span className={styles.dashMetaNote}>Transaksi tercatat: {trxCount}</span>
              </div>

              <div className={styles.dashPosGrid}>
                <div className={styles.dashPosProducts}>
                  {POS_PRODUCTS.map((product) => {
                    const qty = cart[product.id] || 0
                    return (
                      <div className={styles.dashPosItem} key={product.id}>
                        <div className={styles.dashPosItemInfo}>
                          <strong>{product.name}</strong>
                          <span>{idrFormatter.format(product.price)}</span>
                        </div>
                        <div className={styles.dashQtyControl}>
                          <button
                            type="button"
                            className={styles.dashQtyBtn}
                            onClick={() => updateCartQty(product.id, -1)}
                            disabled={qty === 0}
                            aria-label={`Kurangi ${product.name}`}
                          >
                            <Minus size={13} />
                          </button>
                          <span className={styles.dashQtyVal}>{qty}</span>
                          <button
                            type="button"
                            className={styles.dashQtyBtn}
                            onClick={() => updateCartQty(product.id, 1)}
                            aria-label={`Tambah ${product.name}`}
                          >
                            <Plus size={13} />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>

                <div className={styles.dashPosCart}>
                  <div className={styles.dashCartHead}>
                    <strong>Ringkasan pesanan</strong>
                    <span>{cartItemCount} item</span>
                  </div>

                  {lastReceipt ? (
                    <div className={styles.dashReceiptBox} role="status">
                      <span className={styles.dashReceiptBadge}>
                        <Check size={14} /> Transaksi #{lastReceipt.number} tercatat
                      </span>
                      <p>Total {idrFormatter.format(lastReceipt.total)} via {lastReceipt.method}. Struk siap cetak.</p>
                      <button
                        type="button"
                        className={styles.dashSecondaryBtn}
                        onClick={() => {
                          setLastReceipt(null)
                          setCart({})
                        }}
                      >
                        Transaksi baru
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className={styles.dashCartLines}>
                        {cartLines.length === 0 ? (
                          <p className={styles.dashEmptyText}>Pilih produk di sebelah kiri untuk mulai simulasi.</p>
                        ) : (
                          cartLines.map((line) => (
                            <div className={styles.dashCartLine} key={line.id}>
                              <span>{line.qty}× {line.name}</span>
                              <strong>{idrFormatter.format(line.subtotal)}</strong>
                            </div>
                          ))
                        )}
                      </div>

                      <div className={styles.dashPaymentToggle}>
                        <button
                          type="button"
                          className={`${styles.dashPayOption} ${paymentMethod === 'QRIS' ? styles.dashPayOptionActive : ''}`}
                          onClick={() => setPaymentMethod('QRIS')}
                        >
                          QRIS
                        </button>
                        <button
                          type="button"
                          className={`${styles.dashPayOption} ${paymentMethod === 'Tunai' ? styles.dashPayOptionActive : ''}`}
                          onClick={() => setPaymentMethod('Tunai')}
                        >
                          Tunai
                        </button>
                      </div>

                      <div className={styles.dashCartTotal}>
                        <span>Total</span>
                        <strong>{idrFormatter.format(cartTotal)}</strong>
                      </div>

                      <button
                        type="button"
                        className={styles.dashPrimaryBtn}
                        onClick={handleCheckout}
                        disabled={cartTotal === 0}
                      >
                        Catat Transaksi
                      </button>
                    </>
                  )}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'stok' && (
            <div role="tabpanel">
              <div className={styles.dashSubHeader}>
                <div className={styles.dashTitleGroup}>
                  <span className={styles.dashHeaderIcon}>
                    <Store size={15} />
                  </span>
                  <span className={styles.dashTitle}>Kontrol Stok Barang</span>
                </div>
                <div className={styles.dashFilterBar}>
                  {([
                    { id: 'semua', label: `Semua (${stockItems.length})` },
                    { id: 'aman', label: `Aman (${safeStockCount})` },
                    { id: 'menipis', label: `Menipis (${lowStockCount})` },
                  ] as const).map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      className={`${styles.dashFilterBtn} ${stockFilter === f.id ? styles.dashFilterBtnActive : ''}`}
                      onClick={() => setStockFilter(f.id)}
                    >
                      {f.label}
                    </button>
                  ))}
                  {stockModified && (
                    <button
                      type="button"
                      className={styles.dashResetBtn}
                      onClick={() => {
                        setStockItems(INITIAL_STOCK)
                        setStockFilter('semua')
                      }}
                    >
                      <RotateCcw size={12} /> Reset
                    </button>
                  )}
                </div>
              </div>

              <div className={styles.dashStockList}>
                {filteredStock.length === 0 ? (
                  <p className={styles.dashEmptyText}>Tidak ada bahan pada kategori ini.</p>
                ) : (
                  filteredStock.map((item) => {
                    const isLow = item.stock < item.min
                    const restockAmt = item.unit === 'pcs' ? 80 : 10
                    return (
                      <div className={styles.dashStockRow} key={item.id}>
                        <div className={styles.dashStockInfo}>
                          <strong>{item.name}</strong>
                          <span>Minimum {item.min} {item.unit}</span>
                        </div>
                        <div className={styles.dashStockRight}>
                          <span className={styles.dashStockQty}>{item.stock} {item.unit}</span>
                          <span className={isLow ? styles.statusWarn : styles.statusOk}>
                            {isLow ? 'Menipis' : 'Aman'}
                          </span>
                          {isLow && (
                            <button
                              type="button"
                              className={styles.dashRestockBtn}
                              onClick={() =>
                                setStockItems((prev) =>
                                  prev.map((s) => (s.id === item.id ? { ...s, stock: s.stock + restockAmt } : s))
                                )
                              }
                            >
                              Restok +{restockAmt}
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })
                )}
              </div>
            </div>
          )}

          {activeTab === 'laporan' && (
            <div role="tabpanel">
              <div className={styles.dashSubHeader}>
                <div className={styles.dashTitleGroup}>
                  <span className={styles.dashHeaderIcon}>
                    <BarChart3 size={15} />
                  </span>
                  <span className={styles.dashTitle}>Laporan Keuangan · {dataset.periodLabel}</span>
                </div>
                <button type="button" className={styles.dashSecondaryBtnSm} onClick={togglePeriod}>
                  Ganti ke {period === '7d' ? '30 hari' : '7 hari'}
                </button>
              </div>

              <div className={styles.metricGrid}>
                <div className={styles.metric}>
                  <span className={styles.metricLabel}>Omzet Kotor</span>
                  <strong className={styles.metricValue}>{dataset.report.gross}</strong>
                </div>
                <div className={styles.metric}>
                  <span className={styles.metricLabel}>HPP / Modal</span>
                  <strong className={styles.metricValue}>{dataset.report.cogs}</strong>
                </div>
                <div className={styles.metric}>
                  <span className={styles.metricLabel}>Biaya Operasional</span>
                  <strong className={styles.metricValue}>{dataset.report.opex}</strong>
                </div>
                <div className={styles.metric}>
                  <span className={styles.metricLabel}>Laba Bersih</span>
                  <strong className={`${styles.metricValue} ${styles.statusOk}`}>{dataset.report.netProfit}</strong>
                </div>
              </div>

              <div className={styles.dashReportSplit}>
                <div className={styles.dashReportBox}>
                  <div className={styles.dashReportBoxHead}>
                    <strong>Komposisi Omzet</strong>
                    <span>100%</span>
                  </div>
                  <div className={styles.dashBreakdownBar} aria-hidden="true">
                    <span className={styles.barCogs} style={{ width: `${dataset.report.cogsPct}%` }} />
                    <span className={styles.barOpex} style={{ width: `${dataset.report.opexPct}%` }} />
                    <span className={styles.barProfit} style={{ width: `${dataset.report.profitPct}%` }} />
                  </div>
                  <div className={styles.dashBreakdownLegend}>
                    <span><i className={styles.dotCogs} /> HPP {dataset.report.cogsPct}%</span>
                    <span><i className={styles.dotOpex} /> Operasional {dataset.report.opexPct}%</span>
                    <span><i className={styles.dotProfit} /> Laba Bersih {dataset.report.profitPct}%</span>
                  </div>
                </div>

                <div className={styles.dashReportBox}>
                  <div className={styles.dashReportBoxHead}>
                    <strong>Kategori Penjualan</strong>
                    <span>Kontribusi</span>
                  </div>
                  <div className={styles.dashCatList}>
                    {dataset.report.categories.map((cat) => (
                      <div className={styles.dashCatRow} key={cat.name}>
                        <span>{cat.name}</span>
                        <div>
                          <strong>{cat.revenue}</strong>
                          <small>{cat.share}</small>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'ai' && (
            <div role="tabpanel">
              <div className={styles.dashSubHeader}>
                <div className={styles.dashTitleGroup}>
                  <span className={styles.dashHeaderIcon}>
                    <Sparkles size={15} />
                  </span>
                  <span className={styles.dashTitle}>Rapor Kesehatan Bisnis (AI)</span>
                </div>
                <span className={styles.dashLiveBadge}>
                  <span className={styles.dashLiveDot} />
                  Skor keseluruhan: 82/100
                </span>
              </div>

              <div className={styles.dashAiGrid}>
                <div className={styles.dashAiDimensions}>
                  {AI_DIMENSIONS.map((dim) => {
                    const isActive = dim.id === activeDimension.id
                    return (
                      <button
                        key={dim.id}
                        type="button"
                        className={`${styles.dashAiDimBtn} ${isActive ? styles.dashAiDimBtnActive : ''}`}
                        onClick={() => setActiveDimensionId(dim.id)}
                      >
                        <span>{dim.label}</span>
                        <strong>{dim.score}</strong>
                      </button>
                    )
                  })}
                </div>

                <div className={styles.dashAiDetail}>
                  <div className={styles.dashAiDetailTop}>
                    <div>
                      <span className={styles.metricLabel}>Evaluasi dimensi</span>
                      <h4>{activeDimension.label}</h4>
                    </div>
                    <div className={styles.dashAiScoreWrap}>
                      <strong>{activeDimension.score}</strong>
                      <span className={activeDimension.status === 'Sehat' ? styles.statusOk : styles.statusWarn}>
                        {activeDimension.status}
                      </span>
                    </div>
                  </div>

                  <div className={styles.bentoScoreTrack}>
                    <span className={styles.bentoScoreFill} style={{ width: `${activeDimension.score}%` }} />
                  </div>

                  <p className={styles.dashAiSummary}>{activeDimension.summary}</p>

                  <div className={styles.dashAiRecommendation}>
                    <strong>Saran prioritas</strong>
                    <p>{activeDimension.action}</p>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
