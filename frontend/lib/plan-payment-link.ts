import type { SupabaseClient } from '@supabase/supabase-js'
import {
  createMidtransPaymentLink,
  deleteMidtransPaymentLink,
  getMidtransConfig,
  type MidtransPaymentLinkPayload,
} from './midtrans'

export type PlanPaymentLinkInfo = {
  payment_link_url: string | null
  payment_link_id: string | null
  payment_link_order_id: string | null
  payment_link_status: 'synced' | 'failed' | 'unlinked'
  payment_link_updated_at: string | null
  payment_link_error?: string | null
}

const DEFAULT_TITLE = 'Fluxa - Business Health Checkup'

/**
 * Retrieve stored payment links for all subscription plans from Supabase.
 * Checks both subscription_plans columns (if present) and landing_cms_content.
 */
export async function getStoredPaymentLinks(
  admin: SupabaseClient
): Promise<Record<string, PlanPaymentLinkInfo>> {
  const result: Record<string, PlanPaymentLinkInfo> = {}

  // Authoritative storage: dedicated columns on subscription_plans (never expose in public landing_cms_content)
  try {
    const { data: plans, error } = await admin
      .from('subscription_plans')
      .select('id, payment_link_url, payment_link_id, payment_link_order_id, payment_link_status, payment_link_updated_at')

    if (error) {
      console.warn('Unable to read payment links from subscription_plans:', error.message)
      return result
    }

    if (Array.isArray(plans)) {
      for (const p of plans) {
        if (p.payment_link_url || p.payment_link_status) {
          result[p.id] = {
            payment_link_url: p.payment_link_url ?? null,
            payment_link_id: p.payment_link_id ?? null,
            payment_link_order_id: p.payment_link_order_id ?? null,
            payment_link_status: (p.payment_link_status as PlanPaymentLinkInfo['payment_link_status']) ?? 'unlinked',
            payment_link_updated_at: p.payment_link_updated_at ?? null,
          }
        }
      }
    }
  } catch (err) {
    console.warn('Unable to read payment links from subscription_plans:', err)
  }

  return result
}

/**
 * Persist payment link information for a plan directly to subscription_plans.
 */
async function persistPlanPaymentLink(
  admin: SupabaseClient,
  planId: string,
  info: PlanPaymentLinkInfo
): Promise<boolean> {
  const { error } = await admin
    .from('subscription_plans')
    .update({
      payment_link_url: info.payment_link_url,
      payment_link_id: info.payment_link_id,
      payment_link_order_id: info.payment_link_order_id,
      payment_link_status: info.payment_link_status,
      payment_link_updated_at: info.payment_link_updated_at,
    })
    .eq('id', planId)

  if (error) {
    console.error('Failed to persist payment link to subscription_plans:', error.message)
    return false
  }
  return true
}

/**
 * Authoritatively creates or regenerates a Midtrans Payment Link for a subscription plan.
 * Conforms strictly to paymentLink-creation.md requirements:
 * - Product Name: plan.name
 * - Product ID: plan.id (UUID)
 * - Quantity: 1
 * - Price: plan.price (authoritative from DB)
 * - Title: "Fluxa - Business Health Checkup"
 * - Email: empty (no prefilled email)
 * - Expiry: 1 day after creation
 * - Usage Limit: exactly 1 use
 * - Payment methods: all enabled (omitted in payload so Midtrans activates all)
 * - Customer Details: customer_required = true
 */
export async function syncPlanPaymentLink(
  admin: SupabaseClient,
  planId: string,
  options?: { forceNew?: boolean }
): Promise<PlanPaymentLinkInfo> {
  // 1. Authoritative plan lookup from Supabase
  const { data: plan, error: planError } = await admin
    .from('subscription_plans')
    .select('id, name, description, price, duration_days, is_active')
    .eq('id', planId)
    .maybeSingle()

  if (planError || !plan) {
    return {
      payment_link_url: null,
      payment_link_id: null,
      payment_link_order_id: null,
      payment_link_status: 'failed',
      payment_link_updated_at: new Date().toISOString(),
      payment_link_error: 'Paket subscription tidak ditemukan di database.',
    }
  }

  // 2. Validate price: free plans do not need payment links
  if (!Number.isSafeInteger(plan.price) || plan.price <= 0) {
    const unlinkedInfo: PlanPaymentLinkInfo = {
      payment_link_url: null,
      payment_link_id: null,
      payment_link_order_id: null,
      payment_link_status: 'unlinked',
      payment_link_updated_at: new Date().toISOString(),
      payment_link_error: 'Paket gratis (Rp 0) tidak memerlukan link pembayaran.',
    }
    await persistPlanPaymentLink(admin, planId, unlinkedInfo)
    return unlinkedInfo
  }

  // 3. Check for existing payment link
  const storedLinks = await getStoredPaymentLinks(admin)
  const existing = storedLinks[planId]

  // If already synced and forceNew is not requested, return existing
  if (!options?.forceNew && existing?.payment_link_status === 'synced' && existing.payment_link_url) {
    return existing
  }

  // 4. Validate Midtrans config before creating or deleting links
  let config: ReturnType<typeof getMidtransConfig>
  try {
    config = getMidtransConfig()
  } catch (cfgErr) {
    const errorMsg = cfgErr instanceof Error ? cfgErr.message : 'MIDTRANS_SERVER_KEY belum dikonfigurasi.'
    const failedInfo: PlanPaymentLinkInfo = {
      payment_link_url: null,
      payment_link_id: null,
      payment_link_order_id: null,
      payment_link_status: 'failed',
      payment_link_updated_at: new Date().toISOString(),
      payment_link_error: errorMsg,
    }
    await persistPlanPaymentLink(admin, planId, failedInfo)
    return failedInfo
  }

  // 5. Construct Midtrans Payment Link payload with collision-resistant order_id
  const uniqueOrderId = `PL-${plan.id.slice(0, 8)}-${crypto.randomUUID().slice(0, 8)}`

  const payload: MidtransPaymentLinkPayload = {
    transaction_details: {
      order_id: uniqueOrderId,
      gross_amount: plan.price,
    },
    title: DEFAULT_TITLE,
    item_details: [
      {
        id: plan.id,
        name: plan.name.slice(0, 50),
        price: plan.price,
        quantity: 1,
      },
    ],
    usage_limit: 1, // Exactly one use
    expiry: {
      duration: 1,
      unit: 'days', // Expiry: one day after creation
    },
    customer_required: true, // Require customer to provide details
    // Do not set customer_details: email is empty, do not prefill any address
    // Do not set enabled_payments: omitting enables all active payment methods
  }

  // 6. Create new payment link FIRST before deleting the old one
  const result = await createMidtransPaymentLink(payload, config)

  if (!result.ok || !result.paymentUrl) {
    const failedInfo: PlanPaymentLinkInfo = {
      payment_link_url: null,
      payment_link_id: null,
      payment_link_order_id: null,
      payment_link_status: 'failed',
      payment_link_updated_at: new Date().toISOString(),
      payment_link_error: result.errorMessage || 'Gagal membuat Midtrans Payment Link.',
    }
    await persistPlanPaymentLink(admin, planId, failedInfo)
    return failedInfo
  }

  // 7. Persist new link to database first
  const newOrderId = result.orderId ?? uniqueOrderId
  const syncedInfo: PlanPaymentLinkInfo = {
    payment_link_url: result.paymentUrl,
    payment_link_id: newOrderId,
    payment_link_order_id: newOrderId,
    payment_link_status: 'synced',
    payment_link_updated_at: new Date().toISOString(),
  }

  const persisted = await persistPlanPaymentLink(admin, planId, syncedInfo)
  if (!persisted) {
    await deleteMidtransPaymentLink(newOrderId, config).catch(() => {})
    return {
      ...syncedInfo,
      payment_link_url: null,
      payment_link_id: null,
      payment_link_order_id: null,
      payment_link_status: 'failed',
      payment_link_error: 'Gagal menyimpan link pembayaran ke database.',
    }
  }

  // 8. Best-effort cleanup of the previous payment link after the new one is saved
  if (existing?.payment_link_order_id && existing.payment_link_order_id !== newOrderId) {
    try {
      await deleteMidtransPaymentLink(existing.payment_link_order_id, config)
    } catch {
      // Non-fatal: new link is already active and stored
    }
  }

  return syncedInfo
}
