/**
 * intelligence/services/business-health/calculator.ts
 * Logika perhitungan rasio finansial UMKM dan scoring kesehatan bisnis komposit.
 */

import type { FinancialHealthInput, FinancialHealthMetrics, HealthStatus } from './types';

function computePeriodDays(start?: string, end?: string): number {
  if (!start || !end) return 30;
  const startMs = Date.parse(`${start}T00:00:00Z`);
  const endMs = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs) || endMs < startMs) return 30;
  const diffDays = Math.floor((endMs - startMs) / (24 * 60 * 60 * 1000)) + 1;
  return Math.max(1, diffDays);
}

export function calculateFinancialMetrics(input: FinancialHealthInput): FinancialHealthMetrics {
  const revenue = Math.max(0, Number(input.revenue) || 0);
  const cogs = Math.max(0, Number(input.cogs) || 0);
  const operating_expenses = Math.max(0, Number(input.operating_expenses) || 0);
  const cash_on_hand = Math.max(0, Number(input.cash_on_hand) || 0);
  const inventory_value = Math.max(0, Number(input.inventory_value) || 0);
  const receivables = Math.max(0, Number(input.receivables) || 0);
  const payables = Math.max(0, Number(input.payables) || 0);

  // Normalisasi periode ke ekuivalen bulanan (30 hari) agar tanggal 1 bulan baru tidak mendistorsi rasio
  const periodDays = computePeriodDays(input.period_start, input.period_end);
  const monthlyScale = 30 / periodDays;

  // 1. Laba Kotor & Bersih (Rupiah integer)
  const gross_profit = Math.round(revenue - cogs);
  const net_profit = Math.round(gross_profit - operating_expenses);

  // 2. Persentase Margin (%)
  const gross_margin_pct = revenue > 0
    ? Number(((gross_profit / revenue) * 100).toFixed(1))
    : 0;

  const net_margin_pct = revenue > 0
    ? Number(((net_profit / revenue) * 100).toFixed(1))
    : 0;

  // 3. Rasio Lancar (Current Ratio)
  // Aset lancar = Kas + Nilai Stok + Piutang. Jika bebas utang (payables = 0), batasi rapi di 99.9x (bukan jutaan kali).
  const current_assets = cash_on_hand + inventory_value + receivables;
  const current_ratio = payables > 0
    ? Number(Math.min(99.9, current_assets / payables).toFixed(2))
    : current_assets > 0 ? 99.9 : 0;

  // 4. Cash Runway (Bulan kas mampu menanggung beban operasional & pembelian stok bulanan)
  const normalizedMonthlyOutflow = (operating_expenses + cogs) * monthlyScale;
  const rawBurnRate = input.monthly_burn_rate;
  const monthly_burn = rawBurnRate !== undefined && Number.isFinite(Number(rawBurnRate))
    ? Math.max(0, Number(rawBurnRate))
    : normalizedMonthlyOutflow;

  let cash_runway_months: number;
  if (cash_on_hand <= 0) {
    cash_runway_months = 0;
  } else if (monthly_burn <= 0) {
    cash_runway_months = 12;
  } else {
    cash_runway_months = Number(Math.min(99, cash_on_hand / monthly_burn).toFixed(1));
  }

  // 5. Composite Health Score (0 - 100)
  let score = 0;

  // Skor Net Margin (Maks 35)
  if (revenue <= 0) score += 0;
  else if (net_margin_pct >= 20) score += 35;
  else if (net_margin_pct >= 10) score += 28;
  else if (net_margin_pct >= 5) score += 20;
  else if (net_margin_pct > 0) score += 12;

  // Skor Cash Runway (Maks 30)
  if (cash_runway_months >= 6) score += 30;
  else if (cash_runway_months >= 3) score += 22;
  else if (cash_runway_months >= 1) score += 12;
  else score += 2;

  // Skor Current Ratio (Maks 20)
  if (current_ratio >= 2.0) score += 20;
  else if (current_ratio >= 1.5) score += 16;
  else if (current_ratio >= 1.0) score += 10;
  else score += 3;

  // Skor Gross Margin (Maks 15)
  if (revenue <= 0) score += 0;
  else if (gross_margin_pct >= 40) score += 15;
  else if (gross_margin_pct >= 25) score += 11;
  else if (gross_margin_pct >= 15) score += 7;
  else score += 2;

  const health_score = Math.min(100, Math.max(0, Math.round(score)));

  let status: HealthStatus = 'SEHAT';
  if (health_score < 50) {
    status = 'KRITIS';
  } else if (health_score < 75) {
    status = 'WASPADA';
  }

  // 6 Dimensi Rapor Kesehatan Bisnis
  let profScore = Math.min(100, Math.max(10, Math.round((net_margin_pct * 3) + (gross_margin_pct * 0.8))));
  if (revenue <= 0) profScore = 20;

  let cfScore = Math.min(100, Math.max(10, Math.round(cash_runway_months * 18)));
  if (cash_on_hand <= 0) cfScore = 15;

  const opexRatio = revenue > 0 ? (operating_expenses / revenue) * 100 : (operating_expenses > 0 ? 100 : 0);
  const opexScore = Math.min(100, Math.max(10, Math.round(100 - (opexRatio * 1.5))));

  // Dimensi Utang & Piutang: perhitungkan baik utang usaha (payables) maupun piutang (receivables)
  const totalExposure = payables + receivables;
  let debtScore: number;
  if (totalExposure === 0) {
    debtScore = 100;
  } else {
    const liquidityBase = Math.max(cash_on_hand, revenue * monthlyScale, 1);
    const debtPressurePct = (totalExposure / liquidityBase) * 100;
    debtScore = Math.min(100, Math.max(10, Math.round(100 - debtPressurePct * 0.6)));
  }

  // Dimensi Pertumbuhan & Kapasitas Margin
  const growthScore = revenue <= 0
    ? 20
    : Math.min(100, Math.max(20, Math.round(profScore * 0.6 + cfScore * 0.4)));

  // Dimensi Perputaran Stok (COGS bulanan / nilai persediaan)
  const normalizedMonthlyCogs = cogs * monthlyScale;
  const inventoryTurnover = inventory_value > 0
    ? normalizedMonthlyCogs / inventory_value
    : (revenue > 0 ? 2 : 1);
  const stockTurnoverScore = Math.min(100, Math.max(15, Math.round(inventoryTurnover * 45)));

  const dimension_scores = [
    {
      dimension: 'Profitabilitas',
      score: profScore,
      status: profScore >= 70 ? ('sehat' as const) : profScore >= 45 ? ('waspada' as const) : ('kritis' as const),
      cause: `Margin bersih ${net_margin_pct}% dan margin kotor ${gross_margin_pct}% dari total omzet.`,
      action: profScore >= 70
        ? 'Pertahankan margin laba. Evaluasi berkala produk dengan kontribusi margin terbesar.'
        : 'Tinjau ulang harga jual produk bermargin tipis dan tekan biaya pokok kulakan.',
    },
    {
      dimension: 'Cash Flow',
      score: cfScore,
      status: cfScore >= 70 ? ('sehat' as const) : cfScore >= 45 ? ('waspada' as const) : ('kritis' as const),
      cause: `Cadangan kas Rp ${cash_on_hand.toLocaleString('id-ID')} mampu menopang operasional selama ${cash_runway_months} bulan.`,
      action: cfScore >= 70
        ? 'Likuiditas kas sangat baik. Simpan 20% surplus ke rekening cadangan dana darurat.'
        : 'Perketat pengeluaran kas non-prioritas dan percepat penagihan piutang usaha.',
    },
    {
      dimension: 'Efisiensi Biaya',
      score: opexScore,
      status: opexScore >= 70 ? ('sehat' as const) : opexScore >= 45 ? ('waspada' as const) : ('kritis' as const),
      cause: `Beban operasional sebesar ${opexRatio.toFixed(1)}% dari total pendapatan penjualan.`,
      action: opexScore >= 70
        ? 'Struktur biaya operasional sangat ramping dan terkontrol dengan baik.'
        : 'Audit pos pengeluaran terbesar (sewa, listrik, logistik) dan cari opsi penghematan.',
    },
    {
      dimension: 'Utang & Piutang',
      score: debtScore,
      status: debtScore >= 70 ? ('sehat' as const) : debtScore >= 45 ? ('waspada' as const) : ('kritis' as const),
      cause: `Utang usaha Rp ${payables.toLocaleString('id-ID')} dan piutang usaha Rp ${receivables.toLocaleString('id-ID')}.`,
      action: debtScore >= 70
        ? 'Posisi utang dan piutang usaha terkendali terhadap kas dan omzet.'
        : 'Jadwalkan pelunasan utang jatuh tempo dan percepat penagihan piutang mitra.',
    },
    {
      dimension: 'Pertumbuhan',
      score: growthScore,
      status: growthScore >= 70 ? ('sehat' as const) : growthScore >= 45 ? ('waspada' as const) : ('kritis' as const),
      cause: `Total omzet periode Rp ${revenue.toLocaleString('id-ID')} dengan laba bersih Rp ${net_profit.toLocaleString('id-ID')}.`,
      action: 'Dorong repeat order melalui penawaran bundling dan optimasi produk terlaris.',
    },
    {
      dimension: 'Perputaran Stok',
      score: stockTurnoverScore,
      status: stockTurnoverScore >= 70 ? ('sehat' as const) : stockTurnoverScore >= 45 ? ('waspada' as const) : ('kritis' as const),
      cause: `Nilai persediaan barang di gudang adalah Rp ${inventory_value.toLocaleString('id-ID')}.`,
      action: stockTurnoverScore >= 70
        ? 'Perputaran stok optimal, tidak ada penumpukan barang berlebih.'
        : 'Segera lakukan clearance promo untuk barang slow-moving agar modal kembali cair.',
    },
  ];

  return {
    gross_profit,
    net_profit,
    gross_margin_pct,
    net_margin_pct,
    current_ratio,
    cash_runway_months,
    health_score,
    status,
    dimension_scores,
  };
}
