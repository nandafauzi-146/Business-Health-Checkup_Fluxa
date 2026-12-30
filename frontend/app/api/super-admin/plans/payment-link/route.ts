import { NextResponse } from 'next/server'
import {
  getSuperAdminServiceClient,
  parseJsonBody,
  requireSuperAdmin,
  writeSuperAdminAudit,
} from '@/lib/supabase/super-admin'
import { syncPlanPaymentLink } from '@/lib/plan-payment-link'

export async function POST(request: Request) {
  try {
    const auth = await requireSuperAdmin()
    if (auth.response) return auth.response
    if (!auth.actorId) return NextResponse.json({ error: 'Sesi Super Admin tidak valid.' }, { status: 401 })

    const parsed = await parseJsonBody(request)
    if (!parsed.ok) return parsed.response
    const planId = typeof parsed.data.planId === 'string' ? parsed.data.planId.trim() : ''

    if (!planId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(planId)) {
      return NextResponse.json({ error: 'ID paket tidak valid.' }, { status: 400 })
    }

    const admin = getSuperAdminServiceClient()
    const { data: plan, error: planErr } = await admin
      .from('subscription_plans')
      .select('id, price, is_active')
      .eq('id', planId)
      .maybeSingle()

    if (planErr) throw planErr
    if (!plan) {
      return NextResponse.json({ error: 'Paket langganan tidak ditemukan.' }, { status: 404 })
    }
    if (!Number.isSafeInteger(plan.price) || plan.price <= 0) {
      return NextResponse.json({ error: 'Paket gratis (Rp 0) tidak memerlukan payment link.' }, { status: 400 })
    }
    if (!plan.is_active) {
      return NextResponse.json({ error: 'Paket yang nonaktif tidak dapat dibuatkan payment link.' }, { status: 400 })
    }

    const result = await syncPlanPaymentLink(admin, planId, { forceNew: true })

    if (result.payment_link_status === 'failed') {
      console.error('Payment link sync failed for plan:', planId, result.payment_link_error)
      await writeSuperAdminAudit(
        admin,
        auth.actorId,
        'SUPER_ADMIN_PAYMENT_LINK_SYNC_FAILED',
        planId,
        {},
        { error: 'Gagal sinkronisasi link Midtrans' },
        'subscription_plans',
      )
      return NextResponse.json(
        { error: 'Gagal membuat payment link di Midtrans. Periksa konfigurasi atau log server.' },
        { status: 502 }
      )
    }

    await writeSuperAdminAudit(
      admin,
      auth.actorId,
      'SUPER_ADMIN_PAYMENT_LINK_SYNCED',
      planId,
      {},
      {
        payment_link_url: result.payment_link_url,
        payment_link_order_id: result.payment_link_order_id,
        status: result.payment_link_status,
      },
      'subscription_plans',
    )

    return NextResponse.json({
      success: true,
      paymentLink: result,
      message: 'Payment link berhasil dibuat dan disinkronkan dengan Midtrans.',
    })
  } catch (error) {
    console.error('Error syncing plan payment link:', error)
    return NextResponse.json({ error: 'Terjadi kendala saat sinkronisasi link pembayaran.' }, { status: 500 })
  }
}
