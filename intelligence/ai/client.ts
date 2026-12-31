/**
 * intelligence/ai/client.ts
 * AI Advisor client wrapper untuk Business Health Checkup.
 */

import { FinancialHealthInput, FinancialHealthMetrics } from '../services/business-health/types';
import { buildDiagnosticPrompt, BUSINESS_HEALTH_SYSTEM_PROMPT } from './prompts';
import { normalizeAiResponseText } from './normalize-text';
import { callGeminiText } from './gemini';

export interface AiDiagnosisResponse {
  insights: string;
  source: 'ai_llm' | 'heuristic_engine';
  model?: string;
  error?: string;
}

export async function generateAiHealthInsights(
  input: FinancialHealthInput,
  metrics: FinancialHealthMetrics,
  customApiKey?: string,
  options?: { skipAi?: boolean }
): Promise<AiDiagnosisResponse> {
  const apiKey = customApiKey || process.env.GEMINI_API_KEY || process.env.AI_API_KEY;

  if (apiKey && !options?.skipAi) {
    const prompt = buildDiagnosticPrompt(input, metrics);
    const result = await callGeminiText({
      apiKey,
      systemInstruction: BUSINESS_HEALTH_SYSTEM_PROMPT,
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      temperature: 0.4,
      maxOutputTokens: 3072,
      totalBudgetMs: 18_000,
      perAttemptTimeoutMs: 10_000,
    });

    if (result.ok && result.text) {
      const cleaned = normalizeAiResponseText(result.text)
        .replace(/<script[\s\S]*?<\/script>/gi, '')
        .replace(/<\/?(?:script|iframe|object|embed|style|img|svg|link|meta)[^>]*>/gi, '')
        .trim();
      return {
        insights: cleaned,
        source: 'ai_llm',
        model: 'FluxAI Intelligence Engine (Live API)',
      };
    }

    console.warn('All AI candidate models failed in business-health:', result.errorMessage);
    return {
      insights: generateDeterministicNarrative(input, metrics),
      source: 'heuristic_engine',
      error: 'Layanan AI sedang sibuk. Menampilkan analisis rasio akuntansi deterministik.',
    };
  }

  return {
    insights: generateDeterministicNarrative(input, metrics),
    source: 'heuristic_engine',
  };
}

function generateDeterministicNarrative(input: FinancialHealthInput, metrics: FinancialHealthMetrics): string {
  const statusLabel = metrics.status === 'SEHAT' ? 'zona sehat dan stabil' : metrics.status === 'WASPADA' ? 'zona waspada' : 'zona krisis likuiditas';

  const marginNote = metrics.net_margin_pct >= 15
    ? `Profitabilitas bisnis solid dengan margin bersih ${metrics.net_margin_pct}% (Laba Bersih Rp ${metrics.net_profit.toLocaleString('id-ID')}).`
    : `Margin bersih tercatat ${metrics.net_margin_pct}%, tergolong tipis untuk menghadapi fluktuasi biaya operasional.`;

  const cashNote = input.cash_on_hand <= 0
    ? 'Saldo kas tercatat Rp 0. Pastikan pencatatan shift kasir aktif atau perbarui kas operasional toko.'
    : metrics.cash_runway_months >= 3
      ? `Cadangan kas riil Rp ${input.cash_on_hand.toLocaleString('id-ID')} mencukupi untuk operasional ${metrics.cash_runway_months} bulan ke depan.`
      : `Peringatan kas: Cadangan kas hanya bertahan ${metrics.cash_runway_months} bulan tanpa adanya omzet masuk.`;

  const debtNote = input.payables > input.cash_on_hand
    ? `Perhatian utang usaha: Kewajiban ke supplier/vendor (Rp ${input.payables.toLocaleString('id-ID')}) melampaui saldo kas tersedia.`
    : input.receivables > input.cash_on_hand && input.receivables > 0
      ? `Perhatian piutang: Piutang usaha (Rp ${input.receivables.toLocaleString('id-ID')}) melampaui kas fisik yang tersedia.`
      : 'Rasio utang dan piutang usaha terkendali terhadap saldo kas aktif.';

  return `Berdasarkan data pembukuan dan transaksi riil dari sistem kasir, bisnis Anda saat ini berada di **${statusLabel}** dengan skor komposit **${metrics.health_score}/100**.

**Temuan Utama Kondisi Keuangan:**
- ${marginNote}
- ${cashNote}
- ${debtNote}
- Aset persediaan produk di toko bernilai Rp ${input.inventory_value.toLocaleString('id-ID')}.

**Rekomendasi Rencana Aksi Minggu Ini:**
1. **Amankan Kas:** ${metrics.cash_runway_months < 3 ? 'Prioritaskan penagihan piutang jatuh tempo dan jadwalkan pembayaran utang secara bertahap.' : 'Alokasikan 15% dari keuntungan ke rekening dana darurat bisnis.'}
2. **Efisiensi Beban:** Evaluasi pos beban operasional (Rp ${input.operating_expenses.toLocaleString('id-ID')}) untuk memangkas pengeluaran yang tidak mendukung omzet.
3. **Optimasi Stok:** Pastikan tidak ada penumpukan barang lambat laku (slow-moving) agar modal kerja tidak mengendap di gudang.`;
}
