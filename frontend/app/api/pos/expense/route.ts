import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getSupabaseAdminClient } from '@backend/index'
import { getUserFacingError } from '@/lib/user-facing-error'

function cleanUUID(val: unknown): string | null {
  if (!val || typeof val !== 'string') return null
  const trimmed = val.trim()
  if (!trimmed) return null
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
  return uuidRegex.test(trimmed) ? trimmed : null
}

function getJakartaDateString(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date())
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

    const amountNum = typeof amount === 'number'
      ? Math.round(amount)
      : parseInt(String(amount ?? '').replace(/\D/g, ''), 10) || 0
    if (!Number.isFinite(amountNum) || amountNum <= 0) {
      return NextResponse.json(
        { error: 'Nominal pengeluaran harus lebih besar dari Rp0.' },
        { status: 400 }
      )
    }

    if (typeof description !== 'string' || !description.trim()) {
      return NextResponse.json(
        { error: 'Keterangan atau alasan pengeluaran wajib diisi.' },
        { status: 400 }
      )
    }

    const pureDescription = description.trim().slice(0, 500)
    const validCategoryId = cleanUUID(categoryId)
    const validShiftId = cleanUUID(shiftId)
    const safeReceiptUrl = typeof receiptUrl === 'string' && /^https:\/\//i.test(receiptUrl.trim())
      ? receiptUrl.trim()
      : null

    const admin = getSupabaseAdminClient()

    // Validasi kepemilikan kategori & shift untuk mencegah injeksi lintas-tenant
    if (validCategoryId) {
      const { data: cat } = await admin
        .from('expense_categories')
        .select('id')
        .eq('id', validCategoryId)
        .eq('business_id', profile.business_id)
        .maybeSingle()
      if (!cat) {
        return NextResponse.json({ error: 'Kategori pengeluaran tidak ditemukan pada bisnis Anda.' }, { status: 400 })
      }
    }

    if (validShiftId) {
      const { data: shift } = await admin
        .from('shifts')
        .select('id, cashier_id, status, business_id')
        .eq('id', validShiftId)
        .eq('business_id', profile.business_id)
        .maybeSingle()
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
      p_cash_impact: Boolean(cashImpact),
      p_receipt_url: safeReceiptUrl,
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

    // 2. Fallback insert dengan business_id dan tanggal WIB yang terverifikasi
    const fullPayload: Record<string, unknown> = {
      business_id: profile.business_id,
      category_id: validCategoryId,
      amount: amountNum,
      description: pureDescription,
      expense_date: getJakartaDateString(),
      created_by: user.id,
      status: 'approved',
      cash_impact: Boolean(cashImpact),
    }

    if (validShiftId) fullPayload.shift_id = validShiftId
    if (safeReceiptUrl) fullPayload.receipt_url = safeReceiptUrl

    const { data: inserted, error: insertErr } = await admin
      .from('expenses')
      .insert(fullPayload)
      .select('id')
      .single()

    if (!insertErr && inserted) {
      return NextResponse.json({ success: true, id: inserted.id })
    }

    if (insertErr) throw insertErr
    return NextResponse.json({ error: 'Gagal menyimpan pengeluaran.' }, { status: 500 })
  } catch (error: unknown) {
    console.error('API /api/pos/expense error:', error)
    return NextResponse.json(
      { error: 'Terjadi kesalahan saat menyimpan pengeluaran. Silakan coba lagi.' },
      { status: 500 }
    )
  }
}
