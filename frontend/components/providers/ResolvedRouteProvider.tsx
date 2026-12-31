'use client'

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { usePathname } from 'next/navigation'

interface ResolvedRouteState {
  pathname: string
  search: string
}

interface ResolvedRouteContextValue {
  pathname: string
  search: string
  setOptimisticPath: (href: string) => void
}

const ResolvedRouteContext = createContext<ResolvedRouteContextValue | null>(null)

// Cache of encrypted raw pathname (/s/<token>) -> decrypted { pathname, search }
const resolvedTokenCache = new Map<string, ResolvedRouteState>()

// Listener registry so RouteContextSync can update the active provider immediately
let activeSyncListener: ((rawPath: string, state: ResolvedRouteState) => void) | null = null

export function seedResolvedRoute(rawPath: string, pathname: string, search = ''): void {
  if (!pathname) return
  const normalizedSearch = search && !search.startsWith('?') ? `?${search}` : search
  const state: ResolvedRouteState = { pathname, search: normalizedSearch }
  if (rawPath && rawPath.startsWith('/s/')) {
    resolvedTokenCache.set(rawPath, state)
  }
  activeSyncListener?.(rawPath, state)
}

function splitHref(href: string): ResolvedRouteState {
  const hashIdx = href.indexOf('#')
  const clean = hashIdx >= 0 ? href.slice(0, hashIdx) : href
  const qIdx = clean.indexOf('?')
  if (qIdx >= 0) {
    return { pathname: clean.slice(0, qIdx) || '/', search: clean.slice(qIdx) }
  }
  return { pathname: clean || '/', search: '' }
}

export function ResolvedRouteProvider({ children }: { children: ReactNode }) {
  const rawPathname = usePathname() || '/'
  const isEncrypted = rawPathname.startsWith('/s/')

  const [state, setState] = useState<{
    rawPath: string
    resolved: ResolvedRouteState
  }>(() => {
    if (isEncrypted) {
      const cached = resolvedTokenCache.get(rawPathname)
      if (cached) return { rawPath: rawPathname, resolved: cached }
    }
    return {
      rawPath: rawPathname,
      resolved: { pathname: isEncrypted ? '/' : rawPathname, search: '' },
    }
  })

  const optimisticRef = useRef<ResolvedRouteState | null>(null)

  useEffect(() => {
    const listener = (targetRawPath: string, nextResolved: ResolvedRouteState) => {
      if (targetRawPath.startsWith('/s/')) {
        resolvedTokenCache.set(targetRawPath, nextResolved)
      }
      setState((prev) => {
        if (
          prev.rawPath === targetRawPath &&
          prev.resolved.pathname === nextResolved.pathname &&
          prev.resolved.search === nextResolved.search
        ) {
          return prev
        }
        return { rawPath: targetRawPath, resolved: nextResolved }
      })
    }
    activeSyncListener = listener
    return () => {
      if (activeSyncListener === listener) {
        activeSyncListener = null
      }
    }
  }, [])

  // Resolve encrypted tokens that aren't already cached (e.g., browser back/forward)
  useEffect(() => {
    if (!isEncrypted) {
      optimisticRef.current = null
      setState((prev) => {
        if (prev.rawPath === rawPathname && prev.resolved.pathname === rawPathname && prev.resolved.search === '') {
          return prev
        }
        return { rawPath: rawPathname, resolved: { pathname: rawPathname, search: '' } }
      })
      return
    }

    const cached = resolvedTokenCache.get(rawPathname)
    if (cached) {
      optimisticRef.current = null
      setState((prev) => {
        if (prev.rawPath === rawPathname && prev.resolved.pathname === cached.pathname && prev.resolved.search === cached.search) {
          return prev
        }
        return { rawPath: rawPathname, resolved: cached }
      })
      return
    }

    if (optimisticRef.current) {
      const optimistic = optimisticRef.current
      resolvedTokenCache.set(rawPathname, optimistic)
      setState({ rawPath: rawPathname, resolved: optimistic })
    }

    let cancelled = false
    void fetch('/api/internal/resolve-route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      cache: 'no-store',
      body: JSON.stringify({ path: rawPathname }),
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { pathname?: string; search?: string } | null) => {
        if (cancelled || !data?.pathname) return
        const resolved: ResolvedRouteState = {
          pathname: data.pathname,
          search: typeof data.search === 'string' ? data.search : '',
        }
        resolvedTokenCache.set(rawPathname, resolved)
        optimisticRef.current = null
        setState({ rawPath: rawPathname, resolved })
      })
      .catch(() => {
        // leave current state unchanged on transient network failure
      })

    return () => {
      cancelled = true
    }
  }, [rawPathname, isEncrypted])

  const setOptimisticPath = useCallback((href: string) => {
    if (!href || !href.startsWith('/')) return
    const next = splitHref(href)
    optimisticRef.current = next
    setState((prev) => ({ rawPath: prev.rawPath, resolved: next }))
  }, [])

  const effectiveResolved = useMemo<ResolvedRouteState>(() => {
    if (!isEncrypted) return { pathname: rawPathname, search: '' }
    if (state.rawPath === rawPathname && state.resolved.pathname !== '/') {
      return state.resolved
    }
    const cached = resolvedTokenCache.get(rawPathname)
    if (cached) return cached
    return state.resolved
  }, [isEncrypted, rawPathname, state])

  const value = useMemo<ResolvedRouteContextValue>(
    () => ({
      pathname: effectiveResolved.pathname,
      search: effectiveResolved.search,
      setOptimisticPath,
    }),
    [effectiveResolved.pathname, effectiveResolved.search, setOptimisticPath]
  )

  return (
    <ResolvedRouteContext.Provider value={value}>
      {children}
    </ResolvedRouteContext.Provider>
  )
}

/**
 * Seeds the client ResolvedRouteProvider from Server Component headers (x-pathname / x-search)
 * so SSR and initial hydration know the real decrypted route with zero flash or mismatch.
 */
export function RouteContextSync({
  pathname,
  search = '',
}: {
  pathname: string
  search?: string
}) {
  const rawPathname = usePathname() || '/'
  const normalizedSearch = search && !search.startsWith('?') ? `?${search}` : search

  if (rawPathname.startsWith('/s/') && pathname) {
    resolvedTokenCache.set(rawPathname, { pathname, search: normalizedSearch })
  }

  useEffect(() => {
    if (!pathname) return
    seedResolvedRoute(rawPathname, pathname, normalizedSearch)
  }, [rawPathname, pathname, normalizedSearch])

  return null
}

export function useResolvedRoute(): ResolvedRouteContextValue {
  const context = useContext(ResolvedRouteContext)
  const fallbackPathname = usePathname() || '/'
  if (!context) {
    return {
      pathname: fallbackPathname.startsWith('/s/') ? '/' : fallbackPathname,
      search: '',
      setOptimisticPath: () => {},
    }
  }
  return context
}

export function useResolvedPathname(): string {
  return useResolvedRoute().pathname
}
