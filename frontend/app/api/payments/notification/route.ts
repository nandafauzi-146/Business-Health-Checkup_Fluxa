import { handleMidtransWebhookNotification } from '@/lib/midtrans-webhook-handler'

export async function POST(request: Request) {
  return handleMidtransWebhookNotification(request, '/api/payments/notification')
}
