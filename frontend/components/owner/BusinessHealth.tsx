'use client'

import { useState, useCallback, useEffect } from 'react'
import { Sparkles, RefreshCw, CheckCircle, Bot, DollarSign, Building2 } from 'lucide-react'
import { SectionCard, StatusTag, FormatRupiah } from '@/components/ui/Cards'
import { PageHeader } from '@/components/layout/Topbar'
import {
  PolarAngleAxis,
  PolarGrid,
  PolarRadiusAxis,
  Radar,
  RadarChart,
  ResponsiveContainer,
  Tooltip,
} from 'recharts'
import { FinancialHealthInput, BusinessHealthDiagnosis } from '@intelligence/index'
import { normalizeAiResponseText } from '@intelligence/ai/normalize-text'
import { getUserFacingError } from '@/lib/user-facing-error'
import { secureGetItem, secureRemoveItem, secureSetItem } from '@/lib/secure-storage'

interface Props {
  initialInput: FinancialHealthInput
  initialDiagnosis: BusinessHealthDiagnosis
  pastCheckups?: any[]
  ownerId: string
}

function renderBoldText(text: string) {
  const parts = text.split(/(\*\*[^*]+\*\*)/g)
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return <strong key={idx}>{part.slice(2, -2)}</strong>
    }
    return <span key={idx}>{part}</span>
  })
}

// Markdown formatter yang rapi dan aman untuk narasi AI eksekutif
function FormattedAiNarration({ text }: { text: string }) {
  if (!text) return null

  const lines = normalizeAiResponseText(text).split('\n')
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10, fontSize: 14, lineHeight: 1.7, color: 'var(--ink)' }}>
      {lines.map((line, idx) => {
        const trimmed = line.trim()
        if (!trimmed) return <div key={idx} style={{ height: 6 }} />

        // Heading 2
        if (trimmed.startsWith('## ')) {
          return (
            <h3 key={idx} style={{
              fontSize: 17, fontWeight: 800, color: 'var(--ink)', margin: '14px 0 4px',
              borderBottom: '2px solid var(--line)', paddingBottom: 6, display: 'flex', alignItems: 'center', gap: 8
            }}>
              {trimmed.replace('## ', '')}
            </h3>
          )
        }

        // Heading 3
        if (trimmed.startsWith('### ')) {
          return (
            <h4 key={idx} style={{
              fontSize: 15, fontWeight: 700, color: 'var(--acc)', margin: '10px 0 2px'
            }}>
              {trimmed.replace('### ', '')}
            </h4>
          )
        }

        // Bullet point
        if (trimmed.startsWith('* ') || trimmed.startsWith('- ')) {
          const content = trimmed.substring(2)
          return (
            <div key={idx} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', paddingLeft: 4 }}>
              <span style={{ color: 'var(--acc)', fontWeight: 800, marginTop: 2 }}>•</span>
              <div>{renderBoldText(content)}</div>
            </div>
          )
        }

        // Numbered list
        if (/^\d+\.\s/.test(trimmed)) {
          const match = trimmed.match(/^(\d+\.)\s(.*)/)
          if (match) {
            return (
              <div key={idx} style={{ display: 'flex', gap: 8, alignItems: 'flex-start', paddingLeft: 4 }}>
                <span style={{ color: 'var(--acc)', fontWeight: 800, minWidth: 20 }}>{match[1]}</span>
                <div>{renderBoldText(match[2])}</div>
              </div>
            )
          }
        }

        // Regular paragraph with bold support
        return (
          <p key={idx} style={{ margin: 0 }}>{renderBoldText(trimmed)}</p>
        )
      })}
    </div>
  )
}

export default function BusinessHealthClient({
  initialInput,
  initialDiagnosis,
  ownerId
}: Props) {
  const cacheKey = `fluxa_ai_narration_cache:${ownerId}`

  const [input, setInput] = useState<FinancialHealthInput>(initialInput)
  const [diagnosis, setDiagnosis] = useState<BusinessHealthDiagnosis>(initialDiagnosis)
  const [loading, setLoading] = useState(false)

  // Inisialisasi state identik antara server (SSR) dan client untuk mencegah hydration mismatch
  const [aiNarration, setAiNarration] = useState<string>(
    initialDiagnosis.ai_insights || initialDiagnosis.summary || ''
  )
  const [aiSource, setAiSource] = useState<'ai_llm' | 'heuristic_engine'>('heuristic_engine')

  // Restore cache dari encrypted sessionStorage setelah komponen mount di browser
  useEffect(() => {
    let active = true
    const logicalKey = `ai_narration_cache:${ownerId}`
    void secureGetItem<{ narration?: string; source?: 'ai_llm' | 'heuristic_engine' }>(
      'session',
      logicalKey,
      { scope: 'sec', legacyKey: cacheKey }
    ).then((parsed) => {
      if (!active || !parsed) return
      if (parsed.narration) setAiNarration(parsed.narration)
      if (parsed.source) setAiSource(parsed.source)
    })
    return () => { active = false }
  }, [cacheKey, ownerId])
  // Simpan ke encrypted sessionStorage setiap kali narasi/source berubah
  const persistCache = useCallback((narration: string, source: string) => {
    if (typeof window !== 'undefined') {
      void secureSetItem('session', `ai_narration_cache:${ownerId}`, { narration, source }, 'sec', cacheKey)
    }
  }, [cacheKey, ownerId])

  const handleGenerate = async () => {
    // Hapus cache lama sebelum generate ulang
    if (typeof window !== 'undefined') {
      void secureRemoveItem('session', `ai_narration_cache:${ownerId}`, {
        scope: 'sec',
        legacyKey: cacheKey,
      })
    }
    setLoading(true)
    try {
      const res = await fetch('/api/business-health', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          period_start: input.period_start,
          period_end: input.period_end,
        })
      })

      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'Gagal generate diagnosis')

      if (data.data) {
        const newNarration = data.data.ai_insights || data.data.summary
        const newSource = data.data.source
        if (data.data.input) {
          setInput(data.data.input)
        }
        setDiagnosis(data.data)
        setAiNarration(newNarration)
        setAiSource(newSource)
        // Simpan ke cache agar tidak hilang saat navigasi
        persistCache(newNarration, newSource)
      }
    } catch (err: any) {
      console.error('Error generating AI checkup:', err)
      alert(getUserFacingError(err, 'Rapor kesehatan belum dapat diproses. Silakan coba lagi.'))
    } finally {
      setLoading(false)
    }
  }

  const { metrics } = diagnosis
  const overallScore = metrics.health_score
  const dimensions = metrics.dimension_scores || []

  const radarData = dimensions.map(d => ({
    subject: d.dimension,
    score: d.score
  }))

  const scoreColor = (score: number) =>
    score >= 70 ? 'var(--ok)' : score >= 45 ? 'var(--warn)' : 'var(--bad)'

  return (
    <div>
      <PageHeader
        title="AI Business Health Checkup"
        subtitle="Diagnosis kesehatan finansial UMKM berbasis data transaksi riil kasir & AI Executive Advisor"
        actions={
          <button
            id="generate-checkup-btn"
            className="btn btn-primary"
            onClick={handleGenerate}
            disabled={loading}
            style={{ gap: 6 }}
          >
            {loading ? (
              <RefreshCw size={14} style={{ animation: 'spin 1s linear infinite' }} />
            ) : (
              <Sparkles size={14} />
            )}
            {loading ? 'Menganalisis data finansial...' : 'Generate Rapor AI (Live)'}
          </button>
        }
      />

      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>

      {/* Banner Status Integrasi AI */}
      <div style={{
        display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap',
        gap: 12, padding: '12px 18px', background: 'var(--panel)', border: '1px solid var(--line)',
        borderRadius: 12, marginBottom: 20
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{
            width: 34, height: 34, borderRadius: 8,
            background: aiSource === 'ai_llm' ? 'var(--oks)' : 'var(--accs)',
            color: aiSource === 'ai_llm' ? 'var(--ok)' : 'var(--acc)',
            display: 'flex', alignItems: 'center', justifyContent: 'center'
          }}>
            <Bot size={18} />
          </div>
          <div>
            <div style={{ fontSize: 13, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 8 }}>
              Engine Analisis: {aiSource === 'ai_llm' ? 'FluxAI Intelligence Engine (Live)' : 'Deterministic Financial Engine (Standar Akuntansi UMKM)'}
              <span style={{
                fontSize: 11, padding: '2px 8px', borderRadius: 12, fontWeight: 700,
                background: aiSource === 'ai_llm' ? 'var(--oks)' : 'var(--accs)',
                color: aiSource === 'ai_llm' ? 'var(--ok)' : 'var(--acc)'
              }}>
                {aiSource === 'ai_llm' ? '● Real AI Live' : '● Rule-Based Engine'}
              </span>
            </div>
            <div style={{ fontSize: 11, color: 'var(--mute)' }}>
              Sumber data transaksi: Supabase DB ({input.period_start} s/d {input.period_end}) • Omzet: <FormatRupiah amount={input.revenue} /> • Utang: <FormatRupiah amount={input.payables} /> • Piutang: <FormatRupiah amount={input.receivables} />
            </div>
          </div>
        </div>

        <button
          id="re-analyze-btn"
          onClick={handleGenerate}
          disabled={loading}
          className="btn btn-secondary"
          style={{ fontSize: 12, padding: '5px 12px' }}
        >
          <RefreshCw size={12} /> Refresh Analisis AI
        </button>
      </div>

      {/* Skor Keseluruhan & Radar Chart 6 Dimensi */}
      <div className="hb-score-grid">
        {/* Gauge Score */}
        <div className="card" style={{ textAlign: 'center', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 12 }}>
          <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--mute)' }}>Skor Kesehatan Komposit</div>
          <div style={{
            width: 130, height: 130, borderRadius: '50%',
            background: `conic-gradient(${scoreColor(overallScore)} 0% ${overallScore}%, var(--line) ${overallScore}% 100%)`,
            display: 'flex', alignItems: 'center', justifyContent: 'center'
          }}>
            <div style={{ width: 104, height: 104, borderRadius: '50%', background: 'var(--panel)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column' }}>
              <span style={{ fontSize: 36, fontWeight: 800, color: scoreColor(overallScore), lineHeight: 1 }}>{overallScore}</span>
              <span style={{ fontSize: 12, color: 'var(--mute)', fontWeight: 600 }}>/ 100</span>
            </div>
          </div>
          <StatusTag status={metrics.status.toLowerCase()} label={`STATUS ${metrics.status}`} />
          <p style={{ fontSize: 12, color: 'var(--mute)', lineHeight: 1.5, maxWidth: 220, margin: 0 }}>
            {metrics.status === 'SEHAT'
              ? 'Bisnis memiliki margin positif dan cadangan kas memadai.'
              : metrics.status === 'WASPADA'
              ? 'Terdapat area berisiko tinggi yang perlu tindakan segera.'
              : 'Bisnis mengalami krisis likuiditas atau defisit operasional.'}
          </p>
        </div>

        {/* Radar Chart 6 Dimensi */}
        <SectionCard title="Radar 6 Dimensi Kesehatan Bisnis">
          {radarData.length === 0 ? (
            <div style={{ height: 260, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--mute)', fontSize: 13 }}>
              Data skor dimensi belum tersedia.
            </div>
          ) : (
            <div
              role="img"
              aria-label="Radar skor kesehatan bisnis untuk enam dimensi"
              style={{ width: '100%', height: 280, minWidth: 0 }}
            >
              <ResponsiveContainer width="100%" height="100%" minWidth={0} minHeight={280}>
                <RadarChart data={radarData} outerRadius="62%" margin={{ top: 16, right: 28, bottom: 12, left: 28 }}>
                  <PolarGrid stroke="var(--line)" />
                  <PolarAngleAxis
                    dataKey="subject"
                    tick={{ fill: 'var(--mute)', fontSize: 10, fontWeight: 600 }}
                  />
                  <PolarRadiusAxis
                    angle={30}
                    domain={[0, 100]}
                    tick={false}
                    axisLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      background: 'var(--panel)',
                      border: '1px solid var(--line)',
                      borderRadius: 10,
                      color: 'var(--ink)',
                      fontSize: 12,
                    }}
                    formatter={value => [`${Number(value)}/100`, 'Skor']}
                  />
                  <Radar
                    name="Skor kesehatan"
                    dataKey="score"
                    stroke="var(--acc)"
                    fill="var(--acc)"
                    fillOpacity={0.24}
                    strokeWidth={2}
                    dot={{ r: 3, fill: 'var(--acc)' }}
                    isAnimationActive={false}
                  />
                </RadarChart>
              </ResponsiveContainer>
            </div>
          )}
        </SectionCard>
      </div>

      {/* Narasi AI / Advisor Eksekutif */}
      <div style={{ marginBottom: 20 }}>
        <SectionCard
          title={aiSource === 'ai_llm' ? 'Analisis Eksekutif dari FluxAI' : 'Diagnosis Finansial Eksekutif'}
          action={
            <span style={{
              fontSize: 11, fontWeight: 700, padding: '4px 10px', borderRadius: 8,
              background: aiSource === 'ai_llm' ? 'var(--oks)' : 'var(--bg)',
              color: aiSource === 'ai_llm' ? 'var(--ok)' : 'var(--ink)'
            }}>
              {aiSource === 'ai_llm' ? <span style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}><CheckCircle size={12} /> Terverifikasi AI Live</span> : 'Rule Engine'}
            </span>
          }
        >
          {/* FluxAI Intro Banner */}
          <div className="owner-ai-intro-banner" style={{
            borderRadius: 14, padding: '20px 24px', marginBottom: 18,
            display: 'flex', alignItems: 'center', gap: 18, position: 'relative', overflow: 'hidden'
          }}>
            {/* Decorative glow blobs */}
            <div style={{
              position: 'absolute', top: -30, right: -30, width: 120, height: 120,
              borderRadius: '50%', background: 'rgba(47,107,255,0.25)', filter: 'blur(40px)', pointerEvents: 'none'
            }} />
            <div style={{
              position: 'absolute', bottom: -20, left: '40%', width: 80, height: 80,
              borderRadius: '50%', background: 'rgba(99,179,237,0.15)', filter: 'blur(28px)', pointerEvents: 'none'
            }} />

            {/* Avatar icon */}
            <div style={{
              width: 54, height: 54, borderRadius: 16, flexShrink: 0,
              background: 'linear-gradient(135deg, #2F6BFF, #63b3ed)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              boxShadow: '0 0 24px rgba(47,107,255,0.55)'
            }}>
              <Bot size={26} color="#fff" />
            </div>

            {/* Text */}
            <div style={{ zIndex: 1 }}>
              <div style={{
                fontSize: 18, fontWeight: 800, color: 'var(--ink)', letterSpacing: '-0.3px',
                display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap'
              }}>
                Halo, saya{' '}
                <span style={{
                  background: 'linear-gradient(90deg, #63b3ed, #90cdf4, #63b3ed)',
                  WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent',
                  backgroundClip: 'text', fontWeight: 900
                }}>
                  FluxAI
                </span>
                <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--mute)', letterSpacing: 0 }}>
                  Analisis kesehatan bisnis
                </span>
              </div>
              <div style={{ fontSize: 13, color: 'var(--mute)', marginTop: 4, lineHeight: 1.5 }}>
                Saya menganalisis data keuangan toko Anda secara real-time dari database
                dan menyajikan diagnosis bisnis yang terukur, konkret, dan bebas rekayasa.
              </div>
            </div>
          </div>

          <div style={{
            background: 'var(--bg)', borderRadius: 12, padding: '20px 24px',
            boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.02)'
          }}>
            <FormattedAiNarration text={aiNarration} />
          </div>
        </SectionCard>
      </div>

      {/* Audit Data Konkret dari Database (Bukti Transparansi) */}
      <div style={{ marginBottom: 20 }}>
        <SectionCard title="Audit Bukti Database: Rincian Utang, Piutang & Beban Riil yang Dianalisis AI">
          <div className="hb-audit-grid">
            {/* Tabel Utang & Piutang Riil */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Building2 size={15} color="var(--warn)" />
                  Utang Usaha & Supplier ({input.payable_details?.length || 0})
                </div>
                <div className="table-container">
                  <table className="data-table" style={{ fontSize: 12, minWidth: 420 }}>
                    <thead>
                      <tr>
                        <th>Pihak / Supplier</th>
                        <th>Tgl Buat</th>
                        <th>Jatuh Tempo</th>
                        <th>Sisa Utang</th>
                      </tr>
                    </thead>
                    <tbody>
                      {input.payable_details && input.payable_details.length > 0 ? (
                        input.payable_details.map((r, i) => {
                          const isOverdue = r.due_date && new Date(r.due_date) < new Date()
                          return (
                            <tr key={i}>
                              <td style={{ fontWeight: 600 }}>{r.customer_name}</td>
                              <td style={{ color: 'var(--mute)' }}>{r.created_at.split('T')[0]}</td>
                              <td style={{ color: isOverdue ? 'var(--bad)' : 'var(--ink)', fontWeight: isOverdue ? 700 : 400 }}>
                                {r.due_date || '-'} {isOverdue && <span style={{ color: 'var(--bad)', fontSize: 10 }}>[LEWAT]</span>}
                              </td>
                              <td style={{ fontWeight: 700, color: 'var(--warn)' }}>
                                <FormatRupiah amount={r.remaining_amount} />
                              </td>
                            </tr>
                          )
                        })
                      ) : (
                        <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--mute)' }}>Tidak ada utang usaha</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Building2 size={15} color="var(--acc)" />
                  Piutang Usaha & Pelanggan ({input.receivable_details?.length || 0})
                </div>
                <div className="table-container">
                  <table className="data-table" style={{ fontSize: 12, minWidth: 420 }}>
                    <thead>
                      <tr>
                        <th>Pihak / Pelanggan</th>
                        <th>Tgl Buat</th>
                        <th>Jatuh Tempo</th>
                        <th>Sisa Piutang</th>
                      </tr>
                    </thead>
                    <tbody>
                      {input.receivable_details && input.receivable_details.length > 0 ? (
                        input.receivable_details.map((r, i) => {
                          const isOverdue = r.due_date && new Date(r.due_date) < new Date()
                          return (
                            <tr key={i}>
                              <td style={{ fontWeight: 600 }}>{r.customer_name}</td>
                              <td style={{ color: 'var(--mute)' }}>{r.created_at.split('T')[0]}</td>
                              <td style={{ color: isOverdue ? 'var(--bad)' : 'var(--ink)', fontWeight: isOverdue ? 700 : 400 }}>
                                {r.due_date || '-'} {isOverdue && <span style={{ color: 'var(--bad)', fontSize: 10 }}>[LEWAT]</span>}
                              </td>
                              <td style={{ fontWeight: 700, color: 'var(--acc)' }}>
                                <FormatRupiah amount={r.remaining_amount} />
                              </td>
                            </tr>
                          )
                        })
                      ) : (
                        <tr><td colSpan={4} style={{ textAlign: 'center', color: 'var(--mute)' }}>Tidak ada piutang</td></tr>
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>

            {/* Tabel Biaya Riil */}
            <div>
              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, display: 'flex', alignItems: 'center', gap: 6 }}>
                <DollarSign size={15} color="var(--bad)" />
                Beban Operasional di Database ({input.expense_details?.length || 0})
              </div>
              <div className="table-container">
                <table className="data-table" style={{ fontSize: 12, minWidth: 420 }}>
                  <thead>
                    <tr>
                      <th>Tanggal</th>
                      <th>Deskripsi Pos</th>
                      <th>Nominal</th>
                    </tr>
                  </thead>
                  <tbody>
                    {input.expense_details && input.expense_details.length > 0 ? (
                      input.expense_details.map((e, i) => (
                        <tr key={i}>
                          <td style={{ color: 'var(--mute)' }}>{e.expense_date}</td>
                          <td style={{ fontWeight: 600 }}>{e.description}</td>
                          <td style={{ fontWeight: 700, color: 'var(--bad)' }}>
                            <FormatRupiah amount={e.amount} />
                          </td>
                        </tr>
                      ))
                    ) : (
                      <tr><td colSpan={3} style={{ textAlign: 'center', color: 'var(--mute)' }}>Tidak ada biaya</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </SectionCard>
      </div>

      {/* Rincian Evaluasi 6 Dimensi */}
      <SectionCard title="Evaluasi Dimensi & Rencana Aksi Prioritas">
        <div className="hb-dimension-grid">
          {dimensions.map(dim => (
            <div
              key={dim.dimension}
              style={{
                border: '1px solid var(--line)', borderRadius: 12, padding: 16,
                background: 'var(--panel)', display: 'flex', flexDirection: 'column', gap: 8
              }}
            >
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontWeight: 700, fontSize: 14 }}>{dim.dimension}</span>
                <span style={{
                  fontWeight: 800, fontSize: 14, color: scoreColor(dim.score),
                  background: 'var(--bg)', padding: '2px 8px', borderRadius: 6
                }}>
                  {dim.score} / 100
                </span>
              </div>

              {/* Progress bar */}
              <div style={{ height: 6, width: '100%', background: 'var(--line)', borderRadius: 3, overflow: 'hidden' }}>
                <div style={{
                  height: '100%', width: `${dim.score}%`,
                  background: scoreColor(dim.score), borderRadius: 3
                }} />
              </div>

              <div style={{ fontSize: 12, color: 'var(--mute)', lineHeight: 1.5, marginTop: 4 }}>
                <strong>Penyebab:</strong> {dim.cause}
              </div>

              <div style={{
                fontSize: 12, color: 'var(--ink)', background: 'var(--bg)',
                padding: '8px 10px', borderRadius: 8, marginTop: 'auto', borderLeft: `3px solid ${scoreColor(dim.score)}`
              }}>
                <strong>Aksi:</strong> {dim.action}
              </div>
            </div>
          ))}
        </div>
      </SectionCard>
    </div>
  )
}
