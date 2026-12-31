import { NextResponse } from 'next/server'
import { getSuperAdminServiceClient, requireSuperAdmin } from '@/lib/supabase/super-admin'
import { chunkArray, fetchAllRows } from '@/lib/supabase/batch-query'

function dateFilter(value: string | null, end = false) {
  if (!value) return null
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return undefined
  const check = new Date(`${value}T00:00:00.000Z`)
  if (Number.isNaN(check.getTime()) || check.toISOString().slice(0, 10) !== value) return undefined
  const date = new Date(`${value}T00:00:00+07:00`)
  if (end) date.setTime(date.getTime() + 24 * 60 * 60 * 1000)
  return date.toISOString()
}

function escapeIlike(value: string) {
  return value.replace(/[\\%_]/g, '\\$&')
}

function csvCell(value: unknown) {
  let text = typeof value === 'string' ? value : JSON.stringify(value ?? '')
  if (/^[\s]*[=+\-@\t\r]/.test(text)) {
    text = `'${text}`
  }
  return `"${text.replaceAll('"', '""')}"`
}

interface AuditLogRow {
  id: string
  user_id: string | null
  action: string
  table_name: string
  record_id: string | null
  old_data: unknown
  new_data: unknown
  ip_address: string | null
  created_at: string
}

export async function GET(request: Request) {
  try {
    const auth = await requireSuperAdmin()
    if (auth.response) return auth.response

    const params = new URL(request.url).searchParams
    const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(params.get('pageSize') ?? '25', 10) || 25))
    const category = (params.get('category') ?? 'activity').trim().toLowerCase()
    if (category !== 'activity' && category !== 'finance') {
      return NextResponse.json({ error: 'Kategori audit log tidak valid.' }, { status: 400 })
    }

    const action = (params.get('action') ?? '').trim().toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 100)
    const actorSearch = (params.get('actor') ?? '').trim().replace(/[^\p{L}\p{N} .'-]/gu, '').slice(0, 80)
    const startDate = dateFilter(params.get('start'))
    const endDate = dateFilter(params.get('end'), true)

    if (startDate === undefined || endDate === undefined || (startDate && endDate && startDate >= endDate)) {
      return NextResponse.json({ error: 'Rentang tanggal tidak valid.' }, { status: 400 })
    }

    const adminClient = getSuperAdminServiceClient()

    const eligibleActorsRes = await fetchAllRows<{ id: string; full_name: string | null; role: string }>(
      (from, to) => {
        let q = adminClient.from('profiles').select('id, full_name, role').order('id', { ascending: true })
        if (category === 'activity') {
          q = q.in('role', ['super_admin', 'owner'])
        }
        if (actorSearch) {
          q = q.ilike('full_name', `%${escapeIlike(actorSearch)}%`)
        }
        return q.range(from, to)
      },
      { pageSize: 1000, maxRows: 20_000 },
    )
    if (eligibleActorsRes.error) throw eligibleActorsRes.error
    const eligibleActors = eligibleActorsRes.data

    const eligibleActorIds = eligibleActors.map((a) => a.id)

    if ((category === 'activity' || Boolean(actorSearch)) && eligibleActorIds.length === 0) {
      if (params.get('format') === 'csv') {
        return new Response('\uFEFFWaktu,Aktor,Role,Tindakan,Objek,ID Objek,IP,Sebelum,Sesudah\r\n', {
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="audit-log.csv"',
            'Cache-Control': 'no-store',
          },
        })
      }
      return NextResponse.json({ entries: [], total: 0, page, pageSize, category })
    }

    const loadActorMap = async (ids: string[]) => {
      const map = new Map<string, { id: string; full_name: string | null; role: string }>()
      for (const batch of chunkArray(ids, 100)) {
        const { data: actors, error: actorsError } = await adminClient
          .from('profiles')
          .select('id, full_name, role')
          .in('id', batch)
        if (actorsError) throw actorsError
        for (const actor of actors ?? []) {
          map.set(actor.id, actor)
        }
      }
      return map
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const applyFilters = (queryBuilder: any) => {
      let q = queryBuilder
      if (category === 'activity') {
        q = q.in('user_id', eligibleActorIds.slice(0, 500))
        q = q.not('table_name', 'in', '("sales","shifts")')
      } else if (category === 'finance') {
        q = q.or('table_name.in.("subscription_payments","platform_withdrawals","subscriptions","platform_ledger_entries"),action.ilike.%PAYMENT%,action.ilike.%WITHDRAW%,action.ilike.%SUBSCRIPTION%,action.ilike.%MIDTRANS%')
        if (actorSearch && eligibleActorIds.length > 0) {
          q = q.in('user_id', eligibleActorIds.slice(0, 500))
        }
      }

      if (action) q = q.ilike('action', `%${escapeIlike(action)}%`)
      if (startDate) q = q.gte('created_at', startDate)
      if (endDate) q = q.lt('created_at', endDate)
      return q
    }

    if (params.get('format') === 'csv') {
      const countQuery = applyFilters(adminClient.from('audit_logs').select('id', { count: 'exact', head: true }))
      const { count, error: countError } = await countQuery
      if (countError) throw countError
      if ((count ?? 0) > 10_000) {
        return NextResponse.json({ error: 'Ekspor melebihi 10.000 catatan. Persempit filter.' }, { status: 413 })
      }

      const entriesRes = await fetchAllRows<AuditLogRow>(
        (from, to) =>
          applyFilters(
            adminClient.from('audit_logs')
              .select('id, user_id, action, table_name, record_id, old_data, new_data, ip_address, created_at')
              .order('created_at', { ascending: false })
              .range(from, to),
          ),
        { pageSize: 1000, maxRows: 10_000 },
      )
      if (entriesRes.error) throw entriesRes.error
      const entries = entriesRes.data

      const ids = [...new Set(entries.map((item) => item.user_id).filter((id): id is string => Boolean(id)))]
      const actorById = await loadActorMap(ids)
      const rows = [
        ['Waktu', 'Aktor', 'Role', 'Tindakan', 'Objek', 'ID Objek', 'IP', 'Sebelum', 'Sesudah'],
        ...entries.map((entry) => {
          const actor = entry.user_id ? actorById.get(entry.user_id) : null
          return [
            entry.created_at,
            actor?.full_name ?? 'Sistem/Provider',
            actor?.role ?? 'system',
            entry.action,
            entry.table_name,
            entry.record_id ?? '',
            entry.ip_address ?? '',
            JSON.stringify(entry.old_data ?? {}),
            JSON.stringify(entry.new_data ?? {}),
          ]
        }),
      ]

      return new Response(`\uFEFF${rows.map((row) => row.map(csvCell).join(',')).join('\r\n')}`, {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="audit-${category}-log.csv"`,
          'Cache-Control': 'no-store',
        },
      })
    }

    const query = applyFilters(
      adminClient.from('audit_logs')
        .select('id, user_id, action, table_name, record_id, old_data, new_data, ip_address, created_at', { count: 'exact' })
        .order('created_at', { ascending: false })
    )

    const from = (page - 1) * pageSize
    const { data, count, error } = await query.range(from, from + pageSize - 1)
    if (error) throw error

    const entries = (data ?? []) as AuditLogRow[]
    const entryActorIds = [...new Set(entries.map((entry) => entry.user_id).filter((id): id is string => Boolean(id)))]
    const actorById = await loadActorMap(entryActorIds)

    return NextResponse.json({
      entries: entries.map((entry) => ({
        ...entry,
        actorName: entry.user_id ? actorById.get(entry.user_id)?.full_name ?? 'Pengguna' : 'Sistem / Midtrans',
        actorRole: entry.user_id ? actorById.get(entry.user_id)?.role ?? null : 'system',
      })),
      total: count ?? 0,
      page,
      pageSize,
      category,
    })
  } catch (error) {
    console.error('Unable to load Super Admin audit log.', error)
    return NextResponse.json({ error: 'Audit log belum dapat dimuat.' }, { status: 500 })
  }
}
