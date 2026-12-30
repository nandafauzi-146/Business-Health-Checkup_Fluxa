import { createClient } from '@/lib/supabase/server'
import { NextRequest, NextResponse } from 'next/server'
import { buildChatContextBlock, generateAiChatReply, ChatMessage } from '@intelligence/index'
import { fetchBusinessFinancialContext } from '@backend/index'

export const maxDuration = 30

const CHAT_WINDOW_MS = 60 * 1000
const CHAT_MAX_REQUESTS = 20
const MAX_TOTAL_CHARS = 16_000
const MAX_BODY_BYTES = 32 * 1024
const chatRateLog = new Map<string, number[]>()

function isChatRateLimited(userId: string): boolean {
  const now = Date.now()
  if (chatRateLog.size > 500) {
    for (const [k, list] of chatRateLog.entries()) {
      const fresh = list.filter((ts) => now - ts < CHAT_WINDOW_MS)
      if (fresh.length === 0) chatRateLog.delete(k)
      else chatRateLog.set(k, fresh)
    }
  }
  const timestamps = (chatRateLog.get(userId) ?? []).filter((ts) => now - ts < CHAT_WINDOW_MS)
  if (timestamps.length >= CHAT_MAX_REQUESTS) {
    chatRateLog.set(userId, timestamps)
    return true
  }
  timestamps.push(now)
  chatRateLog.set(userId, timestamps)
  return false
}

export async function POST(req: NextRequest) {
  try {
    // 1. Autentikasi & otorisasi SEBELUM parsing body JSON
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Silakan login.' }, { status: 401 })

    const { data: profile, error: profileError } = await supabase
      .from('profiles')
      .select('full_name, role, approval_status, business_id')
      .eq('id', user.id)
      .single()
    if (profileError || profile?.role !== 'owner' || profile.approval_status !== 'approved' || !profile.business_id) {
      return NextResponse.json({ error: 'Fitur ini hanya tersedia untuk Owner yang disetujui.' }, { status: 403 })
    }

    // Require active paid subscription for FluxAI Advisor
    const { data: subscription } = await supabase
      .from('subscriptions')
      .select('status, current_period_end')
      .eq('owner_id', user.id)
      .maybeSingle()

    const hasActivePaidSubscription = Boolean(
      subscription &&
      ['active', 'cancelled'].includes(subscription.status) &&
      new Date(subscription.current_period_end).getTime() > Date.now()
    )

    if (!hasActivePaidSubscription) {
      return NextResponse.json(
        {
          error: 'Asisten AI (FluxAI) adalah fitur premium eksklusif paket berbayar dan tidak tercakup dalam free trial. Silakan aktifkan langganan Anda di menu Langganan.',
        },
        { status: 403 }
      )
    }

    if (isChatRateLimited(user.id)) {
      return NextResponse.json(
        { error: 'Terlalu banyak pesan dalam waktu singkat. Silakan tunggu 1 menit sebelum mengirim pesan lagi.' },
        { status: 429 }
      )
    }

    // 2. Parsing & validasi ketat ukuran + pesan
    const contentLengthHeader = req.headers.get('content-length')
    if (contentLengthHeader) {
      const declaredLen = Number.parseInt(contentLengthHeader, 10)
      if (Number.isFinite(declaredLen) && declaredLen > MAX_BODY_BYTES) {
        return NextResponse.json({ error: 'Ukuran permintaan melebihi batas (maks 32KB).' }, { status: 413 })
      }
    }
    const rawText = await req.text()
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      return NextResponse.json({ error: 'Ukuran permintaan melebihi batas (maks 32KB).' }, { status: 413 })
    }

    let body: unknown
    try {
      body = JSON.parse(rawText)
    } catch {
      return NextResponse.json({ error: 'Format JSON tidak valid.' }, { status: 400 })
    }

    if (!body || typeof body !== 'object' || Array.isArray(body) || !Array.isArray((body as { messages?: unknown }).messages)) {
      return NextResponse.json({ error: 'Format pesan tidak valid' }, { status: 400 })
    }
    const messages = (body as { messages: unknown[] }).messages
    if (
      messages.length === 0 ||
      messages.length > 20 ||
      messages.some((message, idx) =>
        !message || typeof message !== 'object' ||
        !['user', 'assistant'].includes(String((message as { role?: unknown }).role)) ||
        typeof (message as { content?: unknown }).content !== 'string' ||
        !(message as { content: string }).content.trim() ||
        (message as { content: string }).content.length > 4000 ||
        (idx > 0 && (message as { role?: unknown }).role === (messages[idx - 1] as { role?: unknown }).role)
      ) ||
      (messages[0] as { role?: string }).role !== 'user' ||
      (messages[messages.length - 1] as { role?: string }).role !== 'user'
    ) {
      return NextResponse.json({ error: 'Pesan tidak valid atau melebihi batas percakapan.' }, { status: 400 })
    }

    const validMessages = messages as ChatMessage[]
    const totalChars = validMessages.reduce((sum, m) => sum + m.content.length, 0)
    if (totalChars > MAX_TOTAL_CHARS) {
      return NextResponse.json({ error: 'Total panjang riwayat percakapan melebihi batas.' }, { status: 400 })
    }

    // 3. Tarik konteks finansial yang terisolasi ketat ke business_id Owner ini
    const ctx = await fetchBusinessFinancialContext(supabase, {
      businessId: profile.business_id,
      ownerName: profile.full_name || 'Pemilik',
    })

    const contextBlock = buildChatContextBlock(ctx)
    try {
      const result = await generateAiChatReply(validMessages, contextBlock)
      return NextResponse.json(result)
    } catch (aiErr: unknown) {
      console.error('FluxAI chat generation failed:', aiErr instanceof Error ? aiErr.name : 'UnknownError')
      return NextResponse.json(
        { error: 'Layanan AI saat ini tidak tersedia. Coba lagi nanti.' },
        { status: 503 }
      )
    }
  } catch (err: unknown) {
    console.error('Chat AI route error:', err)
    return NextResponse.json({ error: 'Layanan AI belum dapat memproses permintaan. Silakan coba lagi.' }, { status: 500 })
  }
}
