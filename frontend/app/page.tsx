import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import LandingPage from '@/components/landing/LandingPage'
import { getLandingCMSContent, getPublicSubscriptionPlans } from '@/lib/cms'

export default async function RootPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) {
    const [cmsContent, plans] = await Promise.all([
      getLandingCMSContent(),
      getPublicSubscriptionPlans(),
    ])
    return <LandingPage content={cmsContent} plans={plans} />
  }

  const { data: profile } = await supabase
    .from('profiles')
    .select('role, approval_status, registration_path')
    .eq('id', user.id)
    .single()

  if (
    profile?.role === 'owner' &&
    profile.approval_status === 'pending' &&
    profile.registration_path === 'subscribe'
  ) {
    redirect('/owner/langganan?onboard=1')
  }
  if (profile?.approval_status === 'pending') redirect('/login?status=pending')
  if (profile?.approval_status === 'rejected') redirect('/login?status=rejected')
  if (profile?.role === 'super_admin') redirect('/super-admin')
  if (profile?.role === 'kasir') redirect('/kasir')
  if (profile?.role === 'admin') redirect('/admin')
  if (profile?.role === 'owner') redirect('/owner')

  redirect('/login')
}
