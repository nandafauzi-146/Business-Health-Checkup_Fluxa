'use client'

import { useEffect, useRef } from 'react'
import { useTheme } from '@/components/layout/ThemeProvider'
import styles from './auth.module.css'

interface TurnstileRenderOptions {
  sitekey: string
  action?: string
  theme?: 'light' | 'dark' | 'auto'
  size?: 'normal' | 'compact' | 'flexible'
  language?: string
  callback?: (token: string) => void
  'expired-callback'?: () => void
  'error-callback'?: () => void
}

interface TurnstileApi {
  render: (container: HTMLElement, options: TurnstileRenderOptions) => string
  reset: (widgetId?: string) => void
  remove: (widgetId?: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

const TURNSTILE_SCRIPT_SRC = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
const TURNSTILE_DEV_TEST_SITE_KEY = '1x00000000000000000000AA'

let turnstileScriptPromise: Promise<void> | null = null

function loadTurnstileScript(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve()
  if (window.turnstile) return Promise.resolve()
  if (turnstileScriptPromise) return turnstileScriptPromise

  turnstileScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>(
      `script[src="${TURNSTILE_SCRIPT_SRC}"]`,
    )
    if (existing) {
      if (window.turnstile) {
        resolve()
        return
      }
      existing.addEventListener('load', () => resolve(), { once: true })
      existing.addEventListener('error', () => {
        turnstileScriptPromise = null
        reject(new Error('Gagal memuat skrip Turnstile.'))
      }, { once: true })
      return
    }

    const script = document.createElement('script')
    script.src = TURNSTILE_SCRIPT_SRC
    script.async = true
    script.defer = true
    script.addEventListener('load', () => resolve(), { once: true })
    script.addEventListener('error', () => {
      turnstileScriptPromise = null
      reject(new Error('Gagal memuat skrip Turnstile.'))
    }, { once: true })
    document.head.appendChild(script)
  })

  return turnstileScriptPromise
}

export interface TurnstileWidgetProps {
  action: 'login' | 'register'
  onVerify: (token: string) => void
  onExpire?: () => void
  onError?: () => void
  resetSignal?: number
  disabled?: boolean
}

export default function TurnstileWidget({
  action,
  onVerify,
  onExpire,
  onError,
  resetSignal = 0,
  disabled = false,
}: TurnstileWidgetProps) {
  const { isDark } = useTheme()
  const turnstileTheme: 'light' | 'dark' = isDark ? 'dark' : 'light'
  const containerRef = useRef<HTMLDivElement>(null)
  const widgetIdRef = useRef<string | null>(null)
  const renderedThemeRef = useRef<'light' | 'dark' | null>(null)
  const onVerifyRef = useRef(onVerify)
  const onExpireRef = useRef(onExpire)
  const onErrorRef = useRef(onError)

  useEffect(() => {
    onVerifyRef.current = onVerify
    onExpireRef.current = onExpire
    onErrorRef.current = onError
  }, [onVerify, onExpire, onError])

  const rawSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || ''
  const isTestKey = /^[123]x0{18,}AA$/i.test(rawSiteKey)
  const siteKey = process.env.NODE_ENV === 'production'
    ? (rawSiteKey && !isTestKey ? rawSiteKey : '')
    : (rawSiteKey || TURNSTILE_DEV_TEST_SITE_KEY)

  useEffect(() => {
    if (!siteKey) return
    let active = true

    if (renderedThemeRef.current !== null && renderedThemeRef.current !== turnstileTheme) {
      onExpireRef.current?.()
    }

    void loadTurnstileScript()
      .then(() => {
        if (!active || !containerRef.current || !window.turnstile) return
        if (widgetIdRef.current) {
          try {
            window.turnstile.remove(widgetIdRef.current)
          } catch {
            // ignore removal error
          }
          widgetIdRef.current = null
        }

        renderedThemeRef.current = turnstileTheme
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          action,
          theme: turnstileTheme,
          size: 'flexible',
          language: 'id',
          callback: (token: string) => onVerifyRef.current(token),
          'expired-callback': () => onExpireRef.current?.(),
          'error-callback': () => onErrorRef.current?.(),
        })
      })
      .catch(() => {
        if (active) onErrorRef.current?.()
      })

    return () => {
      active = false
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current)
        } catch {
          // ignore cleanup error
        }
        widgetIdRef.current = null
      }
    }
  }, [siteKey, action, turnstileTheme])

  useEffect(() => {
    if (resetSignal > 0 && widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current)
      } catch {
        // ignore reset error
      }
    }
  }, [resetSignal])

  if (!siteKey) {
    return (
      <p className={`${styles.feedback} ${styles.feedbackError}`} role="status">
        Verifikasi keamanan belum dikonfigurasi. Hubungi administrator.
      </p>
    )
  }

  return (
    <div
      className={styles.turnstileWrap}
      style={{
        opacity: disabled ? 0.65 : 1,
        pointerEvents: disabled ? 'none' : 'auto',
      }}
    >
      <div ref={containerRef} className={styles.turnstileInner} />
    </div>
  )
}
