import { NextResponse } from 'next/server'
import { z } from 'zod'
import { createClient } from '@/lib/supabase/server'
import { getSupabaseAdminClient } from '@backend/index'

const categorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(500).nullable().optional(),
})
const updateCategorySchema = categorySchema.extend({ id: z.string().uuid() })
const deleteCategorySchema = z.object({ id: z.string().uuid() })

async function readJson(request: Request): Promise<unknown> {
  try {
    return await request.json()
  } catch {
    return null
  }
}

async function requireAdminOrOwner() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { error: NextResponse.json({ error: 'Silakan login.' }, { status: 401 }), ctx: null }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, approval_status, business_id')
    .eq('id', user.id)
    .single()

  if (!profile || profile.approval_status !== 'approved' || !['admin', 'owner'].includes(profile.role)) {
    return { error: NextResponse.json({ error: 'Akses ditolak.' }, { status: 403 }), ctx: null }
  }
  const { data: hasAccess, error: accessErr } = await supabase.rpc('is_admin_or_owner')
  if (accessErr || !hasAccess) {
    return { error: NextResponse.json({ error: 'Masa aktif atau langganan usaha telah berakhir.' }, { status: 403 }), ctx: null }
  }
  if (!profile.business_id) {
    return { error: NextResponse.json({ error: 'Akun belum terhubung ke data bisnis.' }, { status: 422 }), ctx: null }
  }

  return { error: null, ctx: { user, businessId: profile.business_id as string } }
}

// GET — daftar kategori milik bisnis pemanggil
export async function GET() {
  try {
    const { error: authError, ctx } = await requireAdminOrOwner()
    if (authError || !ctx) return authError!

    const admin = getSupabaseAdminClient()
    const { data, error } = await admin
      .from('expense_categories')
      .select('id, name, description, created_at')
      .eq('business_id', ctx.businessId)
      .order('name')
      .limit(100)
    if (error) throw error
    return NextResponse.json({ categories: data ?? [] }, {
      headers: { 'Cache-Control': 'private, no-store' },
    })
  } catch (error) {
    console.error('Unable to load expense categories:', error)
    return NextResponse.json({ error: 'Gagal memuat kategori.' }, { status: 500 })
  }
}

// POST — tambah kategori baru milik bisnis pemanggil
export async function POST(req: Request) {
  try {
    const { error: authError, ctx } = await requireAdminOrOwner()
    if (authError || !ctx) return authError!

    const parsed = categorySchema.safeParse(await readJson(req))
    if (!parsed.success) return NextResponse.json({ error: 'Data kategori tidak valid.' }, { status: 400 })

    const admin = getSupabaseAdminClient()
    const { data, error } = await admin
      .from('expense_categories')
      .insert({
        business_id: ctx.businessId,
        name: parsed.data.name,
        description: parsed.data.description || null,
      })
      .select('id, name, description, created_at')
      .single()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'Nama kategori sudah ada.' }, { status: 409 })
      throw error
    }
    return NextResponse.json({ category: data }, { status: 201 })
  } catch (error) {
    console.error('Unable to create expense category:', error)
    return NextResponse.json({ error: 'Gagal menambah kategori.' }, { status: 500 })
  }
}

// PATCH — edit kategori milik bisnis pemanggil
export async function PATCH(req: Request) {
  try {
    const { error: authError, ctx } = await requireAdminOrOwner()
    if (authError || !ctx) return authError!

    const parsed = updateCategorySchema.safeParse(await readJson(req))
    if (!parsed.success) return NextResponse.json({ error: 'Data kategori tidak valid.' }, { status: 400 })

    const admin = getSupabaseAdminClient()
    const { data, error } = await admin
      .from('expense_categories')
      .update({ name: parsed.data.name, description: parsed.data.description || null })
      .eq('id', parsed.data.id)
      .eq('business_id', ctx.businessId)
      .select('id, name, description, created_at')
      .maybeSingle()
    if (error) {
      if (error.code === '23505') return NextResponse.json({ error: 'Nama kategori sudah ada.' }, { status: 409 })
      throw error
    }
    if (!data) return NextResponse.json({ error: 'Kategori tidak ditemukan.' }, { status: 404 })
    return NextResponse.json({ category: data })
  } catch (error) {
    console.error('Unable to update expense category:', error)
    return NextResponse.json({ error: 'Gagal memperbarui kategori.' }, { status: 500 })
  }
}

// DELETE — hapus kategori milik bisnis pemanggil
export async function DELETE(req: Request) {
  try {
    const { error: authError, ctx } = await requireAdminOrOwner()
    if (authError || !ctx) return authError!

    const parsed = deleteCategorySchema.safeParse(await readJson(req))
    if (!parsed.success) return NextResponse.json({ error: 'ID kategori tidak valid.' }, { status: 400 })

    const admin = getSupabaseAdminClient()

    const { data: existing, error: existingError } = await admin
      .from('expense_categories')
      .select('id')
      .eq('id', parsed.data.id)
      .eq('business_id', ctx.businessId)
      .maybeSingle()
    if (existingError) throw existingError
    if (!existing) return NextResponse.json({ error: 'Kategori tidak ditemukan.' }, { status: 404 })

    const { count, error: countError } = await admin
      .from('expenses')
      .select('id', { count: 'exact', head: true })
      .eq('business_id', ctx.businessId)
      .eq('category_id', parsed.data.id)
    if (countError) throw countError
    if (count && count > 0) {
      return NextResponse.json(
        { error: `Kategori tidak bisa dihapus karena masih digunakan oleh ${count} catatan biaya.` },
        { status: 409 }
      )
    }

    const { error } = await admin
      .from('expense_categories')
      .delete()
      .eq('id', parsed.data.id)
      .eq('business_id', ctx.businessId)
    if (error) throw error
    return NextResponse.json({ success: true })
  } catch (error) {
    console.error('Unable to delete expense category:', error)
    return NextResponse.json({ error: 'Gagal menghapus kategori.' }, { status: 500 })
  }
}
