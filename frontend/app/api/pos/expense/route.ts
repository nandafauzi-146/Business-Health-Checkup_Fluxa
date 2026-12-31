import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getSupabaseAdminClient } from '@backend/index'
import { getUserFacingError } from '@/lib/user-facing-error'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const INT4_MAX = 2_147_483_647

function getJakartaDateString(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date())
}

function parseStrictPositiveInt4(value: unknown): number | null {
  if (typeof value === 'number') {
    return Number.isInteger(value) && value >= 1 && value <= INT4_MAX ? value : null
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const num = Number(value.trim())
    return Number.isInteger(num) && num >= 1 && num <= INT4_MAX ? num : null
  }
  return null
}

function validateReceiptUrl(raw: unknown): { ok: true; url: string | null } | { ok: false } {
  if (raw === undefined || raw === null || raw === '') return { ok: true, url: null }
  if (typeof raw !== 'string') return { ok: false }
  const trimmed = raw.trim()
  if (!trimmed) return { ok: true, url: null }
  if (trimmed.length > 2048) return { ok: false }
  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'https:') return { ok: false }
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    if (supabaseUrl) {
      const allowedHost = new URL(supabaseUrl).host
      if (parsed.host !== allowedHost) return { ok: false }
    }
    return { ok: true, url: parsed.toString() }
  } catch {
    return { ok: false }
  }
}

export async function POST(req: Request) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json(
        { error: 'Sesi login telah berakhir. Silakan login kembali.' },
        { status: 401 }
      )
    }

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('role, approval_status, business_id')
      .eq('id', user.id)
      .single()

    if (
      profileError ||
      profile?.approval_status !== 'approved' ||
      !['kasir', 'admin', 'owner'].includes(profile.role)
    ) {
      return NextResponse.json(
        { error: 'Akses ditolak: Akun belum disetujui atau tidak aktif.' },
        { status: 403 }
      )
    }

    if (!profile.business_id) {
      return NextResponse.json(
        { error: 'Akun belum terhubung ke data bisnis aktif.' },
        { status: 422 }
      )
    }

    const { data: hasAccess, error: accessErr } = await supabase.rpc('is_staff')
    if (accessErr || !hasAccess) {
      return NextResponse.json(
        { error: 'Akses operasional usaha sedang dijeda atau langganan telah berakhir.' },
        { status: 403 }
      )
    }

    let body: Record<string, unknown>
    try {
      const parsed = await req.json()
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Format data pengeluaran tidak valid.' }, { status: 400 })
      }
      body = parsed as Record<string, unknown>
    } catch {
      return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 })
    }

    const { amount, description, categoryId, shiftId, cashImpact = true, receiptUrl } = body

    const amountNum = parseStrictPositiveInt4(amount)
    if (amountNum === null) {
      return NextResponse.json(
        { error: 'Nominal pengeluaran harus berupa angka bulat positif (maks Rp2.147.483.647).' },
        { status: 400 }
      )
    }

    if (typeof description !== 'string' || !description.trim() || description.trim().length > 500) {
      return NextResponse.json(
        { error: 'Keterangan pengeluaran wajib diisi (maks 500 karakter).' },
        { status: 400 }
      )
    }

    if (typeof cashImpact !== 'boolean') {
      return NextResponse.json({ error: 'Field cashImpact harus bernilai boolean.' }, { status: 400 })
    }

    let validCategoryId: string | null = null
    if (categoryId !== undefined && categoryId !== null && categoryId !== '') {
      if (typeof categoryId !== 'string' || !UUID_REGEX.test(categoryId.trim())) {
        return NextResponse.json({ error: 'ID kategori pengeluaran tidak valid.' }, { status: 400 })
      }
      validCategoryId = categoryId.trim()
    }

    let validShiftId: string | null = null
    if (shiftId !== undefined && shiftId !== null && shiftId !== '') {
      if (typeof shiftId !== 'string' || !UUID_REGEX.test(shiftId.trim())) {
        return NextResponse.json({ error: 'ID shift tidak valid.' }, { status: 400 })
      }
      validShiftId = shiftId.trim()
    }

    const receiptCheck = validateReceiptUrl(receiptUrl)
    if (!receiptCheck.ok) {
      return NextResponse.json({ error: 'URL bukti pengeluaran tidak valid.' }, { status: 400 })
    }

    const pureDescription = description.trim()
    const admin = getSupabaseAdminClient()

    // Validasi kepemilikan kategori & shift untuk mencegah injeksi lintas-tenant
    if (validCategoryId) {
      const { data: cat, error: catErr } = await admin
        .from('expense_categories')
        .select('id')
        .eq('id', validCategoryId)
        .eq('business_id', profile.business_id)
        .maybeSingle()
      if (catErr) throw catErr
      if (!cat) {
        return NextResponse.json({ error: 'Kategori pengeluaran tidak ditemukan pada bisnis Anda.' }, { status: 400 })
      }
    }

    if (validShiftId) {
      const { data: shift, error: shiftErr } = await admin
        .from('shifts')
        .select('id, cashier_id, status, business_id')
        .eq('id', validShiftId)
        .eq('business_id', profile.business_id)
        .maybeSingle()
      if (shiftErr) throw shiftErr
      if (!shift || shift.status !== 'open') {
        return NextResponse.json({ error: 'Shift tidak ditemukan atau sudah ditutup.' }, { status: 400 })
      }
      if (profile.role === 'kasir' && shift.cashier_id !== user.id) {
        return NextResponse.json({ error: 'Akses ditolak: Anda hanya dapat mencatat biaya pada shift milik Anda.' }, { status: 403 })
      }
    }

    // 1. Panggil RPC submit_cashier_expense melalui user client (agar auth.uid() & RLS aktif)
    const { data: rpcId, error: rpcErr } = await supabase.rpc('submit_cashier_expense', {
      p_amount: amountNum,
      p_description: pureDescription,
      p_category_id: validCategoryId,
      p_shift_id: validShiftId,
      p_cash_impact: cashImpact,
      p_receipt_url: receiptCheck.url,
    })
    if (!rpcErr && rpcId) {
      return NextResponse.json({ success: true, id: rpcId })
    }
    if (rpcErr && rpcErr.code !== 'PGRST202' && rpcErr.code !== '42883') {
      return NextResponse.json(
        { error: getUserFacingError(rpcErr, 'Pengeluaran belum dapat disimpan. Periksa kembali data dan coba lagi.') },
        { status: 400 }
      )
    }

    // 2. Fallback insert hanya bila RPC belum terdaftar di database
    let resolvedShiftId = validShiftId
    if (!resolvedShiftId) {
      const { data: openShift } = await admin
        .from('shifts')
        .select('id')
        .eq('business_id', profile.business_id)
        .eq('cashier_id', user.id)
        .eq('status', 'open')
        .order('opened_at', { ascending: false })
        .limit(1)
        .maybeSingle()
      if (openShift?.id) resolvedShiftId = openShift.id
    }

    const fullPayload: Record<string, unknown> = {
      business_id: profile.business_id,
      category_id: validCategoryId,
      amount: amountNum,
      description: pureDescription,
      expense_date: getJakartaDateString(),
      created_by: user.id,
      status: 'approved',
      cash_impact: cashImpact,
    }
    if (resolvedShiftId) fullPayload.shift_id = resolvedShiftId
    if (receiptCheck.url) fullPayload.receipt_url = receiptCheck.url

    const { data: inserted, error: insertErr } = await admin
      .from('expenses')
      .insert(fullPayload)
      .select('id')
      .single()

    if (insertErr) throw insertErr
    if (!inserted) return NextResponse.json({ error: 'Gagal menyimpan pengeluaran.' }, { status: 500 })

    return NextResponse.json({ success: true, id: inserted.id })
  } catch (error: unknown) {
    console.error('API /api/pos/expense error:', error)
    return NextResponse.json(
      { error: 'Terjadi kesalahan saat menyimpan pengeluaran. Silakan coba lagi.' },
      { status: 500 }
    )
  }
}
