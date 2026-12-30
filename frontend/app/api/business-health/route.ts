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
    if (authError || !user) return NextResponse.json({ error: 'Silakan login.' }, { status: 401 })

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, approval_status, business_id, full_name')
      .eq('id', user.id)
      .single()
    if (profileError) throw profileError
    if (profile.role !== 'owner' || profile.approval_status !== 'approved' || !profile.business_id) {
      return NextResponse.json({ error: 'Fitur ini hanya tersedia untuk Owner yang disetujui.' }, { status: 403 })
    }

    // Verifikasi akses trial/langganan aktif sebelum menjalankan diagnosis
    const [{ data: hasActiveAccess, error: accessError }, { data: subscription }] = await Promise.all([
      supabase.rpc('is_owner'),
      supabase
        .from('subscriptions')
        .select('status, current_period_end')
        .eq('owner_id', user.id)
        .maybeSingle(),
    ])
    if (accessError || !hasActiveAccess) {
      return NextResponse.json(
        { error: 'Masa akses aktif atau langganan Anda telah berakhir. Silakan perpanjang langganan terlebih dahulu.' },
        { status: 403 }
      )
    }

    const hasActivePaidSubscription = Boolean(
      subscription &&
      ['active', 'cancelled'].includes(subscription.status) &&
      new Date(subscription.current_period_end).getTime() > Date.now()
    )

    if (isUserRateLimited(user.id)) {
      return NextResponse.json(
        { error: 'Terlalu banyak permintaan diagnosis dalam waktu singkat. Silakan tunggu beberapa menit.' },
        { status: 429 }
      )
    }

    const contentLengthHeader = request.headers.get('content-length')
    if (contentLengthHeader) {
      const declaredLen = Number.parseInt(contentLengthHeader, 10)
      if (Number.isFinite(declaredLen) && declaredLen > 8192) {
        return NextResponse.json({ error: 'Ukuran permintaan melebihi batas (maks 8KB).' }, { status: 413 })
      }
    }
    const rawBody = await request.text()
    if (Buffer.byteLength(rawBody, 'utf8') > 8192) {
      return NextResponse.json({ error: 'Ukuran permintaan melebihi batas (maks 8KB).' }, { status: 413 })
    }

    let body: { period_start?: unknown; period_end?: unknown; saveToDb?: unknown }
    try {
      body = JSON.parse(rawBody)
    } catch {
      return NextResponse.json({ error: 'Format permintaan tidak valid.' }, { status: 400 })
    }

    const isValidDate = (value: unknown): value is string =>
      typeof value === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(value) &&
      !Number.isNaN(Date.parse(`${value}T00:00:00Z`)) &&
      new Date(`${value}T00:00:00Z`).toISOString().slice(0, 10) === value

    const todayWib = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date())
    if (
      !body ||
      typeof body !== 'object' ||
      !isValidDate(body.period_start) ||
      !isValidDate(body.period_end) ||
      body.period_start < '2020-01-01' ||
      body.period_end > todayWib ||
      body.period_start > body.period_end
    ) {
      return NextResponse.json({ error: 'Periode diagnosis tidak valid.' }, { status: 400 })
    }

    const spanDays = Math.floor((Date.parse(`${body.period_end}T00:00:00Z`) - Date.parse(`${body.period_start}T00:00:00Z`)) / (24 * 60 * 60 * 1000)) + 1
    if (spanDays > 366) {
      return NextResponse.json({ error: 'Rentang periode diagnosis maksimal 366 hari.' }, { status: 400 })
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
    // Trial owners receive deterministic heuristic engine only (no live Gemini API cost)
    const aiResult = await generateAiHealthInsights(input, diagnosis.metrics, undefined, {
      skipAi: !hasActivePaidSubscription,
    })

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
        notice: !hasActivePaidSubscription
          ? 'Menampilkan analisis rasio akuntansi deterministik. Aktifkan langganan berbayar untuk rekomendasi AI penuh.'
          : aiResult.source === 'heuristic_engine'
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
