/**
 * /api/admin/debt-receivables
 * API route untuk operasi Hutang & Piutang Usaha (supplier_payables).
 * Membuat catatan menggunakan sesi pengguna agar RLS membatasi data ke bisnis pengguna.
 */
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getSupabaseAdminClient } from '@backend/index'

function getServiceClient() {
  return getSupabaseAdminClient()
}
/**
 * Memvalidasi sesi dan mengembalikan user + profile + business_id.
 * Hanya admin atau owner yang disetujui yang dapat melanjutkan.
 */
async function requireAdminOrOwner() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) return { status: 401 as const, error: 'Silakan login terlebih dahulu.' }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('role, approval_status, business_id')
    .eq('id', user.id)
    .single()

  if (profileError || !profile || profile.approval_status !== 'approved' || !['admin', 'owner'].includes(profile.role)) {
    return { status: 403 as const, error: 'Akses ditolak. Hanya admin atau owner yang dapat mengelola hutang/piutang.' }
  }

  const { data: hasAccess, error: accessErr } = await supabase.rpc('is_admin_or_owner')
  if (accessErr || !hasAccess) {
    return { status: 403 as const, error: 'Masa aktif atau langganan usaha telah berakhir.' }
  }

  return { status: 200 as const, user, profile, supabase }
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const INT4_MAX = 2_147_483_647

function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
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

// ---------------------------------------------------------------------------
// POST — Tambah hutang atau piutang baru
// ---------------------------------------------------------------------------
export async function POST(req: NextRequest) {
  try {
    const auth = await requireAdminOrOwner()
    if (auth.status !== 200) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }

    const { user, profile } = auth
    const businessId: string | null = profile.business_id ?? null

    if (!businessId) {
      return NextResponse.json(
        { error: 'Akun belum terhubung ke data bisnis. Hubungi pemilik untuk memeriksa pengaturan akun.' },
        { status: 422 }
      )
    }

    let body: {
      party_name?: unknown
      type?: unknown
      category?: unknown
      description?: unknown
      total_amount?: unknown
      due_date?: unknown
      note?: unknown
    }
    try {
      const parsed = await req.json()
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Format data tidak valid.' }, { status: 400 })
      }
      body = parsed
    } catch {
      return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 })
    }

    const partyName = typeof body.party_name === 'string' ? body.party_name.trim() : ''
    const description = typeof body.description === 'string' ? body.description.trim() : ''
    const category = body.category === undefined || body.category === null || body.category === ''
      ? 'Supplier / Bahan Baku'
      : typeof body.category === 'string'
        ? body.category.trim()
        : null
    const type = body.type
    const totalNum = parseStrictPositiveInt4(body.total_amount)
    const rawDueDate = body.due_date === undefined || body.due_date === null || body.due_date === '' ? null : body.due_date
    const rawNote = body.note === undefined || body.note === null || body.note === '' ? null : body.note

    // Validasi field wajib & tipe
    if (!partyName || partyName.length > 160) {
      return NextResponse.json({ error: 'Nama pihak (supplier/mitra) wajib diisi (maks 160 karakter).' }, { status: 400 })
    }
    if (!description || description.length > 500) {
      return NextResponse.json({ error: 'Keterangan/deskripsi wajib diisi (maks 500 karakter).' }, { status: 400 })
    }
    if (category === null || !category || category.length > 100) {
      return NextResponse.json({ error: 'Kategori tidak valid (maks 100 karakter).' }, { status: 400 })
    }
    if (type !== 'payable' && type !== 'receivable') {
      return NextResponse.json({ error: 'Jenis transaksi tidak valid. Pilih hutang atau piutang.' }, { status: 400 })
    }
    if (totalNum === null) {
      return NextResponse.json({ error: 'Nominal harus berupa angka bulat positif (maks Rp2.147.483.647).' }, { status: 400 })
    }
    if (rawDueDate !== null && (typeof rawDueDate !== 'string' || !isValidIsoDate(rawDueDate))) {
      return NextResponse.json({ error: 'Tanggal jatuh tempo tidak valid (gunakan format YYYY-MM-DD).' }, { status: 400 })
    }
    if (rawNote !== null && (typeof rawNote !== 'string' || rawNote.length > 500)) {
      return NextResponse.json({ error: 'Catatan tidak valid (maks 500 karakter).' }, { status: 400 })
    }

    const { data: inserted, error } = await auth.supabase
      .from('supplier_payables')
      .insert({
        supplier_name: partyName,
        party_name: partyName,
        type,
        category,
        description,
        total_amount: totalNum,
        paid_amount: 0,
        due_date: rawDueDate,
        status: 'unpaid',
        note: rawNote ? rawNote.trim() || null : null,
        created_by: user.id,
        business_id: businessId,
      })
      .select('*')
      .single()

    if (error) {
      console.error('[debt-receivables POST] DB error:', error.message, error.code)
      return NextResponse.json(
        { error: 'Gagal menyimpan ke database. Silakan coba lagi.' },
        { status: 500 }
      )
    }

    return NextResponse.json({ item: inserted }, { status: 201 })
  } catch (err: any) {
    console.error('[debt-receivables POST] Unexpected error:', err?.message)
    return NextResponse.json(
      { error: 'Terjadi kesalahan pada server. Silakan coba lagi.' },
      { status: 500 }
    )
  }
}

// PATCH — Perbarui informasi hutang/piutang tanpa mengubah catatan pembayaran.
export async function PATCH(req: NextRequest) {
  try {
    const auth = await requireAdminOrOwner()
    if (auth.status !== 200) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }

    const businessId = auth.profile.business_id
    if (!businessId) {
      return NextResponse.json({ error: 'Akun belum terhubung ke data bisnis.' }, { status: 422 })
    }

    let body: {
      id?: unknown
      party_name?: unknown
      type?: unknown
      category?: unknown
      description?: unknown
      total_amount?: unknown
      due_date?: unknown
      note?: unknown
    }
    try {
      const parsed = await req.json()
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Format data tidak valid.' }, { status: 400 })
      }
      body = parsed
    } catch {
      return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 })
    }
    if (typeof body.id !== 'string' || !UUID_REGEX.test(body.id.trim())) {
      return NextResponse.json({ error: 'ID hutang/piutang tidak valid.' }, { status: 400 })
    }
    const payableId = body.id.trim()

    const partyName = typeof body.party_name === 'string' ? body.party_name.trim() : ''
    const category = typeof body.category === 'string' ? body.category.trim() : ''
    const description = typeof body.description === 'string' ? body.description.trim() : ''
    const type = body.type
    const amount = parseStrictPositiveInt4(body.total_amount)
    const dueDate = body.due_date === undefined || body.due_date === '' || body.due_date === null ? null : body.due_date
    const note = body.note === undefined || body.note === null || body.note === '' ? null : body.note

    if (!partyName || partyName.length > 160 || !category || category.length > 100 || !description || description.length > 500) {
      return NextResponse.json({ error: 'Nama pihak, kategori, dan keterangan wajib diisi sesuai batas karakter.' }, { status: 400 })
    }
    if (type !== 'payable' && type !== 'receivable') {
      return NextResponse.json({ error: 'Jenis transaksi tidak valid.' }, { status: 400 })
    }
    if (amount === null) {
      return NextResponse.json({ error: 'Nominal harus berupa angka bulat positif (maks Rp2.147.483.647).' }, { status: 400 })
    }
    if (dueDate !== null && (typeof dueDate !== 'string' || !isValidIsoDate(dueDate))) {
      return NextResponse.json({ error: 'Tanggal jatuh tempo tidak valid.' }, { status: 400 })
    }
    if (note !== null && (typeof note !== 'string' || note.length > 500)) {
      return NextResponse.json({ error: 'Catatan tidak valid (maks 500 karakter).' }, { status: 400 })
    }

    const admin = getServiceClient()
    const { data: current, error: currentError } = await admin
      .from('supplier_payables')
      .select('id, type, total_amount, paid_amount, status, updated_at')
      .eq('id', payableId)
      .eq('business_id', businessId)
      .maybeSingle()
    if (currentError) throw currentError
    if (!current) return NextResponse.json({ error: 'Data hutang/piutang tidak ditemukan.' }, { status: 404 })
    if (amount < current.paid_amount) {
      return NextResponse.json({ error: 'Total nominal tidak boleh lebih kecil dari jumlah yang sudah dibayar.' }, { status: 400 })
    }

    const { count: paymentCount, error: paymentError } = await admin
      .from('supplier_payments')
      .select('id', { count: 'exact', head: true })
      .eq('supplier_payable_id', payableId)
    if (paymentError) throw paymentError
    const hasPaymentHistory = (paymentCount ?? 0) > 0 || current.paid_amount > 0 || current.status !== 'unpaid'
    if (hasPaymentHistory && (amount !== current.total_amount || type !== current.type)) {
      return NextResponse.json({
        error: 'Jenis transaksi dan nominal tidak dapat diubah karena sudah memiliki riwayat pembayaran.',
      }, { status: 409 })
    }

    const { data: updated, error: updateError } = await admin
      .from('supplier_payables')
      .update({
        party_name: partyName,
        supplier_name: partyName,
        type,
        category,
        description,
        total_amount: amount,
        due_date: dueDate,
        note: typeof note === 'string' ? note.trim() || null : null,
      })
      .eq('id', payableId)
      .eq('business_id', businessId)
      .eq('paid_amount', current.paid_amount)
      .eq('status', current.status)
      .eq('updated_at', current.updated_at)
      .select('*')
      .maybeSingle()
    if (updateError) throw updateError
    if (!updated) {
      return NextResponse.json({
        error: 'Data berubah bersamaan dengan proses ini. Muat ulang data lalu coba lagi.',
      }, { status: 409 })
    }

    return NextResponse.json({ item: updated })
  } catch (err: unknown) {
    console.error('[debt-receivables PATCH] Unexpected error:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Terjadi kesalahan saat memperbarui hutang/piutang.' }, { status: 500 })
  }
}

// DELETE — Hanya hapus catatan yang belum memiliki pembayaran.
export async function DELETE(req: NextRequest) {
  try {
    const auth = await requireAdminOrOwner()
    if (auth.status !== 200) {
      return NextResponse.json({ error: auth.error }, { status: auth.status })
    }

    const businessId = auth.profile.business_id
    if (!businessId) {
      return NextResponse.json({ error: 'Akun belum terhubung ke data bisnis.' }, { status: 422 })
    }

    let body: { id?: unknown }
    try {
      const parsed = await req.json()
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Format data tidak valid.' }, { status: 400 })
      }
      body = parsed
    } catch {
      return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 })
    }
    if (typeof body.id !== 'string' || !UUID_REGEX.test(body.id.trim())) {
      return NextResponse.json({ error: 'ID hutang/piutang tidak valid.' }, { status: 400 })
    }
    const payableId = body.id.trim()

    const admin = getServiceClient()
    const { data: current, error: currentError } = await admin
      .from('supplier_payables')
      .select('id, paid_amount, status')
      .eq('id', payableId)
      .eq('business_id', businessId)
      .maybeSingle()
    if (currentError) throw currentError
    if (!current) return NextResponse.json({ error: 'Data hutang/piutang tidak ditemukan.' }, { status: 404 })

    const { count: paymentCount, error: paymentError } = await admin
      .from('supplier_payments')
      .select('id', { count: 'exact', head: true })
      .eq('supplier_payable_id', payableId)
    if (paymentError) throw paymentError
    if ((paymentCount ?? 0) > 0 || current.paid_amount > 0 || current.status !== 'unpaid') {
      return NextResponse.json({
        error: 'Data tidak dapat dihapus karena sudah memiliki pembayaran atau statusnya bukan Belum Lunas.',
      }, { status: 409 })
    }

    const { data: deleted, error: deleteError } = await admin
      .from('supplier_payables')
      .delete()
      .eq('id', payableId)
      .eq('business_id', businessId)
      .eq('paid_amount', 0)
      .eq('status', 'unpaid')
      .select('id')
      .maybeSingle()
    if (deleteError) throw deleteError
    if (!deleted) {
      return NextResponse.json({
        error: 'Data berubah bersamaan dengan proses ini. Muat ulang data lalu coba lagi.',
      }, { status: 409 })
    }

    return NextResponse.json({ success: true })
  } catch (err: unknown) {
    console.error('[debt-receivables DELETE] Unexpected error:', err instanceof Error ? err.message : err)
    return NextResponse.json({ error: 'Terjadi kesalahan saat menghapus hutang/piutang.' }, { status: 500 })
  }
}
