'use client'

import { createContext, useCallback, useContext, useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react'
import { createClient } from '@/lib/supabase/client'
import { resetSecureStorageKey, secureGetItem, secureSetItem } from '@/lib/secure-storage'

export type ThemePreference = 'dark' | 'light'

interface ThemeContextValue {
  preference: ThemePreference
  isDark: boolean
  setPreference: (preference: ThemePreference) => void
}

const STORAGE_KEY = 'fluxa-theme'
const THEME_CHANGE_EVENT = 'fluxa-theme-change'
const ThemeContext = createContext<ThemeContextValue | null>(null)
const memoryPreferences = new Map<string, ThemePreference>()
let storageErrorReported = false
let activeUserId: string | null = null
const authListeners = new Set<() => void>()
let stopAuthListener: (() => void) | undefined

function isThemePreference(value: string | null | undefined): value is ThemePreference {
  return value === 'light' || value === 'dark'
}

function purgeLegacyThemeIdentifiers() {
  try {
    window.localStorage.removeItem('fluxa-theme-active-user')
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(`${STORAGE_KEY}:`)) {
        window.localStorage.removeItem(key)
      }
    }
  } catch {
    // ignore storage errors
  }
}

function applyThemePreference(preference: ThemePreference) {
  const isDark = preference === 'dark'
  document.documentElement.dataset.themePreference = preference
  document.documentElement.dataset.theme = preference
  document.documentElement.style.colorScheme = isDark ? 'dark' : 'light'
}

function getPreferenceSnapshot(): ThemePreference {
  if (activeUserId) {
    const inMemory = memoryPreferences.get(activeUserId)
    if (inMemory) return inMemory
  }
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    if (isThemePreference(stored)) return stored
  } catch (error) {
    if (!storageErrorReported) {
      console.error('Unable to read theme preference.', error)
      storageErrorReported = true
    }
  }
  return 'dark'
}

function syncUserThemeFromEncryptedStorage(userId: string) {
  void secureGetItem<string>('local', `theme:${userId}`, {
    scope: 'pref',
    legacyKey: `${STORAGE_KEY}:${userId}`,
  }).then((saved) => {
    if (!isThemePreference(saved)) return
    memoryPreferences.set(userId, saved)
    try {
      window.localStorage.setItem(STORAGE_KEY, saved)
    } catch {
      // ignore storage errors
    }
    applyThemePreference(saved)
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT))
  })
}

function subscribeToAuthUser(onChange: () => void) {
  authListeners.add(onChange)
  if (!stopAuthListener) {
    purgeLegacyThemeIdentifiers()
    const supabase = createClient()
    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      const nextUserId = session?.user.id ?? null
      if (event === 'SIGNED_OUT' || (activeUserId && nextUserId !== activeUserId)) {
        resetSecureStorageKey()
      }
      activeUserId = nextUserId
      purgeLegacyThemeIdentifiers()
      if (activeUserId) {
        syncUserThemeFromEncryptedStorage(activeUserId)
      }
      window.dispatchEvent(new Event(THEME_CHANGE_EVENT))
    })
    stopAuthListener = () => subscription.unsubscribe()
  }
  return () => {
    authListeners.delete(onChange)
    if (authListeners.size === 0) {
      stopAuthListener?.()
      stopAuthListener = undefined
    }
  }
}

function subscribeToPreference(onChange: () => void) {
  window.addEventListener('storage', onChange)
  window.addEventListener(THEME_CHANGE_EVENT, onChange)
  const unsubscribeAuth = subscribeToAuthUser(onChange)
  return () => {
    window.removeEventListener('storage', onChange)
    window.removeEventListener(THEME_CHANGE_EVENT, onChange)
    unsubscribeAuth()
  }
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const preference = useSyncExternalStore(
    subscribeToPreference,
    getPreferenceSnapshot,
    (): ThemePreference => 'dark'
  )
  const isDark = preference === 'dark'

  const setPreference = useCallback((nextPreference: ThemePreference) => {
    applyThemePreference(nextPreference)
    // Simpan hanya nilai anonim 'dark'/'light' agar script beforeInteractive bebas FOUC & tanpa UUID
    try {
      window.localStorage.setItem(STORAGE_KEY, nextPreference)
    } catch (error) {
      console.error('Unable to save theme preference.', error)
    }
    if (activeUserId) {
      memoryPreferences.set(activeUserId, nextPreference)
      void secureSetItem('local', `theme:${activeUserId}`, nextPreference, 'pref', `${STORAGE_KEY}:${activeUserId}`)
    }
    window.dispatchEvent(new Event(THEME_CHANGE_EVENT))
  }, [])

  useEffect(() => {
    applyThemePreference(preference)
  }, [preference])

  const value = useMemo(
    () => ({ preference, isDark, setPreference }),
    [preference, isDark, setPreference]
  )

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
}

export function useTheme() {
  const context = useContext(ThemeContext)
  if (!context) throw new Error('useTheme must be used within ThemeProvider')
  return context
}
