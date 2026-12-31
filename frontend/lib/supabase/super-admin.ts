import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { getSupabaseAdminClient } from '@backend/index'

export function getSuperAdminServiceClient() {
  return getSupabaseAdminClient()
}

export async function parseJsonBody(request: Request): Promise<
  | { ok: true; data: Record<string, unknown> }
  | { ok: false; response: NextResponse }
> {
  let raw: unknown
  try {
    raw = await request.json()
  } catch {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 }),
    }
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return {
      ok: false,
      response: NextResponse.json({ error: 'Payload harus berupa objek JSON.' }, { status: 400 }),
    }
  }
  return { ok: true, data: raw as Record<string, unknown> }
}

export async function requireSuperAdmin() {
  const supabase = await createClient()
  const { data: { user }, error: userError } = await supabase.auth.getUser()

  if (userError || !user) {
    return {
      actorId: null,
      user: null,
      response: NextResponse.json({ error: 'Silakan login.' }, { status: 401 }),
    }
  }

  const bannedUntil = (user as { banned_until?: string | null }).banned_until
  if (bannedUntil && new Date(bannedUntil).getTime() > Date.now()) {
    return {
      actorId: null,
      user: null,
      response: NextResponse.json({ error: 'Akun Anda sedang dinonaktifkan.' }, { status: 403 }),
    }
  }

  const { data: profile, error: profileError } = await supabase
    .from('profiles')
    .select('role, approval_status')
    .eq('id', user.id)
    .single()

  if (profileError || profile?.role !== 'super_admin' || profile.approval_status !== 'approved') {
    return {
      actorId: null,
      user: null,
      response: NextResponse.json({ error: 'Akses khusus Super Admin.' }, { status: 403 }),
    }
  }

  return { actorId: user.id, user, response: null }
}

export async function writeSuperAdminAudit(
  serviceClient: ReturnType<typeof getSuperAdminServiceClient>,
  actorId: string,
  action: string,
  recordId: string | null,
  oldData: Record<string, string | null>,
  newData: Record<string, string | null>,
  tableName: string = 'profiles',
): Promise<boolean> {
  const { error } = await serviceClient.from('audit_logs').insert({
    user_id: actorId,
    action,
    table_name: tableName,
    record_id: recordId,
    old_data: oldData,
    new_data: newData,
  })

  if (error) {
    console.error(`Unable to write Super Admin audit event ${action}.`, error)
    return false
  }
  return true
}
