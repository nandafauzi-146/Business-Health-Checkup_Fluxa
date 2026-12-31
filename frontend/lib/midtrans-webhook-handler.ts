import { NextResponse } from 'next/server'
import {
  fetchMidtransTransactionStatus,
  getMidtransConfig,
  isPartialDisputeStatus,
  mapMidtransStatus,
  parseMidtransTimestamp,
  verifyMidtransSignature,
  verifyMidtransTransactionMatch,
} from '@/lib/midtrans'
import { getSupabaseAdminClient } from '@backend/index'
import { applySubscriptionPayment } from '@/lib/subscription-payment-sync'

type MidtransNotification = {
  order_id?: unknown
  status_code?: unknown
  gross_amount?: unknown
  signature_key?: unknown
  transaction_id?: unknown
  transaction_status?: unknown
  fraud_status?: unknown
  transaction_time?: unknown
}

export async function handleMidtransWebhookNotification(request: Request, endpointLabel: string) {
  try {
    const contentLengthHeader = request.headers.get('content-length')
    if (contentLengthHeader) {
      const declaredLength = Number.parseInt(contentLengthHeader, 10)
      if (Number.isFinite(declaredLength) && declaredLength > 32_768) {
        return NextResponse.json({ error: 'Notifikasi terlalu besar.' }, { status: 413 })
      }
    }

    const text = await request.text()
    if (text.length > 32_768) {
      return NextResponse.json({ error: 'Notifikasi terlalu besar.' }, { status: 413 })
    }

    let notification: MidtransNotification
    try {
      const parsed: unknown = JSON.parse(text)
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return NextResponse.json({ error: 'Format notifikasi tidak valid.' }, { status: 400 })
      }
      notification = parsed as MidtransNotification
    } catch {
      return NextResponse.json({ error: 'Format notifikasi tidak valid.' }, { status: 400 })
    }

    const config = getMidtransConfig()

    const orderId = typeof notification.order_id === 'string' ? notification.order_id : ''
    const statusCode = typeof notification.status_code === 'string' ? notification.status_code : ''
    const grossAmount = typeof notification.gross_amount === 'string' ? notification.gross_amount : ''
    const signatureKey = typeof notification.signature_key === 'string' ? notification.signature_key : ''

    if (!verifyMidtransSignature(orderId, statusCode, grossAmount, config.serverKey, signatureKey)) {
      return NextResponse.json({ error: 'Signature notifikasi tidak valid.' }, { status: 401 })
    }

    if (!orderId || !/^FLX-[0-9a-zA-Z_-]+$/i.test(orderId)) {
      return NextResponse.json({ error: 'Order ID tidak valid.' }, { status: 400 })
    }

    const admin = getSupabaseAdminClient()
    const { data: payment, error: paymentError } = await admin
      .from('subscription_payments')
      .select('id, order_id, amount, status')
      .eq('order_id', orderId)
      .maybeSingle()
    if (paymentError) throw paymentError
    if (!payment) return NextResponse.json({ error: 'Transaksi tidak ditemukan.' }, { status: 404 })

    // Only short-circuit early if payment is already in its final refunded state.
    // Paid ('success') payments must still allow authoritative refund webhooks through.
    if (payment.status === 'refunded') {
      return NextResponse.json({ received: true, alreadyProcessed: true })
    }

    const midtransRes = await fetchMidtransTransactionStatus(orderId, config)
    if (!midtransRes.ok || !midtransRes.data) {
      console.error('Unable to verify Midtrans transaction status.', { status: midtransRes.status, orderId })
      return NextResponse.json({ error: 'Status transaksi belum dapat diverifikasi.' }, { status: 502 })
    }

    const result = midtransRes.data
    if (!verifyMidtransTransactionMatch(result, payment)) {
      return NextResponse.json({ error: 'Detail transaksi tidak cocok.' }, { status: 400 })
    }

    if (isPartialDisputeStatus(result.transaction_status)) {
      console.warn('Partial refund/chargeback dispute received from Midtrans:', {
        orderId,
        transactionStatus: result.transaction_status,
        transactionId: result.transaction_id ?? null,
      })
      const { error: disputeAuditErr } = await admin.from('audit_logs').insert({
        action: 'MIDTRANS_PARTIAL_DISPUTE_ALERT',
        table_name: 'subscription_payments',
        record_id: payment.id,
        old_data: { status: payment.status },
        new_data: {
          order_id: orderId,
          transaction_status: result.transaction_status,
          transaction_id: typeof result.transaction_id === 'string' ? result.transaction_id : null,
          endpoint: endpointLabel,
        },
      })
      if (disputeAuditErr) {
        console.error('Failed to write MIDTRANS_PARTIAL_DISPUTE_ALERT audit log:', disputeAuditErr)
      }
      return NextResponse.json({ received: true, manualReviewRequired: true })
    }

    const status = mapMidtransStatus(result.transaction_status, result.fraud_status)
    if (!status) {
      return NextResponse.json({ error: 'Status Midtrans belum didukung.' }, { status: 400 })
    }

    if (payment.status === 'success' && status !== 'refunded') {
      return NextResponse.json({ received: true, alreadyProcessed: true, status: payment.status })
    }

    const applyResult = await applySubscriptionPayment(admin, {
      orderId,
      status,
      transactionId: typeof result.transaction_id === 'string' ? result.transaction_id : null,
      paidAt: parseMidtransTimestamp(result.transaction_time),
    })

    if (!applyResult.success) {
      console.error('applySubscriptionPayment failed in webhook:', applyResult.error, { orderId, status })
      return NextResponse.json({ error: 'Status pembayaran gagal diterapkan.' }, { status: 500 })
    }

    const { error: auditErr } = await admin.from('audit_logs').insert({
      action: 'MIDTRANS_WEBHOOK_PROCESSED',
      table_name: 'subscription_payments',
      record_id: payment.id,
      old_data: { status: payment.status },
      new_data: {
        status,
        order_id: orderId,
        transaction_id: typeof result.transaction_id === 'string' ? result.transaction_id : null,
        payment_type: typeof result.payment_type === 'string' ? result.payment_type : 'unknown',
        fraud_status: typeof result.fraud_status === 'string' ? result.fraud_status : null,
        endpoint: endpointLabel,
      },
    })
    if (auditErr) {
      console.error('Audit log for midtrans webhook failed (non-fatal):', auditErr)
    }

    return NextResponse.json({ received: true, status })
  } catch (error) {
    console.error('Unable to process Midtrans notification.', error)
    return NextResponse.json({ error: 'Notifikasi pembayaran belum dapat diproses.' }, { status: 500 })
  }
}
