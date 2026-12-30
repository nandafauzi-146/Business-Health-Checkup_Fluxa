import { NextResponse } from 'next/server'
import {
  getSuperAdminServiceClient,
  parseJsonBody,
  requireSuperAdmin,
  writeSuperAdminAudit,
} from '@/lib/supabase/super-admin'

interface ExtensionHistoryRow {
  id: string
  user_id: string
  previous_duration_days: number
  new_duration_days: number
  additional_days: number
  config_version: string
  previous_trial_ends_at: string | null
  new_trial_ends_at: string | null
  created_at: string
}

export async function GET() {
  try {
    const auth = await requireSuperAdmin()
    if (auth.response) return auth.response

    const adminClient = getSuperAdminServiceClient()

    const { data: settingData, error: settingError } = await adminClient
      .from('system_settings')
      .select('id, key, value, description, updated_at, updated_by')
      .eq('key', 'trial_duration_days')
      .maybeSingle()

    if (settingError && settingError.code !== 'PGRST116') {
      throw settingError
    }

    let trialDurationDays = 7
    if (settingData && settingData.value !== undefined && settingData.value !== null) {
      const parsed = typeof settingData.value === 'number'
        ? settingData.value
        : parseInt(String(settingData.value), 10)
      if (!Number.isNaN(parsed) && parsed > 0) {
        trialDurationDays = parsed
      }
    }

    let recentExtensions: ExtensionHistoryRow[] = []
    const { data: historyData, error: historyError } = await adminClient
      .from('trial_extension_history')
      .select('id, user_id, previous_duration_days, new_duration_days, additional_days, config_version, previous_trial_ends_at, new_trial_ends_at, created_at')
      .order('created_at', { ascending: false })
      .limit(20)
    if (historyError) {
      console.warn('Unable to load trial_extension_history:', historyError.message)
    } else if (historyData) {
      recentExtensions = historyData as ExtensionHistoryRow[]
    }

    const nowIso = new Date().toISOString()
    const [activeOwnersRes, activeSubsRes, paidPaymentsRes] = await Promise.all([
      adminClient
        .from('profiles')
        .select('id')
        .eq('role', 'owner')
        .eq('approval_status', 'approved')
        .gt('trial_ends_at', nowIso),
      adminClient
        .from('subscriptions')
        .select('owner_id')
        .in('status', ['active', 'cancelled'])
        .gt('current_period_end', nowIso),
      adminClient
        .from('subscription_payments')
        .select('owner_id')
        .eq('status', 'success'),
    ])
    if (activeOwnersRes.error) throw activeOwnersRes.error
    if (activeSubsRes.error) throw activeSubsRes.error
    if (paidPaymentsRes.error) throw paidPaymentsRes.error

    const paidOwnerIds = new Set([
      ...(activeSubsRes.data ?? []).map((s) => s.owner_id),
      ...(paidPaymentsRes.data ?? []).map((p) => p.owner_id),
    ])
    const activeTrialsCount = (activeOwnersRes.data ?? []).filter((o) => !paidOwnerIds.has(o.id)).length

    return NextResponse.json({
      success: true,
      trialDurationDays,
      updatedAt: settingData?.updated_at ?? null,
      updatedBy: settingData?.updated_by ?? null,
      activeTrialsCount,
      recentExtensions,
    })
  } catch (error) {
    console.error('Super Admin settings GET error:', error)
    return NextResponse.json({ error: 'Gagal memuat pengaturan sistem.' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await requireSuperAdmin()
    if (auth.response) return auth.response
    if (!auth.actorId) {
      return NextResponse.json({ error: 'Sesi Super Admin tidak valid.' }, { status: 401 })
    }

    const parsed = await parseJsonBody(request)
    if (!parsed.ok) return parsed.response
    const body = parsed.data

    const rawDuration = body.trial_duration_days ?? body.trialDurationDays ?? body.duration_days
    const newDuration = typeof rawDuration === 'number'
      ? rawDuration
      : typeof rawDuration === 'string' && /^\d+$/.test(rawDuration.trim())
        ? Number.parseInt(rawDuration.trim(), 10)
        : Number.NaN

    if (!Number.isInteger(newDuration) || newDuration < 1 || newDuration > 365) {
      return NextResponse.json({
        error: 'Durasi trial awal harus berupa bilangan bulat antara 1 sampai 365 hari.',
      }, { status: 400 })
    }

    const adminClient = getSuperAdminServiceClient()

    const { data: rpcData, error: rpcError } = await adminClient.rpc(
      'update_trial_duration_settings',
      {
        p_new_duration: newDuration,
        p_actor_id: auth.actorId,
      }
    )

    if (!rpcError && rpcData) {
      const result = typeof rpcData === 'string' ? JSON.parse(rpcData) : rpcData
      return NextResponse.json({
        success: true,
        trialDurationDays: newDuration,
        previousDurationDays: result.previous_duration_days ?? result.previous_duration,
        additionalDays: result.additional_days ?? 0,
        usersExtended: result.users_extended ?? 0,
        totalAdditionalDays: result.total_additional_days ?? 0,
        configVersion: result.config_version ?? null,
      })
    }

    if (rpcError && rpcError.code !== 'PGRST202' && rpcError.code !== '42883') {
      console.error('RPC update_trial_duration_settings failed:', rpcError)
      return NextResponse.json({ error: 'Gagal memperbarui pengaturan durasi trial.' }, { status: 500 })
    }

    // Fallback: direct service client execution only when RPC is missing
    const { data: currentSetting, error: currErr } = await adminClient
      .from('system_settings')
      .select('value')
      .eq('key', 'trial_duration_days')
      .maybeSingle()
    if (currErr) throw currErr

    let prevDuration = 7
    if (currentSetting?.value !== undefined && currentSetting?.value !== null) {
      const parsedVal = typeof currentSetting.value === 'number'
        ? currentSetting.value
        : parseInt(String(currentSetting.value), 10)
      if (!Number.isNaN(parsedVal) && parsedVal > 0) prevDuration = parsedVal
    }

    const { error: upsertErr } = await adminClient
      .from('system_settings')
      .upsert({
        key: 'trial_duration_days',
        value: newDuration,
        description: 'Durasi trial awal akun owner baru (dalam hari)',
        updated_by: auth.actorId,
        updated_at: new Date().toISOString(),
      }, { onConflict: 'key' })
    if (upsertErr) throw upsertErr

    const diff = newDuration - prevDuration
    let usersExtended = 0
    const configVersion = crypto.randomUUID()

    if (diff > 0) {
      const now = new Date()
      const [activeOwnersRes, activeSubsRes, paidPaymentsRes] = await Promise.all([
        adminClient
          .from('profiles')
          .select('id, trial_ends_at')
          .eq('role', 'owner')
          .eq('approval_status', 'approved')
          .gt('trial_ends_at', now.toISOString()),
        adminClient
          .from('subscriptions')
          .select('owner_id')
          .in('status', ['active', 'cancelled'])
          .gt('current_period_end', now.toISOString()),
        adminClient
          .from('subscription_payments')
          .select('owner_id')
          .eq('status', 'success'),
      ])
      if (activeOwnersRes.error) throw activeOwnersRes.error
      if (activeSubsRes.error) throw activeSubsRes.error
      if (paidPaymentsRes.error) throw paidPaymentsRes.error

      const paidOwnerIds = new Set([
        ...(activeSubsRes.data ?? []).map((s) => s.owner_id),
        ...(paidPaymentsRes.data ?? []).map((p) => p.owner_id),
      ])
      const eligible = (activeOwnersRes.data ?? []).filter((o) => !paidOwnerIds.has(o.id) && o.trial_ends_at)

      for (const owner of eligible) {
        const oldEndsAt = new Date(owner.trial_ends_at!)
        const newEndsAt = new Date(oldEndsAt.getTime() + diff * 24 * 60 * 60 * 1000)

        const { error: updateErr } = await adminClient
          .from('profiles')
          .update({ trial_ends_at: newEndsAt.toISOString() })
          .eq('id', owner.id)

        if (updateErr) {
          console.error('Failed extending trial for owner:', owner.id, updateErr.message)
          continue
        }
        usersExtended++
        const { error: histErr } = await adminClient.from('trial_extension_history').insert({
          user_id: owner.id,
          previous_duration_days: prevDuration,
          new_duration_days: newDuration,
          additional_days: diff,
          config_version: configVersion,
          previous_trial_ends_at: oldEndsAt.toISOString(),
          new_trial_ends_at: newEndsAt.toISOString(),
          extended_by: auth.actorId,
        })
        if (histErr) {
          console.warn('Unable to write trial_extension_history:', histErr.message)
        }
      }
    }

    await writeSuperAdminAudit(
      adminClient,
      auth.actorId,
      'SUPER_ADMIN_TRIAL_DURATION_UPDATED',
      configVersion,
      { trial_duration_days: String(prevDuration) },
      {
        trial_duration_days: String(newDuration),
        previous_duration_days: String(prevDuration),
        additional_days: String(Math.max(0, diff)),
        users_extended: String(usersExtended),
        total_additional_days: String(usersExtended * Math.max(0, diff)),
        config_version: configVersion,
      },
      'system_settings'
    )

    return NextResponse.json({
      success: true,
      trialDurationDays: newDuration,
      previousDurationDays: prevDuration,
      additionalDays: Math.max(0, diff),
      usersExtended,
      totalAdditionalDays: usersExtended * Math.max(0, diff),
      configVersion,
    })
  } catch (error) {
    console.error('Super Admin settings POST error:', error)
    return NextResponse.json({ error: 'Gagal memperbarui pengaturan sistem.' }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  return POST(request)
}
