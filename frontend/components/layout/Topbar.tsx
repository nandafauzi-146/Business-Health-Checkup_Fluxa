'use client'

import {
  Bell, Search, Moon, Sun, RotateCcw, Package, Tag, Clock,
  Activity, TrendingUp, ShieldAlert, CheckCheck, X, ChevronRight,
  Receipt, CreditCard, Sparkles, Check, HelpCircle
} from 'lucide-react'
import { useState, useEffect, useRef, useMemo, useDeferredValue } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useResolvedRoute } from '@/components/providers/ResolvedRouteProvider'
import { secureGetItem, secureSetItem } from '@/lib/secure-storage'
import { useTheme } from '@/components/layout/ThemeProvider'
import { menuByRole } from '@/components/layout/role-navigation'
import { createClient } from '@/lib/supabase/client'
import { fetchActivePromotions } from '@/lib/active-promotions'
import { useRefundRequests } from '@/lib/hooks/use-refund-requests'

export interface NotificationItem {
  id: string
  title: string
  message: string
  time: string
  type: 'promo' | 'shift' | 'refund' | 'stok' | 'checkup' | 'finansial' | 'audit' | 'biaya' | 'kasbon'
  badge: string
  badgeColor: string
  badgeBg: string
  link: string
  actionLabel: string
  read: boolean
  isReport: boolean
  timestamp?: string
}

interface ActivePromotion {
  id: string
  code: string
  name: string
  type: 'percentage' | 'fixed'
  value: number
  min_purchase: number
  max_discount: number | null
  created_at: string
  updated_at: string
}

interface TopbarProps {
  title?: string
  subtitle?: string
  actions?: React.ReactNode
  role?: 'kasir' | 'admin' | 'owner' | 'super_admin'
  accessLocked?: boolean
}

function getDefaultNotifications(_role: 'kasir' | 'admin' | 'owner' | 'super_admin'): NotificationItem[] {
  return []
}

function formatRelativeTime(timestamp?: string) {
  if (!timestamp) return 'Waktu tidak tersedia'
  const elapsed = Math.max(0, Date.now() - new Date(timestamp).getTime())
  const minutes = Math.floor(elapsed / 60_000)
  if (minutes < 1) return 'Baru saja'
  if (minutes < 60) return `${minutes} mnt lalu`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours} jam lalu`
  const days = Math.floor(hours / 24)
  return `${days} hari lalu`
}

function describePromotion(promotion: ActivePromotion) {
  const discount = promotion.type === 'percentage'
    ? `${promotion.value}%${promotion.max_discount ? ` (maks. Rp${new Intl.NumberFormat('id-ID').format(promotion.max_discount)})` : ''}`
    : `Rp${new Intl.NumberFormat('id-ID').format(promotion.value)}`
  const minimum = promotion.min_purchase > 0
    ? `, min. belanja Rp${new Intl.NumberFormat('id-ID').format(promotion.min_purchase)}`
    : ''
  return `${promotion.name} (${promotion.code}): ${discount}${minimum}`
}

export default function Topbar({ title, subtitle, actions, role, accessLocked = false }: TopbarProps) {
  const { pathname, setOptimisticPath } = useResolvedRoute()
  const router = useRouter()
  const [notifOpen, setNotifOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const deferredSearchQuery = useDeferredValue(searchQuery)
  const [searchOpen, setSearchOpen] = useState(false)
  const [activeSearchIndex, setActiveSearchIndex] = useState(-1)
  const [activeFilter, setActiveFilter] = useState<'all' | 'unread' | 'reports'>('all')
  const [mounted, setMounted] = useState(false)
  const [userId, setUserId] = useState<string | null>(null)
  const [notifications, setNotifications] = useState<NotificationItem[]>([])
  const notifRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLDivElement>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)
  const { isDark, setPreference } = useTheme()

  // Tentukan role efektif
  const effectiveRole: 'kasir' | 'admin' | 'owner' | 'super_admin' = useMemo(() => {
    if (role) return role
    if (pathname?.startsWith('/super-admin')) return 'super_admin'
    if (pathname?.startsWith('/owner')) return 'owner'
    if (pathname?.startsWith('/admin')) return 'admin'
    return 'kasir'
  }, [role, pathname])

  const notifLogicalKey = userId
    ? `notifications_${effectiveRole}:${userId}`
    : null
  const notifLegacyKey = userId
    ? `fluxa_notifications_${effectiveRole}:${userId}`
    : undefined

  useEffect(() => {
    let active = true
    const supabase = createClient()
    void supabase.auth.getUser().then(({ data }) => {
      if (active) setUserId(data.user?.id ?? null)
    })
    return () => { active = false }
  }, [])

  const { data: refundRequestsData, error: refundRequestsError } = useRefundRequests(effectiveRole === 'admin' && !accessLocked)
  const isDashboardPage = pathname === '/admin' || pathname === '/owner' || pathname === '/kasir' || pathname === '/super-admin'
  const isSearchPending = searchQuery !== deferredSearchQuery
  const searchableMenuItems = useMemo(
    () => menuByRole[effectiveRole].flatMap(group =>
      group.items.flatMap(item =>
        item.children && item.children.length > 0
          ? item.children.map(child => ({ label: child.label, href: child.href, group: `${group.label} · ${item.label}` }))
          : [{ label: item.label, href: item.href, group: group.label }]
      )
    ),
    [effectiveRole]
  )
  const filteredSearchItems = useMemo(() => {
    const query = deferredSearchQuery.trim().toLocaleLowerCase('id-ID')
    if (!query) return []
    return searchableMenuItems.filter(item =>
      `${item.label} ${item.group}`.toLocaleLowerCase('id-ID').includes(query)
    )
  }, [deferredSearchQuery, searchableMenuItems])

  const navigateToSearchResult = (href: string) => {
    setSearchOpen(false)
    setSearchQuery('')
    setActiveSearchIndex(-1)
    setOptimisticPath(href)
    router.push(href)
  }

  const handleSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Escape') {
      setSearchOpen(false)
      setActiveSearchIndex(-1)
    } else if (event.key === 'ArrowDown' && !isSearchPending && filteredSearchItems.length > 0) {
      event.preventDefault()
      setSearchOpen(true)
      setActiveSearchIndex(index => (index + 1) % filteredSearchItems.length)
    } else if (event.key === 'ArrowUp' && !isSearchPending && filteredSearchItems.length > 0) {
      event.preventDefault()
      setSearchOpen(true)
      setActiveSearchIndex(index => index <= 0 ? filteredSearchItems.length - 1 : index - 1)
    } else if (event.key === 'Enter' && searchOpen && !isSearchPending && filteredSearchItems.length > 0) {
      event.preventDefault()
      const selected = filteredSearchItems[activeSearchIndex >= 0 ? activeSearchIndex : 0]
      navigateToSearchResult(selected.href)
    }
  }

  // Close popovers when clicking outside.
  useEffect(() => {
    setMounted(true)
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as Node
      if (notifRef.current && !notifRef.current.contains(target)) setNotifOpen(false)
      if (searchRef.current && !searchRef.current.contains(target)) setSearchOpen(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Muat notifikasi sesuai role & akun pengguna yang aktif (terenkripsi AES-256-GCM)
  useEffect(() => {
    const defaults = getDefaultNotifications(effectiveRole)
    if (!notifLogicalKey) {
      setNotifications(defaults)
      return
    }
    let active = true
    void secureGetItem<NotificationItem[]>('local', notifLogicalKey, {
      scope: 'sec',
      legacyKey: notifLegacyKey,
    }).then((storedNotifications) => {
      if (!active) return
      if (Array.isArray(storedNotifications)) {
        const cleanedNotifications = storedNotifications.filter(item => !item.id.startsWith('notif-'))
        setNotifications(cleanedNotifications)
        if (cleanedNotifications.length !== storedNotifications.length) {
          void secureSetItem('local', notifLogicalKey, cleanedNotifications, 'sec', notifLegacyKey)
        }
      } else {
        setNotifications(defaults)
      }
    })

    return () => { active = false }
  }, [effectiveRole, notifLogicalKey, notifLegacyKey])

  useEffect(() => {
    if (effectiveRole !== 'admin' || !refundRequestsData) return

    // Reconcile fetched requests while preserving notification read state.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setNotifications(previous => {
      const existingById = new Map(previous.map(notification => [notification.id, notification]))
      const pendingNotifications: NotificationItem[] = refundRequestsData.requests
        .filter(request => request.status === 'pending')
        .map(request => {
          const id = `refund-request-${request.id}`
          const existing = existingById.get(id)
          const invoice = request.sale?.invoice_number || 'Transaksi'
          const amount = typeof request.sale?.final_amount === 'number'
            ? ` (Rp${new Intl.NumberFormat('id-ID').format(request.sale.final_amount)})`
            : ''
          return {
            id,
            title: 'Pengajuan Refund Menunggu Persetujuan',
            message: `${request.requester?.full_name || 'Kasir'} mengajukan refund ${invoice}${amount}. Alasan: ${request.reason || 'Tidak dicantumkan'}.`,
            time: formatRelativeTime(request.created_at),
            timestamp: request.created_at,
            type: 'refund',
            badge: 'Perlu Persetujuan',
            badgeColor: 'var(--bad)',
            badgeBg: 'var(--bads)',
            link: '/admin/transaksi',
            actionLabel: 'Tinjau Pengajuan',
            read: existing?.read ?? false,
            isReport: true,
          }
        })
      const retained = previous.filter(notification => notification.type !== 'refund')
      const updated = [...pendingNotifications, ...retained]
      if (notifLogicalKey) {
        void secureSetItem('local', notifLogicalKey, updated, 'sec', notifLegacyKey)
      }
      return updated
    })
  }, [effectiveRole, refundRequestsData, notifLogicalKey, notifLegacyKey])

  useEffect(() => {
    if (refundRequestsError) {
      console.error('Could not refresh admin refund notifications:', refundRequestsError)
    }
  }, [refundRequestsError])

  useEffect(() => {
    if (effectiveRole !== 'kasir' || accessLocked) return

    const supabase = createClient()
    let isMounted = true
    let refreshTimer: number | undefined
    let isRefreshing = false

    const refreshPromotionNotification = async () => {
      if (isRefreshing) return
      isRefreshing = true
      try {
        const activePromotions = await fetchActivePromotions(supabase)
        if (!isMounted) return

        window.dispatchEvent(new CustomEvent('fluxa_promotions_updated', { detail: activePromotions }))
        const lastChangedPromotion = [...activePromotions]
          .sort((first, second) => {
            const firstTime = new Date(first.updated_at || first.created_at).getTime()
            const secondTime = new Date(second.updated_at || second.created_at).getTime()
            return secondTime - firstTime
          })[0]
        const signature = activePromotions
          .map(promotion => `${promotion.id}:${promotion.code}:${promotion.name}:${promotion.type}:${promotion.value}:${promotion.min_purchase}:${promotion.max_discount ?? ''}`)
          .sort()
          .join('|')

        setNotifications(previous => {
          const existingNotification = previous.find(notification => notification.id === `promo-active-${signature}`)
          const retained = previous.filter(notification =>
            notification.type !== 'promo' && notification.id !== 'notif-k-1'
          )
          if (activePromotions.length === 0) {
            if (notifLogicalKey) {
              void secureSetItem('local', notifLogicalKey, retained, 'sec', notifLegacyKey)
            }
            return retained
          }

          const newNotification: NotificationItem = {
            id: `promo-active-${signature}`,
            title: 'Voucher & Diskon Aktif di Kasir',
            message: `Promo yang saat ini tersedia di Kasir: ${activePromotions.map(describePromotion).join('; ')}.`,
            time: formatRelativeTime(lastChangedPromotion?.updated_at || lastChangedPromotion?.created_at),
            timestamp: lastChangedPromotion?.updated_at || lastChangedPromotion?.created_at,
            type: 'promo',
            badge: 'Diskon Kasir',
            badgeColor: 'var(--acc)',
            badgeBg: 'var(--accs)',
            link: '/kasir',
            actionLabel: 'Buka POS & Terapkan',
            read: existingNotification?.read ?? false,
            isReport: false,
          }
          const updated = [newNotification, ...retained]
          if (notifLogicalKey) {
            void secureSetItem('local', notifLogicalKey, updated, 'sec', notifLegacyKey)
          }
          return updated
        })
      } catch (error) {
        console.error('Could not synchronize cashier promotions and notifications:', error)
      } finally {
        isRefreshing = false
      }
    }

    const scheduleRefresh = () => {
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      refreshTimer = window.setTimeout(() => void refreshPromotionNotification(), 150)
    }
    const channel = supabase
      .channel('cashier-promotion-notifications')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'promotions' }, scheduleRefresh)
      .subscribe(status => {
        if (status === 'SUBSCRIBED') void refreshPromotionNotification()
      })
    const pollingTimer = window.setInterval(() => void refreshPromotionNotification(), 30_000)
    const handleFocus = () => void refreshPromotionNotification()
    window.addEventListener('focus', handleFocus)
    void refreshPromotionNotification()

    return () => {
      isMounted = false
      if (refreshTimer !== undefined) window.clearTimeout(refreshTimer)
      window.clearInterval(pollingTimer)
      window.removeEventListener('focus', handleFocus)
      void supabase.removeChannel(channel)
    }
  }, [effectiveRole, notifLogicalKey, notifLegacyKey, accessLocked])

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNotifications(previous => previous.map(notification => notification.timestamp
        ? { ...notification, time: formatRelativeTime(notification.timestamp) }
        : notification
      ))
    }, 60_000)
    return () => window.clearInterval(timer)
  }, [])

  // Tandai 1 notifikasi telah dibaca
  const markAsRead = (id: string) => {
    setNotifications(prev => {
      const updated = prev.map(n => n.id === id ? { ...n, read: true } : n)
      if (notifLogicalKey) {
        void secureSetItem('local', notifLogicalKey, updated, 'sec', notifLegacyKey)
      }
      return updated
    })
  }

  // Tandai semua notifikasi telah dibaca
  const markAllAsRead = () => {
    setNotifications(prev => {
      const updated = prev.map(n => ({ ...n, read: true }))
      if (notifLogicalKey) {
        void secureSetItem('local', notifLogicalKey, updated, 'sec', notifLegacyKey)
      }
      return updated
    })
  }

  // Hapus 1 notifikasi
  const deleteNotif = (id: string, e: React.MouseEvent) => {
    e.stopPropagation()
    e.preventDefault()
    setNotifications(prev => {
      const updated = prev.filter(n => n.id !== id)
      if (notifLogicalKey) {
        void secureSetItem('local', notifLogicalKey, updated, 'sec', notifLegacyKey)
      }
      return updated
    })
  }

  const unreadCount = notifications.filter(n => !n.read).length
  const reportCount = notifications.filter(n => n.isReport).length

  // Filter notifikasi berdasarkan tab
  const filteredNotifications = useMemo(() => {
    if (activeFilter === 'unread') return notifications.filter(n => !n.read)
    if (activeFilter === 'reports') return notifications.filter(n => n.isReport)
    return notifications
  }, [notifications, activeFilter])

  // Render icon notifikasi berdasarkan tipe
  const renderNotifIcon = (type: NotificationItem['type']) => {
    switch (type) {
      case 'refund':
        return <RotateCcw size={15} />
      case 'stok':
        return <Package size={15} />
      case 'promo':
        return <Tag size={15} />
      case 'shift':
        return <Clock size={15} />
      case 'checkup':
        return <Activity size={15} />
      case 'finansial':
        return <TrendingUp size={15} />
      case 'audit':
        return <ShieldAlert size={15} />
      case 'biaya':
        return <Receipt size={15} />
      case 'kasbon':
        return <CreditCard size={15} />
      default:
        return <Bell size={15} />
    }
  }

  // Label & warna role
  const roleMeta = {
    kasir: { label: 'KASIR', color: 'var(--acc)', bg: 'var(--accs)', title: 'Pusat Notifikasi Kasir' },
    admin: { label: 'ADMIN', color: 'var(--acc)', bg: 'var(--accs)', title: 'Pusat Notifikasi & Laporan Admin' },
    owner: { label: 'OWNER', color: 'var(--acc)', bg: 'var(--accs)', title: 'Pusat Laporan & Intelijen Bisnis Owner' },
    super_admin: { label: 'SUPER ADMIN', color: 'var(--acc)', bg: 'var(--accs)', title: 'Pusat Notifikasi Super Admin' },
  }[effectiveRole]

  return (
    <div className="topbar">
      {isDashboardPage && (
        <div ref={searchRef} className="dashboard-search-wrap" data-tour="topbar-search">
          <div className="search-pill">
            <Search size={17} aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              role="combobox"
              aria-label="Cari menu dashboard"
              aria-autocomplete="list"
              aria-haspopup="listbox"
              aria-expanded={searchOpen}
              aria-controls="dashboard-search-results"
              aria-activedescendant={
                searchOpen && activeSearchIndex >= 0
                  ? `dashboard-search-option-${activeSearchIndex}`
                  : undefined
              }
              placeholder="Cari menu..."
              value={searchQuery}
              onFocus={() => setSearchOpen(true)}
              onChange={event => {
                setSearchQuery(event.target.value)
                setSearchOpen(true)
                setActiveSearchIndex(-1)
              }}
              onKeyDown={handleSearchKeyDown}
            />
            {searchQuery && (
              <button
                type="button"
                className="dashboard-search-clear"
                aria-label="Hapus pencarian"
                onClick={() => {
                  setSearchQuery('')
                  setActiveSearchIndex(-1)
                  setSearchOpen(true)
                  searchInputRef.current?.focus()
                }}
              >
                <X size={15} />
              </button>
            )}
          </div>
          {searchOpen && (
            <div
              id="dashboard-search-results"
              className="dashboard-search-results"
              role="listbox"
              aria-label="Hasil pencarian menu"
            >
              {isSearchPending ? (
                <p className="dashboard-search-empty" role="status">Mencari menu...</p>
              ) : searchQuery.trim() ? (
                filteredSearchItems.length > 0 ? (
                  filteredSearchItems.map((item, index) => (
                    <button
                      key={item.href}
                      id={`dashboard-search-option-${index}`}
                      type="button"
                      role="option"
                      aria-selected={activeSearchIndex === index}
                      className={`dashboard-search-result${activeSearchIndex === index ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveSearchIndex(index)}
                      onClick={() => navigateToSearchResult(item.href)}
                    >
                      <span>
                        <strong>{item.label}</strong>
                        <small>{item.group}</small>
                      </span>
                      <ChevronRight size={16} aria-hidden="true" />
                    </button>
                  ))
                ) : (
                  <p className="dashboard-search-empty" role="status">Menu tidak ditemukan.</p>
                )
              ) : (
                <p className="dashboard-search-empty">Ketik nama menu untuk mencari.</p>
              )}
            </div>
          )}
        </div>
      )}

      {/* Right side */}
      <div className="topbar-actions">
        {effectiveRole !== 'super_admin' && (
          <button
            type="button"
            className="icon-btn"
            id="tour-replay-btn"
            data-tour="topbar-tour-btn"
            aria-label="Panduan interaktif dashboard"
            title="Panduan Interaktif"
            onClick={() => {
              if (pathname === `/${effectiveRole}`) {
                window.dispatchEvent(new CustomEvent('fluxa_start_onboarding_tour'))
              } else {
                router.push(`/${effectiveRole}?tour=1`)
              }
            }}
          >
            <HelpCircle size={15} />
          </button>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={() => setPreference(isDark ? 'light' : 'dark')}
          aria-label={`Beralih ke ${isDark ? 'Light' : 'Dark'} Mode`}
          aria-pressed={isDark}
          id="theme-toggle"
          title={`Beralih ke ${isDark ? 'Light' : 'Dark'} Mode`}
        >
          {isDark ? <Moon size={15} /> : <Sun size={15} />}
        </button>

        {/* Notifikasi Lonceng */}
        <div ref={notifRef} style={{ position: 'relative' }}>
          <button
            className="icon-btn"
            onClick={() => setNotifOpen(!notifOpen)}
            aria-label="Notifikasi"
            id="notif-btn"
            data-tour="topbar-notif"
            style={{ position: 'relative' }}
            title={roleMeta.title}
          >
            <Bell size={16} />
            {mounted && unreadCount > 0 && (
              <span
                style={{
                  position: 'absolute',
                  top: 2,
                  right: 2,
                  minWidth: 16,
                  height: 16,
                  padding: '0 4px',
                  background: 'var(--bad)',
                  color: '#fff',
                  borderRadius: 10,
                  fontSize: 10,
                  fontWeight: 700,
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  border: '1.5px solid var(--panel)',
                  boxShadow: '0 0 6px rgba(239, 68, 68, 0.4)'
                }}
              >
                {unreadCount}
              </span>
            )}
          </button>

          {/* Dropdown Notifikasi & Laporan */}
          {notifOpen && (
            <div className="notif-dropdown">
              {/* Header Dropdown */}
              <div className="notif-dropdown-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <div style={{ fontWeight: 700, fontSize: 13.5, color: 'var(--ink)' }}>
                    Pusat Notifikasi & Laporan
                  </div>
                  <span
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      padding: '2px 7px',
                      borderRadius: 6,
                      background: roleMeta.bg,
                      color: roleMeta.color,
                      border: `1px solid ${roleMeta.color}30`,
                      letterSpacing: '0.4px',
                    }}
                  >
                    {roleMeta.label}
                  </span>
                </div>

                {unreadCount > 0 && (
                  <button
                    onClick={markAllAsRead}
                    style={{
                      background: 'none',
                      border: 'none',
                      color: 'var(--acc)',
                      fontSize: 11.5,
                      fontWeight: 600,
                      cursor: 'pointer',
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 4,
                      padding: '2px 6px',
                      borderRadius: 4,
                    }}
                    title="Tandai semua telah dibaca"
                  >
                    <CheckCheck size={13} />
                    <span>Tandai Dibaca</span>
                  </button>
                )}
              </div>

              {/* Filter Tabs */}
              <div
                style={{
                  display: 'flex',
                  padding: '8px 12px',
                  gap: 6,
                  borderBottom: '1px solid var(--line)',
                  background: 'var(--bg)',
                }}
              >
                <button
                  onClick={() => setActiveFilter('all')}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 8,
                    fontSize: 11.5,
                    fontWeight: activeFilter === 'all' ? 700 : 500,
                    border: 'none',
                    cursor: 'pointer',
                    background: activeFilter === 'all' ? 'var(--panel)' : 'transparent',
                    color: activeFilter === 'all' ? 'var(--ink)' : 'var(--mute)',
                    boxShadow: activeFilter === 'all' ? '0 1px 4px rgba(0,0,0,0.06)' : 'none',
                    transition: 'all 0.15s ease',
                  }}
                >
                  Semua ({notifications.length})
                </button>
                <button
                  onClick={() => setActiveFilter('unread')}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 8,
                    fontSize: 11.5,
                    fontWeight: activeFilter === 'unread' ? 700 : 500,
                    border: 'none',
                    cursor: 'pointer',
                    background: activeFilter === 'unread' ? 'var(--panel)' : 'transparent',
                    color: activeFilter === 'unread' ? 'var(--bad)' : 'var(--mute)',
                    boxShadow: activeFilter === 'unread' ? '0 1px 4px rgba(0,0,0,0.06)' : 'none',
                    transition: 'all 0.15s ease',
                  }}
                >
                  Belum Dibaca ({unreadCount})
                </button>
                <button
                  onClick={() => setActiveFilter('reports')}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 8,
                    fontSize: 11.5,
                    fontWeight: activeFilter === 'reports' ? 700 : 500,
                    border: 'none',
                    cursor: 'pointer',
                    background: activeFilter === 'reports' ? 'var(--panel)' : 'transparent',
                    color: activeFilter === 'reports' ? 'var(--acc)' : 'var(--mute)',
                    boxShadow: activeFilter === 'reports' ? '0 1px 4px rgba(0,0,0,0.06)' : 'none',
                    transition: 'all 0.15s ease',
                  }}
                >
                  Laporan ({reportCount})
                </button>
              </div>

              {/* List Notifikasi */}
              <div
                style={{
                  maxHeight: 390,
                  overflowY: 'auto',
                  padding: '10px',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: 8,
                }}
              >
                {filteredNotifications.length === 0 ? (
                  <div
                    style={{
                      padding: '36px 16px',
                      textAlign: 'center',
                      color: 'var(--mute)',
                      fontSize: 12.5,
                    }}
                  >
                    <Bell size={22} style={{ marginBottom: 6 }} aria-hidden="true" />
                    <div style={{ fontWeight: 600 }}>Tidak ada notifikasi</div>
                    <div style={{ fontSize: 11.5, opacity: 0.8, marginTop: 2 }}>
                      Semua laporan dan aktivitas telah ditinjau.
                    </div>
                  </div>
                ) : (
                  filteredNotifications.map(n => (
                    <div
                      key={n.id}
                      onClick={() => markAsRead(n.id)}
                      style={{
                        padding: '10px 12px',
                        borderRadius: 12,
                        background: n.read ? 'var(--panel)' : 'var(--bg)',
                        border: `1px solid ${n.read ? 'var(--line)' : 'var(--line)'}`,
                        borderLeft: n.read ? '1px solid var(--line)' : `3.5px solid ${n.badgeColor}`,
                        display: 'flex',
                        flexDirection: 'column',
                        gap: 6,
                        transition: 'all 0.15s ease',
                        position: 'relative',
                        cursor: 'pointer',
                      }}
                    >
                      {/* Baris Atas: Icon + Judul + Waktu + Hapus */}
                      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <div
                            style={{
                              width: 28,
                              height: 28,
                              borderRadius: 8,
                              background: n.badgeBg,
                              color: n.badgeColor,
                              display: 'flex',
                              alignItems: 'center',
                              justifyContent: 'center',
                              flexShrink: 0,
                            }}
                          >
                            {renderNotifIcon(n.type)}
                          </div>
                          <div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                              <span
                                style={{
                                  fontSize: 12,
                                  fontWeight: 700,
                                  color: 'var(--ink)',
                                  lineHeight: 1.3,
                                }}
                              >
                                {n.title}
                              </span>
                              {!n.read && (
                                <span
                                  style={{
                                    width: 6,
                                    height: 6,
                                    borderRadius: '50%',
                                    background: 'var(--bad)',
                                    display: 'inline-block',
                                    flexShrink: 0,
                                  }}
                                />
                              )}
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 2 }}>
                              <span
                                style={{
                                  fontSize: 10,
                                  fontWeight: 600,
                                  color: n.badgeColor,
                                  background: n.badgeBg,
                                  padding: '1px 5px',
                                  borderRadius: 4,
                                }}
                              >
                                {n.badge}
                              </span>
                              <span style={{ fontSize: 10.5, color: 'var(--mute)' }}>
                                • {n.time}
                              </span>
                            </div>
                          </div>
                        </div>

                        {/* Tombol Hapus */}
                        <button
                          onClick={(e) => deleteNotif(n.id, e)}
                          style={{
                            background: 'none',
                            border: 'none',
                            cursor: 'pointer',
                            color: 'var(--mute)',
                            padding: 2,
                            borderRadius: 4,
                            display: 'flex',
                          }}
                          title="Hapus notifikasi"
                        >
                          <X size={13} />
                        </button>
                      </div>

                      {/* Pesan Notifikasi */}
                      <p
                        style={{
                          fontSize: 11.5,
                          color: 'var(--ink)',
                          margin: '2px 0 4px 0',
                          lineHeight: 1.45,
                          opacity: n.read ? 0.75 : 0.95,
                        }}
                      >
                        {n.message}
                      </p>

                      {/* Tombol Tindakan Cepat */}
                      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 2 }}>
                        <Link
                          href={n.link}
                          onClick={() => {
                            markAsRead(n.id)
                            setNotifOpen(false)
                          }}
                          style={{
                            fontSize: 11,
                            fontWeight: 600,
                            color: 'var(--acc)',
                            textDecoration: 'none',
                            display: 'inline-flex',
                            alignItems: 'center',
                            gap: 3,
                            padding: '3px 8px',
                            borderRadius: 6,
                            background: 'var(--accs)',
                          }}
                        >
                          <span>{n.actionLabel}</span>
                          <ChevronRight size={11} />
                        </Link>
                      </div>
                    </div>
                  ))
                )}
              </div>

              {/* Footer info role */}
              <div
                style={{
                  padding: '9px 14px',
                  background: 'var(--panel)',
                  borderTop: '1px solid var(--line)',
                  fontSize: 11,
                  color: 'var(--mute)',
                  display: 'flex',
                  justifyContent: 'space-between',
                  alignItems: 'center',
                }}
              >
                <span>Notifikasi terhubung sistem real-time Fluxa POS</span>
                <span style={{ fontWeight: 600, color: roleMeta.color }}>● Role {roleMeta.label}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Page title (shown in mobile-friendly topbar) */}
      {(title || actions) && (
        <div style={{ display: 'none' }}>{title}</div>
      )}
    </div>
  )
}

export function PageHeader({ title, subtitle, actions }: TopbarProps) {
  return (
    <div className="page-header">
      <div>
        <h1>{title}</h1>
        {subtitle && <p>{subtitle}</p>}
      </div>
      {actions && <div className="page-header-actions">{actions}</div>}
    </div>
  )
}
