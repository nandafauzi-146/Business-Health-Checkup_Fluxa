import { NextResponse } from 'next/server'
import { getSuperAdminServiceClient, requireSuperAdmin } from '@/lib/supabase/super-admin'
import { chunkArray, fetchAllRows } from '@/lib/supabase/batch-query'

const statuses = ['pending', 'success', 'failed', 'expired', 'cancelled', 'refunded'] as const

function parseDate(value: string | null, exclusive = false) {
  if (!value) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const check = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== value) return undefined
  const parsed = new Date(`${value}T00:00:00+07:00`)
  if (exclusive) parsed.setTime(parsed.getTime() + 24 * 60 * 60 * 1000)
  return parsed.toISOString()
}

function toWibDateKey(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(iso))
}

function csvCell(value: string | number | null) {
  let text = String(value ?? '')
  if (typeof value === 'string' && /^[\s]*[=+\-@\t\r]/.test(text)) {
    text = `'${text}`
  }
  return `"${text.replaceAll('"', '""')}"`
}

interface PaymentRow {
  id: string
  order_id: string
  owner_id: string
  plan_name: string
  duration_days: number | null
  amount: number
  status: string
  gateway_transaction_id: string | null
  subscription_id: string | null
  created_at: string
  paid_at: string | null
}

interface ExpenseRow {
  amount: number
  status: string
  category: string
  transaction_date: string
  destination: string
  reference_number: string
  notes: string | null
}

export async function GET(request: Request) {
  try {
    const auth = await requireSuperAdmin()
    if (auth.response) return auth.response
    if (!auth.actorId) return NextResponse.json({ error: 'Sesi Super Admin tidak valid.' }, { status: 401 })

    const params = new URL(request.url).searchParams
    const startRaw = params.get('start')
    const endRaw = params.get('end')
    const start = parseDate(startRaw)
    const end = parseDate(endRaw, true)
    const status = params.get('status')
    const planFilter = (params.get('plan') ?? '').trim().slice(0, 80)
    const search = (params.get('search') ?? '').trim().slice(0, 100)
    const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(params.get('pageSize') ?? '20', 10) || 20))

    if (start === undefined || end === undefined || (start && end && start >= end)) {
      return NextResponse.json({ error: 'Rentang tanggal tidak valid.' }, { status: 400 })
    }
    if (status && !statuses.includes(status as (typeof statuses)[number])) {
      return NextResponse.json({ error: 'Filter status tidak valid.' }, { status: 400 })
    }

    const admin = getSuperAdminServiceClient()

    // 1. Fetch all subscription payments with pagination (fail closed on error)
    const allPaymentsRes = await fetchAllRows<PaymentRow>(
      (from, to) => {
        let q = admin
          .from('subscription_payments')
          .select('id, order_id, owner_id, plan_name, duration_days, amount, status, gateway_transaction_id, subscription_id, created_at, paid_at')
          .order('created_at', { ascending: false })
        if (start) q = q.gte('created_at', start)
        if (end) q = q.lt('created_at', end)
        if (status) q = q.eq('status', status)
        if (planFilter) q = q.eq('plan_name', planFilter)
        return q.range(from, to)
      },
      { pageSize: 1000, maxRows: 50_000 },
    )
    if (allPaymentsRes.error) throw allPaymentsRes.error
    const allPayments = allPaymentsRes.data

    // 2. Fetch Owner profiles in safe chunks
    const ownerIds = [...new Set(allPayments.map((p) => p.owner_id).filter(Boolean))]
    const profileMap = new Map<string, { id: string; full_name: string | null; email: string | null; phone: string | null }>()
    for (const batch of chunkArray(ownerIds, 100)) {
      const { data: profilesData, error: profilesErr } = await admin
        .from('profiles')
        .select('id, full_name, email, phone')
        .in('id', batch)
      if (profilesErr) throw profilesErr
      for (const p of profilesData ?? []) {
        profileMap.set(p.id, p)
      }
    }

    // 2b. Fetch Subscriptions in safe chunks
    const subscriptionIds = [...new Set(allPayments.map((p) => p.subscription_id).filter((id): id is string => Boolean(id)))]
    const subMap = new Map<string, { id: string; owner_id: string; current_period_start: string | null; current_period_end: string | null; status: string }>()
    for (const batch of chunkArray(subscriptionIds, 100)) {
      const { data: subsData, error: subsErr } = await admin
        .from('subscriptions')
        .select('id, owner_id, current_period_start, current_period_end, status')
        .in('id', batch)
      if (subsErr) throw subsErr
      for (const s of subsData ?? []) {
        subMap.set(s.id, s)
      }
    }

    // 3. Fetch Recorded External Expenses and Withdrawals with pagination (fail closed on error)
    const expensesRes = await fetchAllRows<ExpenseRow>(
      (from, to) => {
        let q = admin
          .from('platform_withdrawals')
          .select('amount, status, category, transaction_date, destination, reference_number, notes')
          .eq('status', 'completed')
          .order('transaction_date', { ascending: false })
        if (startRaw) q = q.gte('transaction_date', startRaw)
        if (endRaw) q = q.lte('transaction_date', endRaw)
        return q.range(from, to)
      },
      { pageSize: 1000, maxRows: 50_000 },
    )
    if (expensesRes.error) throw expensesRes.error
    const expenses = expensesRes.data

    const totalExpenses = expenses.reduce((sum, item) => sum + item.amount, 0)
    const expensesCount = expenses.length

    // 4. Calculate Financial Metrics
    const totalPaymentsCount = allPayments.length
    const successfulPayments = allPayments.filter((p) => p.status === 'success')
    const grossRevenue = successfulPayments.reduce((sum, p) => sum + p.amount, 0)
    const successCount = successfulPayments.length

    const pendingPayments = allPayments.filter((p) => p.status === 'pending')
    const pendingAmount = pendingPayments.reduce((sum, p) => sum + p.amount, 0)
    const pendingCount = pendingPayments.length

    const failedPayments = allPayments.filter((p) => ['failed', 'expired', 'cancelled'].includes(p.status))
    const failedAmount = failedPayments.reduce((sum, p) => sum + p.amount, 0)
    const failedCount = failedPayments.length

    const refundedPayments = allPayments.filter((p) => p.status === 'refunded')
    const refundedAmount = refundedPayments.reduce((sum, p) => sum + p.amount, 0)
    const refundedCount = refundedPayments.length

    const successRate = totalPaymentsCount > 0
      ? Number(((successCount / totalPaymentsCount) * 100).toFixed(1))
      : 0

    const netBalance = grossRevenue - totalExpenses

    const planAgg: Record<string, { plan: string; grossRevenue: number; payments: number }> = {}
    for (const p of allPayments) {
      if (!planAgg[p.plan_name]) {
        planAgg[p.plan_name] = { plan: p.plan_name, grossRevenue: 0, payments: 0 }
      }
      planAgg[p.plan_name].payments += 1
      if (p.status === 'success') {
        planAgg[p.plan_name].grossRevenue += p.amount
      }
    }
    const byPlan = Object.values(planAgg).sort((a, b) => b.grossRevenue - a.grossRevenue)

    // 5. Daily Platform Transactions Breakdown (Asia/Jakarta)
    const dailyMap: Record<string, { date: string; formattedDate: string; totalTransactions: number; successfulTransactions: number; revenue: number; failedCount: number }> = {}
    const timelinePayments = [...allPayments].sort((a, b) => a.created_at.localeCompare(b.created_at))
    for (const p of timelinePayments) {
      const effectiveTimestamp = p.status === 'success' ? (p.paid_at || p.created_at) : p.created_at
      const dayKey = toWibDateKey(effectiveTimestamp)
      if (!dailyMap[dayKey]) {
        const d = new Date(`${dayKey}T00:00:00+07:00`)
        const formatted = d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short', timeZone: 'Asia/Jakarta' })
        dailyMap[dayKey] = {
          date: dayKey,
          formattedDate: formatted,
          totalTransactions: 0,
          successfulTransactions: 0,
          revenue: 0,
          failedCount: 0,
        }
      }
      dailyMap[dayKey].totalTransactions += 1
      if (p.status === 'success') {
        dailyMap[dayKey].successfulTransactions += 1
        dailyMap[dayKey].revenue += p.amount
      } else if (['failed', 'expired', 'cancelled'].includes(p.status)) {
        dailyMap[dayKey].failedCount += 1
      }
    }
    const dailyAnalytics = Object.values(dailyMap).sort((a, b) => a.date.localeCompare(b.date))

    // 6. Monthly Revenue Trend (last 12 months in Asia/Jakarta)
    const nowWib = toWibDateKey(new Date().toISOString())
    const [curYear, curMonth] = nowWib.split('-').map(Number)
    const monthlyMap: Record<string, { month: string; formattedMonth: string; revenue: number; count: number }> = {}
    for (let i = 11; i >= 0; i--) {
      const d = new Date(Date.UTC(curYear, (curMonth - 1) - i, 1))
      const key = d.toISOString().slice(0, 7)
      const formatted = d.toLocaleDateString('id-ID', { month: 'short', year: '2-digit', timeZone: 'UTC' })
      monthlyMap[key] = { month: key, formattedMonth: formatted, revenue: 0, count: 0 }
    }
    for (const p of allPayments) {
      if (p.status === 'success') {
        const monthKey = toWibDateKey(p.paid_at || p.created_at).slice(0, 7)
        if (monthlyMap[monthKey]) {
          monthlyMap[monthKey].revenue += p.amount
          monthlyMap[monthKey].count += 1
        }
      }
    }
    const monthlyAnalytics = Object.values(monthlyMap)

    // 7. Filtered Enriched Transactions List
    let enriched = allPayments.map((p) => {
      const profile = profileMap.get(p.owner_id)
      const sub = p.subscription_id ? subMap.get(p.subscription_id) : null
      return {
        ...p,
        customerName: profile?.full_name ?? 'Owner FLUXA',
        customerEmail: profile?.email ?? '',
        customerPhone: profile?.phone ?? '',
        subscriptionPeriodStart: sub?.current_period_start ?? null,
        subscriptionPeriodEnd: sub?.current_period_end ?? null,
        subscriptionStatus: sub?.status ?? null,
      }
    })

    if (search) {
      const s = search.toLowerCase()
      enriched = enriched.filter((p) =>
        p.order_id.toLowerCase().includes(s)
        || (p.gateway_transaction_id && p.gateway_transaction_id.toLowerCase().includes(s))
        || p.customerName.toLowerCase().includes(s)
        || p.customerEmail.toLowerCase().includes(s)
        || p.plan_name.toLowerCase().includes(s)
      )
    }

    if (params.get('format') === 'csv') {
      const rows = [
        ['Order ID', 'ID Gateway', 'Nama Customer / Bisnis', 'Email', 'Paket', 'Durasi (Hari)', 'Nominal (IDR)', 'Status', 'Tanggal Transaksi', 'Tanggal Pembayaran', 'Aktif Hingga'],
        ...enriched.map((row) => [
          row.order_id,
          row.gateway_transaction_id || '-',
          row.customerName,
          row.customerEmail,
          row.plan_name,
          row.duration_days ?? 30,
          row.amount,
          row.status,
          row.created_at,
          row.paid_at || '-',
          row.subscriptionPeriodEnd || '-',
        ]),
      ]
      const csv = rows.map((row) => row.map(csvCell).join(',')).join('\r\n')
      return new Response(`\uFEFF${csv}`, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': 'attachment; filename="laporan-keuangan-subscription.csv"',
          'Cache-Control': 'no-store',
        },
      })
    }

    const totalCount = enriched.length
    const offset = (page - 1) * pageSize
    const paginatedTransactions = enriched.slice(offset, offset + pageSize)
    const availablePlans = [...new Set(allPayments.map((p) => p.plan_name))].sort()

    return NextResponse.json({
      summary: {
        totalPayments: totalPaymentsCount,
        grossRevenue,
        successCount,
        pendingAmount,
        pendingCount,
        failedAmount,
        failedCount,
        refundedAmount,
        refundedCount,
        successRate,
        totalExpenses,
        expensesCount,
        netBalance,
        byPlan,
      },
      dailyAnalytics,
      monthlyAnalytics,
      transactions: paginatedTransactions,
      availablePlans,
      total: totalCount,
      page,
      pageSize,
    })
  } catch (error) {
    console.error('Unable to load platform subscription finance report.', error)
    return NextResponse.json({ error: 'Laporan keuangan platform belum dapat dimuat.' }, { status: 500 })
  }
}
