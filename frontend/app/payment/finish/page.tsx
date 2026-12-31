import { RouteContextSync } from '@/components/providers/ResolvedRouteProvider'
import PaymentFinishClient from './PaymentFinishClient'

export default async function PaymentFinishPage({
  searchParams,
}: {
  searchParams: Promise<{
    order_id?: string | string[]
    orderId?: string | string[]
    id?: string | string[]
  }>
}) {
  const params = await searchParams
  const pick = (value?: string | string[]) => (Array.isArray(value) ? value[0] : value) || ''
  const orderId = (pick(params.order_id) || pick(params.orderId) || pick(params.id)).trim()
  const search = orderId ? `?order_id=${encodeURIComponent(orderId)}` : ''

  return (
    <>
      <RouteContextSync pathname="/payment/finish" search={search} />
      <PaymentFinishClient initialOrderId={orderId} />
    </>
  )
}
