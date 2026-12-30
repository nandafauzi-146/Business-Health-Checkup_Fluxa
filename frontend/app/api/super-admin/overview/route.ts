import { NextResponse } from 'next/server'
import { getSuperAdminServiceClient, requireSuperAdmin } from '@/lib/supabase/super-admin'
import { chunkArray, fetchAllRows } from '@/lib/supabase/batch-query'

function toWibDateKey(iso: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date(iso))
}

export async function GET() {
  try {
    const auth = await requireSuperAdmin()
    if (auth.response) return auth.response

    const adminClient = getSuperAdminServiceClient()
    const now = new Date()
    const today = now.toISOString()
    const soon = new Date(now.getTime() + 3 * 24 * 60 * 60 * 1000).toISOString()

    const nowWib = toWibDateKey(today)
    const [curYear, curMonth] = nowWib.split('-').map(Number)
    const monthQueries = Array.from({ length: 6 }, (_, index) => {
      const startDate = new Date(Date.UTC(curYear, (curMonth - 1) - (5 - index), 1))
      const nextDate = new Date(Date.UTC(curYear, (curMonth - 1) - (4 - index), 1))
      const startYm = startDate.toISOString().slice(0, 7)
      const endYm = nextDate.toISOString().slice(0, 7)
      return {
        start: `${startYm}-01T00:00:00+07:00`,
        end: `${endYm}-01T00:00:00+07:00`,
        month: startYm,
      }
    })

    const [
      totalResult,
      pendingResult,
      approvedResult,
      rejectedResult,
      trialOwnersResult,
      totalBusinessesResult,
      activeSubsResult,
      expiredSubsResult,
      paymentsRes,
      withdrawalsRes,
      trendResults,
      activityResult,
    ] = await Promise.all([
      adminClient.from('profiles').select('id', { count: 'exact', head: true }),
      adminClient.from('profiles').select('id', { count: 'exact', head: true }).eq('approval_status', 'pending'),
      adminClient.from('profiles').select('id', { count: 'exact', head: true }).eq('approval_status', 'approved'),
      adminClient.from('profiles').select('id', { count: 'exact', head: true }).eq('approval_status', 'rejected'),
      adminClient.from('profiles').select('id, trial_started_at, trial_ends_at')
        .eq('role', 'owner').eq('approval_status', 'approved').not('trial_ends_at', 'is', null),
      adminClient.from('profiles').select('id', { count: 'exact', head: true }).eq('role', 'owner'),
      adminClient.from('subscriptions').select('id', { count: 'exact', head: true }).eq('status', 'active').gt('current_period_end', today),
      adminClient.from('subscriptions').select('id', { count: 'exact', head: true }).or(`status.eq.expired,and(status.eq.active,current_period_end.lte.${today})`),
      fetchAllRows<{ owner_id: string; amount: number; status: string; paid_at: string | null; created_at: string }>(
        (from, to) =>
          adminClient
            .from('subscription_payments')
            .select('owner_id, amount, status, paid_at, created_at')
            .order('created_at', { ascending: false })
            .range(from, to),
        { pageSize: 1000, maxRows: 50_000 },
      ),
      fetchAllRows<{ amount: number; status: string }>(
        (from, to) =>
          adminClient
            .from('platform_withdrawals')
            .select('amount, status')
            .order('created_at', { ascending: false })
            .range(from, to),
        { pageSize: 1000, maxRows: 50_000 },
      ),
      Promise.all(monthQueries.map(async (month) => {
        const { count, error } = await adminClient.from('profiles')
          .select('id', { count: 'exact', head: true })
          .gte('created_at', new Date(month.start).toISOString())
          .lt('created_at', new Date(month.end).toISOString())
        if (error) throw error
        return { month: month.month, total: count ?? 0 }
      })),
      adminClient.from('audit_logs')
        .select('id, user_id, action, table_name, created_at')
        .not('table_name', 'in', '("sales","shifts")')
        .order('created_at', { ascending: false })
        .limit(50),
    ])

    if (trialOwnersResult.error) throw trialOwnersResult.error
    if (paymentsRes.error) throw paymentsRes.error
    if (withdrawalsRes.error) throw withdrawalsRes.error
    if (activityResult.error) throw activityResult.error

    const paymentsRows = paymentsRes.data
    const withdrawalsRows = withdrawalsRes.data

    // Exclude owners with any paid subscription payment from trial metrics
    const paidOwnerIds = new Set(
      paymentsRows.filter((p) => p.status === 'success').map((p) => p.owner_id),
    )
    const nowMs = now.getTime()
    const soonMs = new Date(soon).getTime()
    let activeTrials = 0
    let expiringTrials = 0
    let expiredTrials = 0
    for (const owner of trialOwnersResult.data ?? []) {
      if (paidOwnerIds.has(owner.id)) continue
      const startMs = owner.trial_started_at ? new Date(owner.trial_started_at).getTime() : 0
      const endMs = owner.trial_ends_at ? new Date(owner.trial_ends_at).getTime() : 0
      if (startMs <= nowMs && endMs > nowMs) activeTrials++
      if (endMs > nowMs && endMs <= soonMs) expiringTrials++
      if (endMs <= nowMs) expiredTrials++
    }

    const financeSummary = {
      grossRevenue: paymentsRows.filter((p) => p.status === 'success').reduce((sum, p) => sum + p.amount, 0),
      successCount: paymentsRows.filter((p) => p.status === 'success').length,
      pendingCount: paymentsRows.filter((p) => p.status === 'pending').length,
      pendingAmount: paymentsRows.filter((p) => p.status === 'pending').reduce((sum, p) => sum + p.amount, 0),
      failedCount: paymentsRows.filter((p) => ['failed', 'expired', 'cancelled'].includes(p.status)).length,
      totalWithdrawn: withdrawalsRows.filter((w) => w.status === 'completed').reduce((sum, w) => sum + w.amount, 0),
      pendingWithdrawalsCount: withdrawalsRows.filter((w) => w.status === 'pending').length,
    }

    const revenueByMonth = new Map(monthQueries.map((m) => [m.month, 0]))
    for (const p of paymentsRows) {
      if (p.status !== 'success') continue
      const monthKey = toWibDateKey(p.paid_at || p.created_at).slice(0, 7)
      if (revenueByMonth.has(monthKey)) {
        revenueByMonth.set(monthKey, (revenueByMonth.get(monthKey) ?? 0) + p.amount)
      }
    }
    const paymentTrendResults = monthQueries.map((m) => ({
      month: m.month,
      revenue: revenueByMonth.get(m.month) ?? 0,
    }))

    const activity = activityResult.data ?? []
    const actorIds = [...new Set(activity.map((item) => item.user_id).filter((id): id is string => Boolean(id)))]
    const actorById = new Map<string, { id: string; full_name: string | null; role: string }>()
    for (const batch of chunkArray(actorIds, 100)) {
      const { data: actors, error: actorsError } = await adminClient
        .from('profiles')
        .select('id, full_name, role')
        .in('id', batch)
      if (actorsError) throw actorsError
      for (const actor of actors ?? []) {
        actorById.set(actor.id, actor)
      }
    }

    const recentAdminActivity = activity.filter((item) => {
      if (!item.user_id) return true
      const actor = actorById.get(item.user_id)
      return Boolean(actor && (actor.role === 'super_admin' || actor.role === 'owner'))
    }).slice(0, 8)

    return NextResponse.json({
      stats: {
        totalUsers: totalResult.count ?? 0,
        totalBusinesses: totalBusinessesResult.count ?? 0,
        pending: pendingResult.count ?? 0,
        approved: approvedResult.count ?? 0,
        rejected: rejectedResult.count ?? 0,
        activeTrials,
        expiringTrials,
        expiredTrials,
        activeSubscriptions: activeSubsResult.count ?? 0,
        expiredSubscriptions: expiredSubsResult.count ?? 0,
      },
      finance: financeSummary,
      growth: trendResults,
      revenueTrend: paymentTrendResults,
      activity: recentAdminActivity.map((item) => ({
        ...item,
        actorName: item.user_id ? actorById.get(item.user_id)?.full_name ?? 'Pengguna' : 'Sistem / Midtrans',
        actorRole: item.user_id ? actorById.get(item.user_id)?.role ?? null : 'system',
      })),
      businessManagementAvailable: true,
    })
  } catch (error) {
    console.error('Unable to load Super Admin overview.', error)
    return NextResponse.json({ error: 'Ringkasan Super Admin belum dapat dimuat.' }, { status: 500 })
  }
}
