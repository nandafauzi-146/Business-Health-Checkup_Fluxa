import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import SubscriptionPage from '@/features/subscription/SubscriptionPage'

export default async function OwnerSubscriptionRoute({
  searchParams,
}: {
  searchParams: Promise<{ onboard?: string | string[]; planId?: string | string[] }>
}) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    redirect('/login?redirect=/owner/langganan')
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, approval_status, registration_path')
    .eq('id', user.id)
    .maybeSingle()

  // Only owners (approved or pending-subscribe onboarding) may access
  if (profile?.role === 'super_admin') {
    redirect('/super-admin/paket')
  }

  if (profile?.role === 'kasir') {
    redirect('/kasir')
  }

  if (profile?.role === 'admin') {
    redirect('/admin')
  }

  const params = await searchParams
  const onboardVal = Array.isArray(params.onboard) ? params.onboard[0] : params.onboard
  const planIdVal = Array.isArray(params.planId) ? params.planId[0] : params.planId

  // Owner role — render subscription page
  return (
    <SubscriptionPage
      initialOnboard={onboardVal === '1'}
      initialPlanId={typeof planIdVal === 'string' && planIdVal.trim() ? planIdVal.trim() : null}
    />
  )
}
