import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import Sidebar from '@/components/layout/Sidebar'
import Topbar from '@/components/layout/Topbar'
import DashboardTour from '@/components/onboarding/DashboardTour'
import UserScopedSWRProvider from '@/components/providers/UserScopedSWRProvider'
import { RouteContextSync } from '@/components/providers/ResolvedRouteProvider'

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const headersList = await headers()
  const pathname = headersList.get('x-pathname') || '/admin'
  const search = headersList.get('x-search') || ''
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, role, approval_status')
    .eq('id', user.id)
    .single()

  if (!profile || profile.approval_status !== 'approved' || !['admin', 'owner'].includes(profile.role)) redirect('/login')

  const { data: hasAccess, error: accessError } = await supabase.rpc('is_admin_or_owner')
  if (accessError) throw new Error('Status akses usaha belum dapat diperiksa.')

  return (
    <UserScopedSWRProvider userId={user.id}>
    <RouteContextSync pathname={pathname} search={search} />
    <div className="app-layout" data-role="admin">
      <Sidebar role="admin" userName={profile.full_name || 'Admin'} accessLocked={!hasAccess} />
      <div className="main-area">
        <Topbar title="" role="admin" accessLocked={!hasAccess} />
        <div className="content-area">
          {!hasAccess ? (
            <div style={{ padding: '40px 20px', display: 'flex', justifyContent: 'center' }}>
              <section role="alert" aria-live="assertive" style={{ maxWidth: '520px', width: '100%', textAlign: 'center', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: '16px', padding: '36px 28px' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--warn)', letterSpacing: '0.08em', display: 'block', marginBottom: '8px' }}>AKSES OPERASIONAL DIJEDA</span>
                <h1 style={{ fontSize: '20px', fontWeight: 800, color: 'var(--ink)', margin: '0 0 12px' }}>Masa Percobaan atau Langganan Usaha Berakhir</h1>
                <p style={{ fontSize: '14px', lineHeight: 1.6, color: 'var(--mute)', margin: '0 0 20px' }}>
                  {profile.role === 'owner'
                    ? 'Perpanjang paket langganan usaha Anda untuk membuka kembali seluruh panel operasional.'
                    : 'Hubungi Owner usaha Anda untuk memperpanjang langganan agar akses panel Admin kembali aktif.'}
                </p>
                {profile.role === 'owner' && (
                  <a href="/owner/langganan" className="btn btn-primary" style={{ textDecoration: 'none' }}>
                    Buka Halaman Langganan
                  </a>
                )}
              </section>
            </div>
          ) : children}
        </div>
      </div>
      <DashboardTour
        userId={user.id}
        role="admin"
        userName={profile.full_name || 'Admin'}
        shouldAutoStart={user.user_metadata?.onboarding_tour_pending === true && !user.user_metadata?.onboarding_tour_done_v1}
        accessLocked={!hasAccess}
      />
    </div>
    </UserScopedSWRProvider>
  )
}
