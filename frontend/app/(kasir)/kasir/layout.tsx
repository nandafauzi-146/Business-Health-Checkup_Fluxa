import { headers } from 'next/headers'
import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import Sidebar from '@/components/layout/Sidebar'
import Topbar from '@/components/layout/Topbar'
import DashboardTour from '@/components/onboarding/DashboardTour'
import UserScopedSWRProvider from '@/components/providers/UserScopedSWRProvider'
import { RouteContextSync } from '@/components/providers/ResolvedRouteProvider'

export default async function KasirLayout({ children }: { children: React.ReactNode }) {
  const headersList = await headers()
  const pathname = headersList.get('x-pathname') || '/kasir'
  const search = headersList.get('x-search') || ''
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()

  if (!user) redirect('/login')

  const { data: profile } = await supabase
    .from('profiles')
    .select('full_name, role, approval_status')
    .eq('id', user.id)
    .single()

  if (!profile || profile.approval_status !== 'approved' || profile.role !== 'kasir') redirect('/login')

  const { data: hasAccess, error: accessError } = await supabase.rpc('is_staff')
  if (accessError) throw new Error('Status akses usaha belum dapat diperiksa.')

  // Cek shift aktif kasir — diteruskan ke Sidebar untuk kontrol tombol logout
  const { data: shifts } = hasAccess
    ? await supabase
        .from('shifts')
        .select('id, initial_cash, opened_at, status')
        .eq('cashier_id', user.id)
        .eq('status', 'open')
        .limit(1)
    : { data: [] }

  const activeShift = shifts?.[0] || null

  return (
    <UserScopedSWRProvider userId={user.id}>
    <RouteContextSync pathname={pathname} search={search} />
    <div className="app-layout" data-role="kasir">
      <Sidebar
        role="kasir"
        userName={profile.full_name || 'Kasir'}
        activeShift={activeShift}
        accessLocked={!hasAccess}
      />
      <div className="main-area">
        <Topbar title="" role="kasir" accessLocked={!hasAccess} />
        <div className="content-area">
          {!hasAccess ? (
            <div style={{ padding: '40px 20px', display: 'flex', justifyContent: 'center' }}>
              <section role="alert" aria-live="assertive" style={{ maxWidth: '520px', width: '100%', textAlign: 'center', background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: '16px', padding: '36px 28px' }}>
                <span style={{ fontSize: '12px', fontWeight: 700, color: 'var(--warn)', letterSpacing: '0.08em', display: 'block', marginBottom: '8px' }}>AKSES KASIR DIJEDA</span>
                <h1 style={{ fontSize: '20px', fontWeight: 800, color: 'var(--ink)', margin: '0 0 12px' }}>Langganan Usaha Belum Aktif</h1>
                <p style={{ fontSize: '14px', lineHeight: 1.6, color: 'var(--mute)', margin: 0 }}>
                  Masa percobaan atau langganan usaha telah berakhir. Hubungi Owner untuk memperpanjang langganan agar operasional kasir dapat dilanjutkan.
                </p>
              </section>
            </div>
          ) : children}
        </div>
      </div>
      <DashboardTour
        userId={user.id}
        role="kasir"
        userName={profile.full_name || 'Kasir'}
        shouldAutoStart={user.user_metadata?.onboarding_tour_pending === true && !user.user_metadata?.onboarding_tour_done_v1}
        accessLocked={!hasAccess}
      />
    </div>
    </UserScopedSWRProvider>
  )
}
