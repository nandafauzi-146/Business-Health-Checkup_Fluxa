import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'
import { generateCustomerServiceChatReply, ChatMessage } from '@intelligence/index'

export const maxDuration = 30

// --- 1. Skema Validasi Ketat dengan Zod ---
const ChatMessageSchema = z.discriminatedUnion('role', [
  z.object({
    role: z.literal('user'),
    content: z
      .string()
      .trim()
      .min(1, 'Pesan tidak boleh kosong')
      .max(1000, 'Pesan melebihi batas maksimal 1000 karakter'),
  }),
  z.object({
    role: z.literal('assistant'),
    content: z
      .string()
      .trim()
      .min(1, 'Pesan tidak boleh kosong')
      .max(1500, 'Pesan asisten melebihi batas maksimal 1500 karakter'),
  }),
])

const ChatRequestBodySchema = z.object({
  messages: z
    .array(ChatMessageSchema)
    .min(1, 'Minimal harus ada 1 pesan')
    .max(10, 'Riwayat pesan maksimal 10 pesan'),
}).strict()

// --- 2. Rate Limiting Sliding Window (lazy cleanup, tanpa setInterval yang bocor) ---
const RATE_LIMIT_WINDOW_MS = 60 * 1000
const MAX_REQUESTS_PER_WINDOW = 15
const MAX_BODY_BYTES = 32 * 1024
const ipRateLimitStore = new Map<string, number[]>()

function extractClientIp(req: NextRequest): string {
  // Prioritaskan header proxy tepercaya (Vercel / Cloudflare), lalu hop terakhir x-forwarded-for
  const vercelIp = req.headers.get('x-vercel-forwarded-for')?.split(',').pop()?.trim()
  if (vercelIp) return vercelIp
  const cfIp = req.headers.get('cf-connecting-ip')?.trim()
  if (cfIp) return cfIp
  const realIp = req.headers.get('x-real-ip')?.trim()
  if (realIp) return realIp
  const forwarded = req.headers.get('x-forwarded-for')?.split(',').pop()?.trim()
  return forwarded || 'unknown-client'
}

function isRateLimited(ip: string): boolean {
  const now = Date.now()
  if (ipRateLimitStore.size > 1000) {
    for (const [key, list] of ipRateLimitStore.entries()) {
      const fresh = list.filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS)
      if (fresh.length === 0) ipRateLimitStore.delete(key)
      else ipRateLimitStore.set(key, fresh)
    }
  }

  const timestamps = (ipRateLimitStore.get(ip) ?? []).filter((ts) => now - ts < RATE_LIMIT_WINDOW_MS)
  if (timestamps.length >= MAX_REQUESTS_PER_WINDOW) {
    ipRateLimitStore.set(ip, timestamps)
    return true
  }

  timestamps.push(now)
  ipRateLimitStore.set(ip, timestamps)
  return false
}

export async function POST(req: NextRequest) {
  try {
    const contentType = req.headers.get('content-type') || ''
    if (!contentType.includes('application/json')) {
      return NextResponse.json(
        { error: 'Format permintaan harus application/json' },
        { status: 415 }
      )
    }

    const clientIp = extractClientIp(req)
    if (isRateLimited(clientIp)) {
      return NextResponse.json(
        {
          error: 'Terlalu banyak permintaan. Silakan tunggu beberapa saat sebelum mengirim pesan lagi.',
        },
        { status: 429 }
      )
    }

    // Pre-check Content-Length lalu baca teks untuk memastikan batas 32KB berlaku juga pada chunked encoding
    const contentLengthHeader = req.headers.get('content-length')
    if (contentLengthHeader) {
      const declaredLen = Number.parseInt(contentLengthHeader, 10)
      if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
        return NextResponse.json(
          { error: 'Ukuran payload permintaan melebihi batas (maks 32KB)' },
          { status: 413 }
        )
      }
    }

    const rawText = await req.text()
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      return NextResponse.json(
        { error: 'Ukuran payload permintaan melebihi batas (maks 32KB)' },
        { status: 413 }
      )
    }

    let rawBody: unknown
    try {
      rawBody = JSON.parse(rawText)
    } catch {
      return NextResponse.json({ error: 'Format JSON tidak valid' }, { status: 400 })
    }

    const parseResult = ChatRequestBodySchema.safeParse(rawBody)
    if (!parseResult.success) {
      return NextResponse.json(
        {
          error: 'Struktur pesan tidak valid atau melebihi batas yang diizinkan.',
        },
        { status: 400 }
      )
    }

    const { messages } = parseResult.data
    if (
      messages[0].role !== 'user' ||
      messages[messages.length - 1].role !== 'user' ||
      messages.some((m, idx) => idx > 0 && m.role === messages[idx - 1].role)
    ) {
      return NextResponse.json(
        { error: 'Urutan percakapan tidak valid. Pesan harus dimulai dan diakhiri oleh pengguna secara bergantian.' },
        { status: 400 }
      )
    }

    const result = await generateCustomerServiceChatReply(messages as ChatMessage[])
    return NextResponse.json({
      reply: result.reply,
      source: result.source,
    })
  } catch (err: unknown) {
    const errName = err instanceof Error ? err.name : 'UnknownError'
    const errCode = (err as { code?: unknown })?.code
    console.error('Support Chat API error:', { name: errName, code: typeof errCode === 'string' ? errCode : null })
    return NextResponse.json(
      {
        reply:
          'Layanan asisten informasi sedang mengalami kendala teknis sementara. Silakan tanyakan langsung melalui kanal dukungan resmi Fluxa di WhatsApp +62 898-0148-297.',
        source: 'error_fallback',
      },
      { status: 200 }
    )
  }
}
