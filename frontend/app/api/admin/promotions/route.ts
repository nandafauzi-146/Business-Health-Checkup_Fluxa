import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { tryGetSupabaseAdminClient } from '@backend/index'

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const INT4_MAX = 2_147_483_647

function getAdminClient() {
  return tryGetSupabaseAdminClient()
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const parsed = new Date(`${value}T00:00:00.000Z`)
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

function todayWib(): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date())
}

// GET: Ambil daftar promosi
export async function GET(req: Request) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Silakan login.' }, { status: 401 })

    const { data: profile } = await supabase
      .from('profiles')
      .select('role, approval_status')
      .eq('id', user.id)
      .single()
    if (profile?.approval_status !== 'approved' || !['kasir', 'admin', 'owner'].includes(profile.role)) {
      return NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 })
    }

    const { data: hasAccess, error: accessErr } = await supabase.rpc('is_staff')
    if (accessErr || !hasAccess) {
      return NextResponse.json({ error: 'Masa aktif atau langganan usaha telah berakhir.' }, { status: 403 })
    }

    const { searchParams } = new URL(req.url)
    const activeOnly = searchParams.get('active') === 'true'

    const { data: promotions, error } = await supabase
      .from('promotions')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(200)
    if (error) throw error

    const today = todayWib()
    const result = activeOnly
      ? (promotions || []).filter((promotion: { is_active?: boolean; start_date?: string; end_date?: string | null }) =>
          promotion.is_active &&
          (promotion.start_date ?? '') <= today &&
          (!promotion.end_date || promotion.end_date >= today))
      : promotions || []
    return NextResponse.json(
      { success: true, data: result },
      { headers: { 'Cache-Control': 'private, no-store, max-age=0' } }
    )
  } catch (error: unknown) {
    console.error('Error loading promotions:', error)
    if ((error as { code?: string })?.code === 'PGRST205') {
      return NextResponse.json(
        { error: 'Layanan promo belum tersedia saat ini. Silakan coba lagi atau hubungi Admin.' },
        { status: 503 },
      )
    }
    return NextResponse.json(
      { error: 'Promo belum dapat dimuat. Silakan coba lagi.' },
      { status: 500 },
    )
  }
}

// POST: Buat promo baru (Admin & Owner)
export async function POST(req: Request) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized: Silakan login.' }, { status: 401 })
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('role, approval_status, business_id')
      .eq('id', user.id)
      .single()

    if (profile?.approval_status !== 'approved' || !['admin', 'owner'].includes(profile.role)) {
      return NextResponse.json({ error: 'Forbidden: Hanya Admin atau Owner yang dapat mengelola promo.' }, { status: 403 })
    }
    const { data: hasAccess, error: accessErr } = await supabase.rpc('is_admin_or_owner')
    if (accessErr || !hasAccess) {
      return NextResponse.json({ error: 'Masa aktif atau langganan usaha telah berakhir.' }, { status: 403 })
    }
    if (!profile.business_id) {
      return NextResponse.json({ error: 'Akun belum terhubung ke data bisnis.' }, { status: 422 })
    }

    let body: Record<string, unknown>
    try {
      const parsed = await req.json()
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Data promo tidak valid.' }, { status: 400 })
      }
      body = parsed as Record<string, unknown>
    } catch {
      return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 })
    }

    const {
      code,
      name,
      type,
      value,
      min_purchase = 0,
      max_discount = null,
      start_date = todayWib(),
      end_date = null,
      is_active = true,
      description = ''
    } = body

    if (typeof code !== 'string' || typeof name !== 'string' || !code.trim() || !name.trim() || !['percentage', 'fixed'].includes(String(type)) || value === undefined) {
      return NextResponse.json({ error: 'Kode, nama promo, tipe (percentage/fixed), dan nilai diskon wajib diisi.' }, { status: 400 })
    }
    if (code.trim().length > 40 || name.trim().length > 120) {
      return NextResponse.json({ error: 'Kode maksimal 40 karakter dan nama maksimal 120 karakter.' }, { status: 400 })
    }
    if (description !== null && description !== undefined && (typeof description !== 'string' || description.length > 500)) {
      return NextResponse.json({ error: 'Deskripsi maksimal 500 karakter.' }, { status: 400 })
    }
    if (typeof is_active !== 'boolean') {
      return NextResponse.json({ error: 'Status aktif promo tidak valid.' }, { status: 400 })
    }

    const cleanCode = code.trim().toUpperCase()
    const numValue = Number(value)
    const numMin = min_purchase === '' || min_purchase === null || min_purchase === undefined ? 0 : Number(min_purchase)
    const numMax = max_discount === '' || max_discount === null || max_discount === undefined ? null : Number(max_discount)

    if (!Number.isInteger(numValue) || numValue <= 0 || numValue > INT4_MAX) {
      return NextResponse.json({ error: 'Nilai diskon harus bilangan bulat positif (maks Rp2.147.483.647).' }, { status: 400 })
    }
    if (!Number.isInteger(numMin) || numMin < 0 || numMin > INT4_MAX) {
      return NextResponse.json({ error: 'Minimum belanja harus bilangan bulat 0 hingga Rp2.147.483.647.' }, { status: 400 })
    }
    if (numMax !== null && (!Number.isInteger(numMax) || numMax < 0 || numMax > INT4_MAX)) {
      return NextResponse.json({ error: 'Maksimum diskon harus bilangan bulat 0 hingga Rp2.147.483.647.' }, { status: 400 })
    }
    if (type === 'percentage' && numValue > 100) {
      return NextResponse.json({ error: 'Diskon persentase tidak boleh melebihi 100%.' }, { status: 400 })
    }

    const normalizedStart = isValidIsoDate(start_date) ? start_date : null
    if (!normalizedStart) {
      return NextResponse.json({ error: 'Tanggal mulai tidak valid (gunakan YYYY-MM-DD).' }, { status: 400 })
    }
    const normalizedEnd = end_date === '' || end_date === null || end_date === undefined ? null : end_date
    if (normalizedEnd !== null && !isValidIsoDate(normalizedEnd)) {
      return NextResponse.json({ error: 'Tanggal selesai tidak valid (gunakan YYYY-MM-DD).' }, { status: 400 })
    }
    if (normalizedEnd && normalizedEnd < normalizedStart) {
      return NextResponse.json({ error: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' }, { status: 400 })
    }

    const adminClient = getAdminClient() || supabase
    const { data: newPromoItem, error: insertError } = await adminClient
      .from('promotions')
      .insert({
        code: cleanCode,
        name: name.trim(),
        type: String(type),
        value: numValue,
        min_purchase: numMin,
        max_discount: numMax,
        start_date: normalizedStart,
        end_date: normalizedEnd,
        is_active,
        description: typeof description === 'string' ? description.trim() || null : null,
        created_by: user.id,
        business_id: profile.business_id
      })
      .select()
      .single()

    if (insertError) {
      if (insertError.code === '23505') {
        return NextResponse.json({ error: `Kode promo "${cleanCode}" sudah digunakan.` }, { status: 409 })
      }
      console.error('Error saving promotion to database:', insertError)
      return NextResponse.json({ error: 'Promo belum dapat disimpan. Silakan coba lagi.' }, { status: 500 })
    }

    return NextResponse.json({
      success: true,
      message: `Promo ${cleanCode} berhasil disimpan dan aktif untuk terminal Kasir.`,
      data: newPromoItem
    })
  } catch (error: unknown) {
    console.error('Error creating promotion:', error)
    return NextResponse.json({ error: 'Promo belum dapat disimpan. Silakan coba lagi.' }, { status: 500 })
  }
}

// PATCH: Update promo / toggle status aktif
export async function PATCH(req: Request) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    let body: Record<string, unknown>
    try {
      const parsed = await req.json()
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Data promo tidak valid.' }, { status: 400 })
      }
      body = parsed as Record<string, unknown>
    } catch {
      return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 })
    }

    const { id } = body
    if (typeof id !== 'string' || !UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'ID promo tidak valid.' }, { status: 400 })
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('role, approval_status, business_id')
      .eq('id', user.id)
      .single()

    if (profile?.approval_status !== 'approved' || !['admin', 'owner'].includes(profile.role)) {
      return NextResponse.json({ error: 'Forbidden: Hanya Admin atau Owner yang dapat mengelola promo.' }, { status: 403 })
    }
    const { data: hasAccess, error: accessErr } = await supabase.rpc('is_admin_or_owner')
    if (accessErr || !hasAccess) {
      return NextResponse.json({ error: 'Masa aktif atau langganan usaha telah berakhir.' }, { status: 403 })
    }
    if (!profile.business_id) {
      return NextResponse.json({ error: 'Akun belum terhubung ke data bisnis.' }, { status: 422 })
    }

    const allowedFields = ['code', 'name', 'type', 'value', 'min_purchase', 'max_discount', 'start_date', 'end_date', 'is_active', 'description'] as const
    const updates: Record<string, unknown> = {}
    for (const field of allowedFields) {
      if (Object.hasOwn(body, field)) updates[field] = body[field]
    }
    if (Object.keys(updates).length === 0) {
      return NextResponse.json({ error: 'Tidak ada data promo yang diperbarui.' }, { status: 400 })
    }

    if (Object.hasOwn(updates, 'code')) {
      if (typeof updates.code !== 'string' || !updates.code.trim() || updates.code.trim().length > 40) {
        return NextResponse.json({ error: 'Kode promo wajib diisi (maks 40 karakter).' }, { status: 400 })
      }
      updates.code = updates.code.trim().toUpperCase()
    }
    if (Object.hasOwn(updates, 'name')) {
      if (typeof updates.name !== 'string' || !updates.name.trim() || updates.name.trim().length > 120) {
        return NextResponse.json({ error: 'Nama promo wajib diisi (maks 120 karakter).' }, { status: 400 })
      }
      updates.name = updates.name.trim()
    }
    if (Object.hasOwn(updates, 'max_discount') && (updates.max_discount === '' || updates.max_discount === null)) {
      updates.max_discount = null
    }
    for (const field of ['value', 'min_purchase', 'max_discount'] as const) {
      if (!Object.hasOwn(updates, field)) continue
      if (field === 'max_discount' && updates[field] === null) continue
      if (updates[field] === null || updates[field] === '') {
        return NextResponse.json({ error: `Nilai ${field} tidak boleh kosong.` }, { status: 400 })
      }
      const numVal = Number(updates[field])
      const minAllowed = field === 'value' ? 1 : 0
      if (!Number.isInteger(numVal) || numVal < minAllowed || numVal > INT4_MAX) {
        return NextResponse.json({ error: `Nilai ${field} harus bilangan bulat yang valid.` }, { status: 400 })
      }
      updates[field] = numVal
    }
    if (Object.hasOwn(updates, 'type') && !['percentage', 'fixed'].includes(String(updates.type))) {
      return NextResponse.json({ error: 'Tipe promo tidak valid.' }, { status: 400 })
    }
    if (Object.hasOwn(updates, 'is_active') && typeof updates.is_active !== 'boolean') {
      return NextResponse.json({ error: 'Status aktif promo tidak valid.' }, { status: 400 })
    }
    if (Object.hasOwn(updates, 'description')) {
      if (updates.description !== null && (typeof updates.description !== 'string' || updates.description.length > 500)) {
        return NextResponse.json({ error: 'Deskripsi promo tidak valid (maks 500 karakter).' }, { status: 400 })
      }
      updates.description = typeof updates.description === 'string' ? updates.description.trim() || null : null
    }
    if (Object.hasOwn(updates, 'start_date') && !isValidIsoDate(updates.start_date)) {
      return NextResponse.json({ error: 'Tanggal mulai tidak valid (gunakan YYYY-MM-DD).' }, { status: 400 })
    }
    if (Object.hasOwn(updates, 'end_date')) {
      if (updates.end_date === '' || updates.end_date === null) {
        updates.end_date = null
      } else if (!isValidIsoDate(updates.end_date)) {
        return NextResponse.json({ error: 'Tanggal selesai tidak valid (gunakan YYYY-MM-DD).' }, { status: 400 })
      }
    }

    const adminClient = getAdminClient() || supabase
    const { data: existingPromo, error: existingErr } = await adminClient
      .from('promotions')
      .select('id, type, value, start_date, end_date')
      .eq('id', id)
      .eq('business_id', profile.business_id)
      .maybeSingle()
    if (existingErr) throw existingErr
    if (!existingPromo) {
      return NextResponse.json({ error: 'Promo tidak ditemukan.' }, { status: 404 })
    }

    const effectiveType = (updates.type ?? existingPromo.type) as string
    const effectiveValue = Number(updates.value ?? existingPromo.value)
    if (effectiveType === 'percentage' && effectiveValue > 100) {
      return NextResponse.json({ error: 'Diskon persentase tidak boleh melebihi 100%.' }, { status: 400 })
    }
    const effectiveStart = (updates.start_date ?? existingPromo.start_date) as string
    const effectiveEnd = (Object.hasOwn(updates, 'end_date') ? updates.end_date : existingPromo.end_date) as string | null
    if (effectiveEnd && effectiveStart && effectiveEnd < effectiveStart) {
      return NextResponse.json({ error: 'Tanggal selesai tidak boleh lebih awal dari tanggal mulai.' }, { status: 400 })
    }

    updates.updated_at = new Date().toISOString()

    const { data: updatedPromo, error: updateError } = await adminClient
      .from('promotions')
      .update(updates)
      .eq('id', id)
      .eq('business_id', profile.business_id)
      .select()
      .maybeSingle()

    if (updateError) {
      if (updateError.code === '23505') {
        return NextResponse.json({ error: 'Kode promo sudah digunakan.' }, { status: 409 })
      }
      console.error('Error updating promotion:', updateError)
      return NextResponse.json({ error: 'Promo belum dapat diperbarui. Silakan coba lagi.' }, { status: 500 })
    }
    if (!updatedPromo) {
      return NextResponse.json({ error: 'Promo tidak ditemukan.' }, { status: 404 })
    }

    return NextResponse.json({
      success: true,
      message: 'Status promo berhasil diperbarui dan disinkronkan ke Kasir.',
      data: updatedPromo
    })
  } catch (error: unknown) {
    console.error('Unexpected error updating promotion:', error)
    return NextResponse.json({ error: 'Promo belum dapat diperbarui. Silakan coba lagi.' }, { status: 500 })
  }
}

// DELETE: Hapus promo
export async function DELETE(req: Request) {
  try {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    const { searchParams } = new URL(req.url)
    const id = searchParams.get('id')

    if (!id || !UUID_REGEX.test(id)) {
      return NextResponse.json({ error: 'ID promo tidak valid.' }, { status: 400 })
    }

    const { data: profile } = await supabase
      .from('profiles')
      .select('role, approval_status, business_id')
      .eq('id', user.id)
      .single()

    if (profile?.approval_status !== 'approved' || !['admin', 'owner'].includes(profile.role)) {
      return NextResponse.json({ error: 'Forbidden: Hanya Admin atau Owner yang dapat mengelola promo.' }, { status: 403 })
    }
    const { data: hasAccess, error: accessErr } = await supabase.rpc('is_admin_or_owner')
    if (accessErr || !hasAccess) {
      return NextResponse.json({ error: 'Masa aktif atau langganan usaha telah berakhir.' }, { status: 403 })
    }
    if (!profile.business_id) {
      return NextResponse.json({ error: 'Akun belum terhubung ke data bisnis.' }, { status: 422 })
    }

    const adminClient = getAdminClient() || supabase
    const { data: deletedPromo, error: deleteError } = await adminClient
      .from('promotions')
      .delete()
      .eq('id', id)
      .eq('business_id', profile.business_id)
      .select('id')
      .maybeSingle()

    if (deleteError) {
      console.error('Error deleting promotion:', deleteError)
      return NextResponse.json({ error: 'Promo belum dapat dihapus. Silakan coba lagi.' }, { status: 500 })
    }
    if (!deletedPromo) {
      return NextResponse.json({ error: 'Promo tidak ditemukan.' }, { status: 404 })
    }

    return NextResponse.json({
      success: true,
      message: 'Promo berhasil dihapus.'
    })
  } catch (error: unknown) {
    console.error('Unexpected error deleting promotion:', error)
    return NextResponse.json({ error: 'Promo belum dapat dihapus. Silakan coba lagi.' }, { status: 500 })
  }
}
