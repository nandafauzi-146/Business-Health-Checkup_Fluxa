/**
 * frontend/lib/url-crypto.ts
 * Pure Web Crypto API (AES-256-GCM) utilities for encrypting/decrypting URL bar
 * routes & query parameters (/s/<token>) and deriving per-user browser storage keys.
 *
 * Compatible with Edge Runtime, Next.js Proxy/Middleware, Node.js 20+, and
 * Node native type-stripping (no Node-only imports, no path aliases).
 */

export const ENCRYPTED_ROUTE_PREFIX = '/s/'
const TOKEN_VERSION = 1
const IV_LENGTH = 12
const AUTH_TAG_LENGTH = 16
const MAX_TARGET_LENGTH = 2048
const MAX_TOKEN_LENGTH = 4096
const URL_AAD_LABEL = 'fluxa-url-v1'
const URL_KEY_DOMAIN = 'fluxa-url-key-v1'
const STORAGE_KEY_DOMAIN = 'fluxa-browser-storage-v1'

const ALWAYS_ENCRYPTED_PREFIXES = [
  '/owner',
  '/admin',
  '/kasir',
  '/super-admin',
  '/payment/finish',
  '/langganan',
] as const

const QUERY_ENCRYPTED_PATHS = ['/login', '/register'] as const

const ALLOWED_ENCRYPTED_PREFIXES = [
  ...ALWAYS_ENCRYPTED_PREFIXES,
  ...QUERY_ENCRYPTED_PATHS,
] as const

const encoder = new TextEncoder()
const decoder = new TextDecoder('utf-8', { fatal: true })

const keyCache = new Map<string, Promise<CryptoKey>>()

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

function bytesToBase64Url(bytes: Uint8Array): string {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function base64UrlToBytes(input: string): Uint8Array<ArrayBuffer> | null {
  if (!input || !/^[A-Za-z0-9_-]+$/.test(input)) return null
  const padLen = (4 - (input.length % 4)) % 4
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat(padLen)
  try {
    return base64ToBytes(padded)
  } catch {
    return null
  }
}

function matchesPrefix(pathname: string, prefix: string): boolean {
  return pathname === prefix || pathname.startsWith(`${prefix}/`)
}

function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}

export function isAllowedDecryptedPath(pathname: string): boolean {
  if (!pathname || !pathname.startsWith('/')) return false
  if (pathname.startsWith('//') || pathname.startsWith('/\\')) return false
  if (pathname.includes('\\') || pathname.includes('..')) return false
  if (hasControlChars(pathname)) return false
  if (matchesPrefix(pathname, '/api') || matchesPrefix(pathname, '/auth') || matchesPrefix(pathname, '/s')) {
    return false
  }
  return ALLOWED_ENCRYPTED_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix))
}

export function shouldEncryptIncomingUrl(pathname: string, searchParams: URLSearchParams): boolean {
  if (!pathname || !pathname.startsWith('/')) return false
  if (
    pathname === '/' ||
    pathname === '/syarat-ketentuan' ||
    pathname.startsWith('/s/') ||
    pathname === '/s' ||
    matchesPrefix(pathname, '/api') ||
    matchesPrefix(pathname, '/auth') ||
    matchesPrefix(pathname, '/_next')
  ) {
    return false
  }

  if (ALWAYS_ENCRYPTED_PREFIXES.some((prefix) => matchesPrefix(pathname, prefix))) {
    return true
  }

  if (QUERY_ENCRYPTED_PATHS.includes(pathname as (typeof QUERY_ENCRYPTED_PATHS)[number])) {
    for (const key of searchParams.keys()) {
      if (key !== '_rsc') return true
    }
    return false
  }

  return false
}

export function stripInternalParams(searchParams: URLSearchParams): string {
  const cleaned = new URLSearchParams(searchParams)
  cleaned.delete('_rsc')
  const qs = cleaned.toString()
  return qs ? `?${qs}` : ''
}

export function getUrlEncryptionSecret(overrideSecret?: string): string {
  const resolved =
    overrideSecret?.trim() ||
    (typeof process !== 'undefined' ? process.env?.URL_ENCRYPTION_KEY?.trim() : '') ||
    (typeof process !== 'undefined' ? process.env?.SUPABASE_SERVICE_ROLE_KEY?.trim() : '') ||
    ''
  if (!resolved) {
    throw new Error('URL_ENCRYPTION_KEY (atau SUPABASE_SERVICE_ROLE_KEY) belum dikonfigurasi.')
  }
  return resolved
}

export function deriveAesGcmKey(secret: string, domainLabel: string = URL_KEY_DOMAIN): Promise<CryptoKey> {
  const cacheKey = `${domainLabel}:${secret}`
  const existing = keyCache.get(cacheKey)
  if (existing) return existing

  const derivedPromise = (async () => {
    const hashBuffer = await crypto.subtle.digest('SHA-256', encoder.encode(`${domainLabel}:${secret}`))
    return await crypto.subtle.importKey(
      'raw',
      hashBuffer,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    )
  })()

  keyCache.set(cacheKey, derivedPromise)
  derivedPromise.catch(() => keyCache.delete(cacheKey))
  return derivedPromise
}

export async function encryptUrlPath(targetPathWithSearch: string, overrideSecret?: string): Promise<string> {
  if (!targetPathWithSearch || !targetPathWithSearch.startsWith('/')) {
    throw new Error('Target URL path harus dimulai dengan "/".')
  }
  if (targetPathWithSearch.length > MAX_TARGET_LENGTH) {
    throw new Error('Target URL path terlalu panjang untuk dienkripsi.')
  }
  if (targetPathWithSearch.includes('#') || hasControlChars(targetPathWithSearch)) {
    throw new Error('Target URL path mengandung karakter tidak valid.')
  }

  const queryIndex = targetPathWithSearch.indexOf('?')
  const pathname = queryIndex >= 0 ? targetPathWithSearch.slice(0, queryIndex) : targetPathWithSearch
  if (!isAllowedDecryptedPath(pathname)) {
    throw new Error(`Rute "${pathname}" tidak diizinkan untuk enkripsi URL.`)
  }

  const secret = getUrlEncryptionSecret(overrideSecret)
  const key = await deriveAesGcmKey(secret, URL_KEY_DOMAIN)
  const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(IV_LENGTH)))
  const plaintext = encoder.encode(targetPathWithSearch)
  const additionalData = encoder.encode(URL_AAD_LABEL)

  const cipherBuffer = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData },
    key,
    plaintext
  )
  const cipherBytes = new Uint8Array(cipherBuffer)
  const packed = new Uint8Array(1 + IV_LENGTH + cipherBytes.length)
  packed[0] = TOKEN_VERSION
  packed.set(iv, 1)
  packed.set(cipherBytes, 1 + IV_LENGTH)

  return `${ENCRYPTED_ROUTE_PREFIX}${bytesToBase64Url(packed)}`
}

export interface DecryptedUrlResult {
  pathname: string
  search: string
  fullPath: string
}

export async function decryptUrlToken(
  tokenOrPath: string,
  overrideSecret?: string
): Promise<DecryptedUrlResult | null> {
  if (typeof tokenOrPath !== 'string' || !tokenOrPath) return null

  let token = tokenOrPath.trim()
  if (token.startsWith(ENCRYPTED_ROUTE_PREFIX)) {
    token = token.slice(ENCRYPTED_ROUTE_PREFIX.length)
  }
  const qIdx = token.indexOf('?')
  if (qIdx >= 0) token = token.slice(0, qIdx)

  if (!token || token.length > MAX_TOKEN_LENGTH) return null

  const packed = base64UrlToBytes(token)
  if (!packed) return null
  if (packed.length <= 1 + IV_LENGTH + AUTH_TAG_LENGTH) return null
  if (packed[0] !== TOKEN_VERSION) return null

  let secret: string
  try {
    secret = getUrlEncryptionSecret(overrideSecret)
  } catch {
    return null
  }

  try {
    const key = await deriveAesGcmKey(secret, URL_KEY_DOMAIN)
    const iv = packed.slice(1, 1 + IV_LENGTH)
    const cipherBytes = packed.slice(1 + IV_LENGTH)
    const additionalData = encoder.encode(URL_AAD_LABEL)

    const plainBuffer = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv, additionalData },
      key,
      cipherBytes
    )
    const fullPath = decoder.decode(plainBuffer)
    if (!fullPath || fullPath.length > MAX_TARGET_LENGTH) return null
    if (!fullPath.startsWith('/') || fullPath.includes('#') || hasControlChars(fullPath)) return null
    if (fullPath.includes('://')) return null

    const queryIndex = fullPath.indexOf('?')
    const pathname = queryIndex >= 0 ? fullPath.slice(0, queryIndex) : fullPath
    const search = queryIndex >= 0 ? fullPath.slice(queryIndex) : ''

    if (!isAllowedDecryptedPath(pathname)) return null

    return {
      pathname,
      search,
      fullPath: pathname + search,
    }
  } catch {
    return null
  }
}

export async function deriveUserStorageKeyBase64(
  userId: string,
  overrideSecret?: string
): Promise<string> {
  if (!userId || !userId.trim()) {
    throw new Error('userId wajib diisi untuk derivasi kunci penyimpanan.')
  }
  const secret = getUrlEncryptionSecret(overrideSecret)
  const hmacKey = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  )
  const signature = await crypto.subtle.sign(
    'HMAC',
    hmacKey,
    encoder.encode(`${STORAGE_KEY_DOMAIN}:${userId.trim()}`)
  )
  return bytesToBase64(new Uint8Array(signature))
}
