import type { SupabaseClient } from '@supabase/supabase-js'
import { sendSubscriptionPaymentEmail } from '@/lib/email/subscription-payment'

export interface ApplyPaymentParams {
  orderId: string
  status: 'pending' | 'success' | 'failed' | 'expired' | 'cancelled' | 'refunded' | string
  transactionId?: string | null
  paidAt?: string | null
}

/**
 * Authoritatively applies subscription payment status to database.
 * Attempts Postgres RPC first; falls back gracefully to direct Supabase service-role updates
 * if the RPC function is not found in the database schema cache.
 */
export async function applySubscriptionPayment(
  admin: SupabaseClient,
  params: ApplyPaymentParams
): Promise<{ success: boolean; error?: string }> {
  const { orderId, status, transactionId = null, paidAt = null } = params
  const { data: originalPayment, error: originalPaymentError } = await admin
    .from('subscription_payments')
    .select('id, order_id, owner_id, plan_name, amount, status')
    .eq('order_id', orderId)
    .maybeSingle()

  if (originalPaymentError || !originalPayment) {
    console.error('Payment record not found before applying status:', orderId, originalPaymentError)
    return { success: false, error: 'Tagihan tidak ditemukan.' }
  }

  const sendSuccessEmail = async () => {
    if (status !== 'success' || originalPayment.status === 'success') return

    try {
      const [
        { data: profile, error: profileError },
        { data: subscription, error: subscriptionError },
        { data: confirmedPayment, error: confirmedPaymentError },
      ] = await Promise.all([
        admin.from('profiles')
          .select('full_name, email')
          .eq('id', originalPayment.owner_id)
          .maybeSingle(),
        admin.from('subscriptions')
          .select('current_period_end')
          .eq('owner_id', originalPayment.owner_id)
          .maybeSingle(),
        admin.from('subscription_payments')
          .select('status, paid_at')
          .eq('id', originalPayment.id)
          .maybeSingle(),
      ])

      if (profileError || subscriptionError || confirmedPaymentError) {
        throw profileError || subscriptionError || confirmedPaymentError
      }
      if (confirmedPayment?.status !== 'success') {
        throw new Error('Pembayaran belum tercatat berhasil di database.')
      }
      if (!profile?.email) {
        console.error('Subscription payment succeeded, but the owner has no email address.', {
          paymentId: originalPayment.id,
          ownerId: originalPayment.owner_id,
        })
        return
      }

      await sendSubscriptionPaymentEmail({
        paymentId: originalPayment.id,
        email: profile.email,
        fullName: profile.full_name || 'Pelanggan Fluxa',
        planName: originalPayment.plan_name,
        amount: originalPayment.amount,
        orderId: originalPayment.order_id,
        paidAt: confirmedPayment.paid_at || paidAt || new Date().toISOString(),
        subscriptionEndsAt: subscription?.current_period_end ?? null,
      })
    } catch (emailError) {
      console.error('Subscription payment succeeded, but confirmation email could not be sent.', {
        paymentId: originalPayment.id,
        error: emailError,
      })
    }
  }

  // 1. First, attempt to call the RPC if it exists in Supabase
  try {
    const { error: rpcError } = await admin.rpc('apply_midtrans_subscription_payment', {
      p_order_id: orderId,
      p_status: status,
      p_transaction_id: transactionId,
      p_paid_at: paidAt,
    })

    if (!rpcError) {
      await sendSuccessEmail()
      return { success: true }
    }

    const isMissingRpc = rpcError.code === 'PGRST202' || rpcError.code === '42883'
    if (!isMissingRpc) {
      console.error('RPC apply_midtrans_subscription_payment rejected:', rpcError.code, rpcError.message)
      return { success: false, error: rpcError.message || 'Gagal menerapkan status pembayaran.' }
    }

    console.warn('RPC apply_midtrans_subscription_payment not found, using direct DB sync fallback.')
  } catch (err) {
    console.error('RPC apply_midtrans_subscription_payment threw:', err)
    return { success: false, error: err instanceof Error ? err.message : 'Gagal memproses pembayaran' }
  }

  // 2. Direct database updates via service-role Supabase client
  try {
    const { data: payment, error: pError } = await admin
      .from('subscription_payments')
      .select('id, order_id, owner_id, plan_id, duration_days, amount, status, gateway_transaction_id, paid_at')
      .eq('order_id', orderId)
      .maybeSingle()

    if (pError || !payment) {
      console.error('Payment record not found for orderId:', orderId, pError)
      return { success: false, error: 'Tagihan tidak ditemukan.' }
    }

    if (payment.status === 'refunded') {
      return { success: true }
    }
    if (payment.status === 'success' && status !== 'refunded') {
      return { success: true }
    }
    if (status === 'pending' && ['cancelled', 'expired', 'failed'].includes(payment.status)) {
      return { success: true }
    }

    if (status === 'refunded' && payment.status !== 'success') {
      return { success: false, error: 'Hanya pembayaran yang sudah berhasil dapat di-refund.' }
    }

    // Update subscription_payments record using atomic conditional update
    const nowIso = new Date().toISOString()
    if (status === 'success') {
      const { data: updatedPayment, error: updatePaymentErr } = await admin
        .from('subscription_payments')
        .update({
          status: 'success',
          gateway_transaction_id: transactionId || payment.gateway_transaction_id,
          paid_at: paidAt || nowIso,
          updated_at: nowIso,
        })
        .eq('id', payment.id)
        .not('status', 'in', '(success,refunded)')
        .select('id')
        .maybeSingle()

      if (updatePaymentErr) throw updatePaymentErr
      if (!updatedPayment) {
        return { success: true }
      }
    } else if (status === 'refunded') {
      const { data: updatedPayment, error: updatePaymentErr } = await admin
        .from('subscription_payments')
        .update({
          status: 'refunded',
          gateway_transaction_id: transactionId || payment.gateway_transaction_id,
          updated_at: nowIso,
        })
        .eq('id', payment.id)
        .eq('status', 'success')
        .select('id')
        .maybeSingle()

      if (updatePaymentErr) throw updatePaymentErr
      if (!updatedPayment) {
        return { success: true }
      }
    } else {
      const { error: updatePaymentErr } = await admin
        .from('subscription_payments')
        .update({
          status,
          gateway_transaction_id: transactionId || payment.gateway_transaction_id,
          updated_at: nowIso,
        })
        .eq('id', payment.id)
        .not('status', 'in', '(success,refunded)')

      if (updatePaymentErr) throw updatePaymentErr
    }

    // Insert into webhook events ledger idempotently
    const eventHash = `${orderId}:${status}:${transactionId || ''}`
    const { error: webhookErr } = await admin.from('midtrans_webhook_events').upsert({
      event_hash: eventHash,
      order_id: orderId,
      transaction_status: status,
      transaction_id: transactionId,
    }, { onConflict: 'event_hash' })
    if (webhookErr) {
      console.warn('Unable to record midtrans_webhook_events entry:', webhookErr.message)
    }

    const durationDays = Math.max(1, payment.duration_days || 30)

    if (status === 'refunded') {
      const [{ data: currentSub, error: currentSubErr }, { data: otherPayments, error: otherPayErr }] =
        await Promise.all([
          admin
            .from('subscriptions')
            .select('id, current_period_end')
            .eq('owner_id', payment.owner_id)
            .maybeSingle(),
          admin
            .from('subscription_payments')
            .select('id')
            .eq('owner_id', payment.owner_id)
            .eq('status', 'success')
            .neq('id', payment.id)
            .limit(1),
        ])

      if (currentSubErr) throw currentSubErr
      if (otherPayErr) throw otherPayErr

      if (currentSub) {
        const hasOtherActive = Array.isArray(otherPayments) && otherPayments.length > 0
        const adjustedEndMs = currentSub.current_period_end
          ? new Date(currentSub.current_period_end).getTime() - durationDays * 24 * 60 * 60 * 1000
          : 0

        if (hasOtherActive && adjustedEndMs > Date.now()) {
          const { error: adjustErr } = await admin
            .from('subscriptions')
            .update({
              current_period_end: new Date(adjustedEndMs).toISOString(),
              updated_at: nowIso,
            })
            .eq('owner_id', payment.owner_id)
          if (adjustErr) throw adjustErr
        } else {
          const { error: suspendErr } = await admin
            .from('subscriptions')
            .update({ status: 'suspended', updated_at: nowIso })
            .eq('owner_id', payment.owner_id)
          if (suspendErr) throw suspendErr
        }
      }

      if (payment.amount > 0) {
        const { error: ledgerErr } = await admin.from('platform_ledger_entries').upsert({
          entry_type: 'reversal',
          direction: 'debit',
          amount: payment.amount,
          currency: 'IDR',
          source_type: 'subscription_payment',
          source_id: payment.id,
        }, { onConflict: 'entry_type,source_type,source_id', ignoreDuplicates: true })
        if (ledgerErr) {
          console.error('Failed to record reversal ledger entry:', ledgerErr.message)
        }
      }
      return { success: true }
    }

    if (status !== 'success') {
      return { success: true }
    }

    // === SUCCESS HANDLING ===
    // 1. Always record credit ledger entry idempotently on incoming payment
    if (payment.amount > 0) {
      const { error: ledgerErr } = await admin.from('platform_ledger_entries').upsert({
        entry_type: 'subscription_payment',
        direction: 'credit',
        amount: payment.amount,
        currency: 'IDR',
        source_type: 'subscription_payment',
        source_id: payment.id,
      }, { onConflict: 'entry_type,source_type,source_id', ignoreDuplicates: true })
      if (ledgerErr) {
        console.error('Failed to record subscription_payment ledger entry:', ledgerErr.message)
      }
    }

    // 2. Inspect owner profile before auto-approving or activating subscription
    let { data: ownerProfile, error: ownerProfileErr } = await admin
      .from('profiles')
      .select('id, role, approval_status, registration_path, business_id, trial_ends_at')
      .eq('id', payment.owner_id)
      .maybeSingle()

    if (ownerProfileErr && String(ownerProfileErr.message || '').includes('registration_path')) {
      const fallback = await admin
        .from('profiles')
        .select('id, role, approval_status, business_id, trial_ends_at')
        .eq('id', payment.owner_id)
        .maybeSingle()
      if (fallback.data) {
        ownerProfile = { ...fallback.data, registration_path: null }
        ownerProfileErr = null
      }
    }
    if (ownerProfileErr) throw ownerProfileErr
    if (!ownerProfile || ownerProfile.role !== 'owner') {
      return { success: true }
    }

    if (ownerProfile.approval_status === 'rejected') {
      const { error: auditErr } = await admin.from('audit_logs').insert({
        user_id: null,
        business_id: ownerProfile.business_id ?? null,
        action: 'REJECTED_OWNER_PAYMENT_RECEIVED',
        table_name: 'subscription_payments',
        record_id: payment.id,
        new_data: {
          order_id: payment.order_id,
          owner_id: payment.owner_id,
          amount: payment.amount,
          reason: 'Pembayaran masuk untuk akun yang sudah ditolak; perlu rekonsiliasi/refund manual.',
        },
      })
      if (auditErr) console.error('Failed to insert REJECTED_OWNER_PAYMENT_RECEIVED audit log:', auditErr.message)
      return { success: true }
    }

    if (ownerProfile.approval_status === 'pending') {
      if (ownerProfile.registration_path === 'subscribe') {
        const { error: approveErr } = await admin
          .from('profiles')
          .update({
            approval_status: 'approved',
            approved_at: nowIso,
            reviewed_at: nowIso,
            trial_ends_at: nowIso,
          })
          .eq('id', payment.owner_id)
          .eq('role', 'owner')
          .eq('approval_status', 'pending')
          .eq('registration_path', 'subscribe')
        if (approveErr) throw approveErr
      } else {
        const { error: auditErr } = await admin.from('audit_logs').insert({
          user_id: null,
          business_id: ownerProfile.business_id ?? null,
          action: 'PENDING_TRIAL_PAYMENT_RECEIVED',
          table_name: 'subscription_payments',
          record_id: payment.id,
          new_data: {
            order_id: payment.order_id,
            owner_id: payment.owner_id,
            amount: payment.amount,
          },
        })
        if (auditErr) console.error('Failed to insert PENDING_TRIAL_PAYMENT_RECEIVED audit log:', auditErr.message)
        return { success: true }
      }
    } else if (ownerProfile.approval_status === 'approved') {
      // Do NOT overwrite approved_at / reviewed_at on already-approved owners
      if (ownerProfile.trial_ends_at && new Date(ownerProfile.trial_ends_at).getTime() > Date.now()) {
        const { error: trialErr } = await admin
          .from('profiles')
          .update({ trial_ends_at: nowIso })
          .eq('id', payment.owner_id)
        if (trialErr) throw trialErr
      }
    } else {
      return { success: true }
    }

    // 3. Compute subscription dates
    const { data: currentSub, error: currentSubErr } = await admin
      .from('subscriptions')
      .select('id, current_period_end')
      .eq('owner_id', payment.owner_id)
      .maybeSingle()
    if (currentSubErr) throw currentSubErr

    const now = new Date()
    let nextStart = now
    if (currentSub?.current_period_end) {
      const existingEnd = new Date(currentSub.current_period_end)
      if (existingEnd > now) {
        nextStart = existingEnd
      }
    }
    const nextEnd = new Date(nextStart.getTime() + durationDays * 24 * 60 * 60 * 1000)

    // 4. Upsert subscriptions row
    const subPayload = {
      owner_id: payment.owner_id,
      plan_id: payment.plan_id,
      status: 'active',
      current_period_start: nextStart.toISOString(),
      current_period_end: nextEnd.toISOString(),
      cancel_at_period_end: false,
      updated_at: nowIso,
    }

    const { data: upsertedSub, error: subErr } = await admin
      .from('subscriptions')
      .upsert(subPayload, { onConflict: 'owner_id' })
      .select('id')
      .maybeSingle()

    if (subErr) throw subErr
    if (upsertedSub?.id) {
      const { error: linkErr } = await admin
        .from('subscription_payments')
        .update({ subscription_id: upsertedSub.id })
        .eq('id', payment.id)
      if (linkErr) {
        console.error('Failed to link subscription_id to payment:', linkErr.message)
      }
    }

    await sendSuccessEmail()
    return { success: true }
  } catch (err) {
    console.error('Fatal error in direct subscription payment apply:', err)
    return { success: false, error: err instanceof Error ? err.message : 'Gagal memproses pembayaran' }
  }
}
