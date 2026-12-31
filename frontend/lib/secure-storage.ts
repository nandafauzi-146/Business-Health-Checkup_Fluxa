/**
 * frontend/lib/secure-storage.ts
 * Browser storage encryption wrapper using Web Crypto API (AES-256-GCM)
 * with SHA-256 opaque storage keys so DevTools never exposes plaintext values,
 * UUIDs, order IDs, or semantic key names.
 *
 * Compatible with browser environments and Node.js 24 native type-stripping.
 */

export type StorageArea = 'local' | 'session'
export type StorageScope = 'sec' | 'pref'

export const SENSITIVE_PREFIX = 'flx_sec_'
export const PREF_PREFIX = 'flx_pref_'
export const CIPHER_PREFIX = 'enc:v1:'

const IV_LENGTH = 12
const STORAGE_AAD_LABEL = 'fluxa-storage-v1'
const FALLBACK_KEY_SALT = ':fluxa-storage-fallback-v1'

const LEGACY_SENSITIVE_LOCAL_PREFIXES = [
  'fluxa_notifications_',
  'fluxa_active_promotions',
  'fluxa-theme-active-user',
  'fluxa-theme:',
] as const

const LEGACY_SENSITIVE_SESSION_PREFIXES = [
  'fluxa_ai_narration_cache:',
  'fluxa_charge_result:',
] as const

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

const hashedKeyCache = new Map<string, string>()
let serverKeyPromise: Promise<CryptoKey | null> | null = null
let fallbackKeyPromise: Promise<CryptoKey> | null = null

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i])
  }
  return btoa(binary)
}

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(b64)
  const buffer = new ArrayBuffer(binary.length)
  const bytes = new Uint8Array(buffer)
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i)
  }
  return bytes
}

function bytesToHex(bytes: Uint8Array): string {
  let hex = ''
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i].toString(16).padStart(2, '0')
  }
  return hex
}

function getStorage(area: StorageArea): Storage | null {
  if (typeof window === 'undefined') return null
  try {
    return area === 'local' ? window.localStorage : window.sessionStorage
  } catch {
    return null
  }
}

export async function hashStorageKey(
  logicalKey: string,
  scope: StorageScope = 'sec'
): Promise<string> {
  const cacheId = `${scope}:${logicalKey}`
  const cached = hashedKeyCache.get(cacheId)
  if (cached) return cached

  const digest = await crypto.subtle.digest(
    'SHA-256',
    encoder.encode(`fluxa-key-v1:${scope}:${logicalKey}`)
  )
  const prefix = scope === 'pref' ? PREF_PREFIX : SENSITIVE_PREFIX
  const hashed = `${prefix}${bytesToHex(new Uint8Array(digest)).slice(0, 24)}`
  hashedKeyCache.set(cacheId, hashed)
  return hashed
}

export async function encryptStorageValue(plaintext: string, key: CryptoKey): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(IV_LENGTH)))
  const additionalData = encoder.encode(STORAGE_AAD_LABEL)
  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    key,
    encoder.encode(plaintext)
  )
  const cipherBytes = new Uint8Array(cipherBuffer)
  const packed = new Uint8Array(IV_LENGTH + cipherBytes.length)
  packed.set(iv, 0)
  packed.set(cipherBytes, IV_LENGTH)
  return `${CIPHER_PREFIX}${bytesToBase64(packed)}`
}

export async function decryptStorageValue(
  raw: string,
  key: CryptoKey,
  options?: { allowLegacyPlaintext?: boolean }
): Promise<string | null> {
  if (typeof raw !== 'string') return null
  if (!raw.startsWith(CIPHER_PREFIX)) {
    return options?.allowLegacyPlaintext ? raw : null
  }

  try {
    const packed = base64ToBytes(raw.slice(CIPHER_PREFIX.length))
    if (packed.length <= IV_LENGTH + 16) return null
    const iv = packed.slice(0, IV_LENGTH)
    const cipherBytes = packed.slice(IV_LENGTH)
    const additionalData = encoder.encode(STORAGE_AAD_LABEL)
    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData },
      key,
      cipherBytes
    )
    return decoder.decode(plainBuffer)
  } catch {
    return null
  }
}

async function getOriginFallbackKey(): Promise<CryptoKey> {
  if (fallbackKeyPromise) return fallbackKeyPromise
  fallbackKeyPromise = (async () => {
    const origin = typeof window !== 'undefined' && window.location?.origin
      ? window.location.origin
      : 'fluxa-local'
    const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`${origin}${FALLBACK_KEY_SALT}`))
    return await crypto.subtle.importKey(
      'raw',
      digest,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    )
  })()
  fallbackKeyPromise.catch(() => {
    fallbackKeyPromise = null
  })
  return fallbackKeyPromise
}

async function fetchServerStorageKey(): Promise<CryptoKey | null> {
  if (typeof window === 'undefined' || typeof fetch !== 'function') return null
  if (serverKeyPromise) return serverKeyPromise

  serverKeyPromise = (async () => {
    try {
      const response = await fetch('/api/internal/storage-key', {
        method: 'GET',
        credentials: 'same-origin',
        cache: 'no-store',
      })
      if (!response.ok) return null
      const data = (await response.json().catch(() => null)) as { key?: string } | null
      if (!data?.key || typeof data.key !== 'string') return null
      const keyBytes = base64ToBytes(data.key)
      if (keyBytes.length !== 32) return null
      return await crypto.subtle.importKey(
        'raw',
        keyBytes,
        { name: 'AES-GCM', length: 256 },
        false,
        ['encrypt', 'decrypt']
      )
    } catch {
      return null
    }
  })()

  // Reset if failed/unauthenticated so subsequent login can fetch the real user key
  serverKeyPromise.then((key) => {
    if (!key) serverKeyPromise = null
  })
  return serverKeyPromise
}

export async function getClientStorageKey(scope: StorageScope = 'sec'): Promise<CryptoKey> {
  const serverKey = await fetchServerStorageKey()
  if (serverKey) return serverKey
  void scope
  return await getOriginFallbackKey()
}

export function resetSecureStorageKey(): void {
  serverKeyPromise = null
}

export async function secureSetItem(
  area: StorageArea,
  logicalKey: string,
  value: unknown,
  scope: StorageScope = 'sec',
  legacyKey?: string
): Promise<string | null> {
  const storage = getStorage(area)
  if (!storage) return null
  try {
    const [hashedKey, cryptoKey] = await Promise.all([
      hashStorageKey(logicalKey, scope),
      getClientStorageKey(scope),
    ])
    const serialized = JSON.stringify(value)
    const encrypted = await encryptStorageValue(serialized, cryptoKey)
    storage.setItem(hashedKey, encrypted)
    if (legacyKey && legacyKey !== hashedKey) {
      storage.removeItem(legacyKey)
    }
    return hashedKey
  } catch {
    return null
  }
}

export async function secureGetItem<T>(
  area: StorageArea,
  logicalKey: string,
  options?: { scope?: StorageScope; legacyKey?: string }
): Promise<T | null> {
  const storage = getStorage(area)
  if (!storage) return null
  const scope = options?.scope ?? 'sec'
  try {
    const [hashedKey, cryptoKey] = await Promise.all([
      hashStorageKey(logicalKey, scope),
      getClientStorageKey(scope),
    ])

    const encrypted = storage.getItem(hashedKey)
    if (encrypted !== null) {
      const plaintext = await decryptStorageValue(encrypted, cryptoKey, {
        allowLegacyPlaintext: false,
      })
      if (plaintext !== null) {
        return JSON.parse(plaintext) as T
      }
      // Fallback check in case entry was written before server key finished loading (e.g. pref on /login)
      const fallbackKey = await getOriginFallbackKey()
      if (fallbackKey !== cryptoKey) {
        const fallbackPlain = await decryptStorageValue(encrypted, fallbackKey, {
          allowLegacyPlaintext: false,
        })
        if (fallbackPlain !== null) {
          const parsed = JSON.parse(fallbackPlain) as T
          // Re-encrypt transparently with the active key
          const reEncrypted = await encryptStorageValue(fallbackPlain, cryptoKey)
          storage.setItem(hashedKey, reEncrypted)
          return parsed
        }
      }
      return null
    }

    if (options?.legacyKey) {
      const legacyRaw = storage.getItem(options.legacyKey)
      if (legacyRaw !== null) {
        let parsed: T
        try {
          parsed = JSON.parse(legacyRaw) as T
        } catch {
          parsed = legacyRaw as unknown as T
        }
        const migrated = await encryptStorageValue(JSON.stringify(parsed), cryptoKey)
        storage.setItem(hashedKey, migrated)
        storage.removeItem(options.legacyKey)
        return parsed
      }
    }

    return null
  } catch {
    return null
  }
}

export async function secureRemoveItem(
  area: StorageArea,
  logicalKey: string,
  options?: { scope?: StorageScope; legacyKey?: string }
): Promise<void> {
  const storage = getStorage(area)
  if (!storage) return
  const scope = options?.scope ?? 'sec'
  try {
    const hashedKey = await hashStorageKey(logicalKey, scope)
    storage.removeItem(hashedKey)
    if (options?.legacyKey) {
      storage.removeItem(options.legacyKey)
    }
  } catch {
    // ignore storage errors
  }
}

export async function decryptStorageEventValue<T>(
  newValue: string | null,
  scope: StorageScope = 'sec'
): Promise<T | null> {
  if (!newValue) return null
  try {
    const cryptoKey = await getClientStorageKey(scope)
    const plaintext = await decryptStorageValue(newValue, cryptoKey, {
      allowLegacyPlaintext: false,
    })
    if (plaintext !== null) return JSON.parse(plaintext) as T
    const fallbackKey = await getOriginFallbackKey()
    if (fallbackKey !== cryptoKey) {
      const fallbackPlain = await decryptStorageValue(newValue, fallbackKey, {
        allowLegacyPlaintext: false,
      })
      if (fallbackPlain !== null) return JSON.parse(fallbackPlain) as T
    }
    return null
  } catch {
    return null
  }
}

export function clearSensitiveSecureStorage(): void {
  if (typeof window === 'undefined') {
    resetSecureStorageKey()
    return
  }

  try {
    for (const key of Object.keys(window.localStorage)) {
      if (
        key.startsWith(SENSITIVE_PREFIX) ||
        LEGACY_SENSITIVE_LOCAL_PREFIXES.some((prefix) => key.startsWith(prefix))
      ) {
        window.localStorage.removeItem(key)
      }
    }
  } catch {
    // ignore storage errors
  }

  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (
        key.startsWith(SENSITIVE_PREFIX) ||
        LEGACY_SENSITIVE_SESSION_PREFIXES.some((prefix) => key.startsWith(prefix))
      ) {
        window.sessionStorage.removeItem(key)
      }
    }
  } catch {
    // ignore storage errors
  }

  resetSecureStorageKey()
}
