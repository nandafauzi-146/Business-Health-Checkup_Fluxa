import { randomBytes } from 'node:crypto'
import { NextResponse } from 'next/server'
import {
  getSuperAdminServiceClient,
  parseJsonBody,
  requireSuperAdmin,
  writeSuperAdminAudit,
} from '@/lib/supabase/super-admin'
import { chunkArray, fetchAllRows } from '@/lib/supabase/batch-query'

const allowedStatuses = ['pending', 'approved', 'rejected', 'completed', 'cancelled'] as const
const terminalStatuses: WithdrawalStatus[] = ['completed', 'rejected', 'cancelled']
type WithdrawalStatus = (typeof allowedStatuses)[number]

const allowedCategories = [
  'withdraw',
  'operasional',
  'server_infra',
  'pajak',
  'penarikan_dividen',
  'peralatan_software',
  'marketing',
  'lainnya',
] as const

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const MAX_WITHDRAWAL_AMOUNT = 2_000_000_000

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value
}

function escapeIlike(value: string) {
  return value.replace(/[\\%_]/g, '\\$&')
}

export async function GET(request: Request) {
  try {
    const auth = await requireSuperAdmin()
    if (auth.response) return auth.response

    const params = new URL(request.url).searchParams
    const page = Math.max(1, Number.parseInt(params.get('page') ?? '1', 10) || 1)
    const pageSize = Math.min(50, Math.max(1, Number.parseInt(params.get('pageSize') ?? '20', 10) || 20))
    const status = params.get('status')
    const category = params.get('category')
    const search = (params.get('search') ?? '').trim().slice(0, 80).replace(/[^\p{L}\p{N} .\-_/@]/gu, '')
    const startRaw = params.get('start')
    const endRaw = params.get('end')

    if ((startRaw && !isValidIsoDate(startRaw)) || (endRaw && !isValidIsoDate(endRaw)) || (startRaw && endRaw && startRaw > endRaw)) {
      return NextResponse.json({ error: 'Rentang tanggal tidak valid.' }, { status: 400 })
    }
    if (status && !allowedStatuses.includes(status as WithdrawalStatus)) {
      return NextResponse.json({ error: 'Filter status tidak valid.' }, { status: 400 })
    }
    if (category && !allowedCategories.includes(category as (typeof allowedCategories)[number])) {
      return NextResponse.json({ error: 'Filter kategori tidak valid.' }, { status: 400 })
    }

    const admin = getSuperAdminServiceClient()

    let query = admin
      .from('platform_withdrawals')
      .select('id, amount, currency, status, reference_number, destination, category, transaction_date, notes, created_by, reviewed_by, reviewed_at, created_at, updated_at', { count: 'exact' })
      .order('transaction_date', { ascending: false })
      .order('created_at', { ascending: false })

    if (status) query = query.eq('status', status)
    if (category) query = query.eq('category', category)
    if (startRaw) query = query.gte('transaction_date', startRaw)
    if (endRaw) query = query.lte('transaction_date', endRaw)
    if (search) {
      const safeSearch = escapeIlike(search)
      query = query.or(`reference_number.ilike.%${safeSearch}%,destination.ilike.%${safeSearch}%,notes.ilike.%${safeSearch}%`)
    }

    const from = (page - 1) * pageSize
    const { data: withdrawals, count, error } = await query.range(from, from + pageSize - 1)
    if (error) throw error

    const userIds = [
      ...new Set(
        (withdrawals ?? [])
          .flatMap((w) => [w.created_by, w.reviewed_by])
          .filter((id): id is string => Boolean(id))
      ),
    ]

    const profileMap = new Map<string, string | null>()
    for (const batch of chunkArray(userIds, 100)) {
      const { data: profiles, error: profilesErr } = await admin
        .from('profiles')
        .select('id, full_name')
        .in('id', batch)
      if (profilesErr) throw profilesErr
      for (const p of profiles ?? []) {
        profileMap.set(p.id, p.full_name)
      }
    }

    const allWithdrawalsRes = await fetchAllRows<{ amount: number; status: string; category: string }>(
      (rangeFrom, rangeTo) =>
        admin
          .from('platform_withdrawals')
          .select('amount, status, category')
          .order('created_at', { ascending: false })
          .range(rangeFrom, rangeTo),
      { pageSize: 1000, maxRows: 50_000 },
    )
    if (allWithdrawalsRes.error) throw allWithdrawalsRes.error
    const allWithdrawals = allWithdrawalsRes.data

    const summary = {
      totalCompletedAmount: allWithdrawals
        .filter((w) => w.status === 'completed')
        .reduce((sum, w) => sum + w.amount, 0),
      completedCount: allWithdrawals.filter((w) => w.status === 'completed').length,
      pendingCount: allWithdrawals.filter((w) => w.status === 'pending').length,
      pendingAmount: allWithdrawals
        .filter((w) => w.status === 'pending')
        .reduce((sum, w) => sum + w.amount, 0),
      byCategory: allWithdrawals
        .filter((w) => w.status === 'completed')
        .reduce((acc, w) => {
          acc[w.category] = (acc[w.category] || 0) + w.amount
          return acc
        }, {} as Record<string, number>),
    }

    const enriched = (withdrawals ?? []).map((w) => ({
      ...w,
      created_by_name: profileMap.get(w.created_by) ?? 'Super Admin',
      reviewed_by_name: w.reviewed_by ? profileMap.get(w.reviewed_by) ?? 'Super Admin' : null,
    }))

    return NextResponse.json({
      withdrawals: enriched,
      summary,
      total: count ?? 0,
      page,
      pageSize,
    })
  } catch (error) {
    console.error('Unable to fetch platform withdrawals:', error)
    return NextResponse.json({ error: 'Catatan pengeluaran / withdraw belum dapat dimuat.' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireSuperAdmin()
    if (auth.response) return auth.response
    if (!auth.actorId) return NextResponse.json({ error: 'Sesi Super Admin tidak valid.' }, { status: 401 })

    const parsed = await parseJsonBody(request)
    if (!parsed.ok) return parsed.response
    const input = parsed.data

    const amount = Number(input.amount)
    const destination = typeof input.destination === 'string' ? input.destination.trim() : ''
    const category = typeof input.category === 'string' ? input.category.trim() : 'operasional'
    const rawDate = input.transaction_date
    let transactionDate: string
    if (rawDate === undefined || rawDate === null || rawDate === '') {
      transactionDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date())
    } else if (typeof rawDate === 'string' && isValidIsoDate(rawDate.trim())) {
      transactionDate = rawDate.trim()
    } else {
      return NextResponse.json({ error: 'Tanggal transaksi tidak valid.' }, { status: 400 })
    }

    const userRef = typeof input.reference_number === 'string' ? input.reference_number.trim() : ''
    if (userRef.length > 80) {
      return NextResponse.json({ error: 'Nomor referensi maksimal 80 karakter.' }, { status: 400 })
    }
    const notes = typeof input.notes === 'string' ? input.notes.trim() : ''
    const rawStatus = input.status === undefined ? 'completed' : input.status
    if (rawStatus !== 'pending' && rawStatus !== 'completed') {
      return NextResponse.json({ error: 'Status awal harus pending atau completed.' }, { status: 400 })
    }
    const status: WithdrawalStatus = rawStatus

    if (!allowedCategories.includes(category as (typeof allowedCategories)[number])) {
      return NextResponse.json({ error: 'Kategori pengeluaran tidak valid.' }, { status: 400 })
    }
    if (!Number.isInteger(amount) || amount <= 0 || amount > MAX_WITHDRAWAL_AMOUNT) {
      return NextResponse.json({ error: 'Nominal harus berupa angka bulat positif (maks Rp 2 Miliar).' }, { status: 400 })
    }
    if (destination.length < 3 || destination.length > 200) {
      return NextResponse.json({ error: 'Rekening bank / e-wallet tujuan harus antara 3 - 200 karakter.' }, { status: 400 })
    }
    if (notes.length > 500) {
      return NextResponse.json({ error: 'Catatan tidak boleh melebihi 500 karakter.' }, { status: 400 })
    }

    const dateStr = transactionDate.replace(/-/g, '')
    const randSuffix = randomBytes(3).toString('hex').toUpperCase()
    const referenceNumber = userRef || `EXP-${dateStr}-${randSuffix}`

    const admin = getSuperAdminServiceClient()

    const { data: record, error: insertError } = await admin
      .from('platform_withdrawals')
      .insert({
        amount,
        currency: 'IDR',
        status,
        category,
        transaction_date: transactionDate,
        reference_number: referenceNumber,
        destination,
        notes,
        created_by: auth.actorId,
        reviewed_by: status === 'completed' ? auth.actorId : null,
        reviewed_at: status === 'completed' ? new Date().toISOString() : null,
      })
      .select('id, amount, currency, status, category, transaction_date, reference_number, destination, notes, created_at')
      .single()

    if (insertError) {
      if (insertError.code === '23505') {
        return NextResponse.json({ error: 'Nomor referensi sudah digunakan.' }, { status: 409 })
      }
      throw insertError
    }

    await writeSuperAdminAudit(
      admin,
      auth.actorId,
      'EXTERNAL_EXPENSE_RECORDED',
      record.id,
      {},
      {
        reference_number: referenceNumber,
        category,
        amount: String(amount),
        destination,
        transaction_date: transactionDate,
        status,
      },
      'platform_withdrawals',
    )

    return NextResponse.json({ success: true, withdrawal: record }, { status: 201 })
  } catch (error) {
    console.error('Unable to create withdrawal/expense record:', error)
    return NextResponse.json({ error: 'Catatan pengeluaran / withdraw belum dapat disimpan.' }, { status: 500 })
  }
}

export async function PATCH(request: Request) {
  try {
    const auth = await requireSuperAdmin()
    if (auth.response) return auth.response
    if (!auth.actorId) return NextResponse.json({ error: 'Sesi Super Admin tidak valid.' }, { status: 401 })

    const parsed = await parseJsonBody(request)
    if (!parsed.ok) return parsed.response
    const input = parsed.data

    const id = typeof input.id === 'string' ? input.id.trim() : ''
    const status = input.status as WithdrawalStatus
    const notes = typeof input.notes === 'string' ? input.notes.trim() : undefined

    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'ID transaksi tidak valid.' }, { status: 400 })
    }
    if (!allowedStatuses.includes(status)) {
      return NextResponse.json({ error: 'Status baru tidak valid.' }, { status: 400 })
    }
    if (notes !== undefined && notes.length > 500) {
      return NextResponse.json({ error: 'Catatan tidak boleh melebihi 500 karakter.' }, { status: 400 })
    }

    const admin = getSuperAdminServiceClient()

    const { data: current, error: fetchError } = await admin
      .from('platform_withdrawals')
      .select('id, status, reference_number, notes')
      .eq('id', id)
      .maybeSingle()

    if (fetchError) throw fetchError
    if (!current) {
      return NextResponse.json({ error: 'Catatan tidak ditemukan.' }, { status: 404 })
    }

    if (terminalStatuses.includes(current.status as WithdrawalStatus) && status !== current.status) {
      return NextResponse.json(
        { error: `Catatan dengan status ${current.status} sudah final dan tidak dapat diubah.` },
        { status: 409 },
      )
    }

    const updatePayload: Record<string, unknown> = {
      status,
      reviewed_by: auth.actorId,
      reviewed_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }
    if (notes !== undefined) updatePayload.notes = notes

    const { data: updated, error: updateError } = await admin
      .from('platform_withdrawals')
      .update(updatePayload)
      .eq('id', id)
      .eq('status', current.status)
      .select('id')
      .maybeSingle()

    if (updateError) throw updateError
    if (!updated) {
      return NextResponse.json({ error: 'Status catatan telah berubah oleh proses lain.' }, { status: 409 })
    }

    await writeSuperAdminAudit(
      admin,
      auth.actorId,
      'EXPENSE_STATUS_UPDATED',
      id,
      { status: current.status, notes: current.notes ?? null },
      { status, reference_number: current.reference_number, ...(notes !== undefined ? { notes } : {}) },
      'platform_withdrawals',
    )

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Unable to update expense/withdrawal record:', error)
    return NextResponse.json({ error: 'Status catatan belum dapat diperbarui.' }, { status: 500 })
  }
}
