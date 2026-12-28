import { NextResponse } from 'next/server'
import { evaluateBusinessHealth, generateAiHealthInsights } from '@intelligence/index'
import { createClient } from '@/lib/supabase/server'
import { loadOwnerBusinessHealthData } from '@/lib/business-health-data'

export const maxDuration = 30

// Sliding-window per-user rate limit (10 checkups per 5 minutes)
const CHECKUP_WINDOW_MS = 5 * 60 * 1000
const CHECKUP_MAX_REQUESTS = 10
const userRequestLog = new Map<string, number[]>()

function isUserRateLimited(userId: string): boolean {
  const now = Date.now()
  if (userRequestLog.size > 500) {
    for (const [k, list] of userRequestLog.entries()) {
      const fresh = list.filter((ts) => now - ts < CHECKUP_WINDOW_MS)
      if (fresh.length === 0) userRequestLog.delete(k)
      else userRequestLog.set(k, fresh)
    }
  }
  const timestamps = (userRequestLog.get(userId) ?? []).filter((ts) => now - ts < CHECKUP_WINDOW_MS)
  if (timestamps.length >= CHECKUP_MAX_REQUESTS) {
    userRequestLog.set(userId, timestamps)
    return true
  }
  timestamps.push(now)
  userRequestLog.set(userId, timestamps)
  return false
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError) throw authError
    if (!user) return NextResponse.json({ error: 'Silakan login.' }, { status: 401 })

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, approval_status, business_id, full_name')
      .eq('id', user.id)
      .single()
    if (profileError) throw profileError
    if (profile.role !== 'owner' || profile.approval_status !== 'approved' || !profile.business_id) {
      return NextResponse.json({ error: 'Fitur ini hanya tersedia untuk Owner yang disetujui.' }, { status: 403 })
    }

    // Verifikasi akses trial/langganan aktif sebelum menjalankan diagnosis AI (cegah bypass saveToDb: false)
    const { data: hasActiveAccess, error: accessError } = await supabase.rpc('is_owner')
    if (accessError || !hasActiveAccess) {
      return NextResponse.json(
        { error: 'Masa akses aktif atau langganan Anda telah berakhir. Silakan perpanjang langganan terlebih dahulu.' },
        { status: 403 }
      )
    }

    if (isUserRateLimited(user.id)) {
      return NextResponse.json(
        { error: 'Terlalu banyak permintaan diagnosis dalam waktu singkat. Silakan tunggu beberapa menit.' },
        { status: 429 }
      )
    }

    let body: { period_start?: unknown; period_end?: unknown; saveToDb?: unknown }
    try {
      body = await request.json()
    } catch {
      return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
    }

    const isValidDate = (value: unknown): value is string =>
      typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value
    if (!body || !isValidDate(body.period_start) || !isValidDate(body.period_end) || body.period_start > body.period_end) {
      return NextResponse.json({ error: 'Periode diagnosis tidak valid.' }, { status: 400 })
    }

    const { input } = await loadOwnerBusinessHealthData(
      supabase,
      {
        businessId: profile.business_id,
        ownerName: profile.full_name || 'Pemilik',
      },
      { periodStart: body.period_start, periodEnd: body.period_end },
      { includePastCheckups: false }
    )

    const diagnosis = evaluateBusinessHealth(input)
    const aiResult = await generateAiHealthInsights(input, diagnosis.metrics)

    if (body.saveToDb !== false) {
      const { error: saveError } = await supabase.from('checkups').insert({
        business_id: profile.business_id,
        period_start: input.period_start,
        period_end: input.period_end,
        overall_score: diagnosis.metrics.health_score,
        health_status: diagnosis.metrics.status.toLowerCase(),
        revenue: input.revenue,
        cogs: input.cogs,
        gross_profit: diagnosis.metrics.gross_profit,
        operating_expenses: input.operating_expenses,
        net_profit: diagnosis.metrics.net_profit,
        metrics: diagnosis.metrics,
        ai_recommendations: aiResult.insights,
        created_by: user.id,
      })
      if (saveError) throw saveError
    }

    return NextResponse.json({
      success: true,
      data: {
        ...diagnosis,
        ai_insights: aiResult.insights,
        source: aiResult.source,
        model: aiResult.model,
        notice: aiResult.source === 'heuristic_engine'
          ? 'Menampilkan analisis rasio akuntansi deterministik.'
          : undefined,
      },
    })
  } catch (error: unknown) {
    console.error('Error calculating business health:', error)
    return NextResponse.json(
      { error: 'Diagnosis kesehatan bisnis belum dapat dibuat. Silakan coba lagi.' },
      { status: 500 }
    )
  }
}
