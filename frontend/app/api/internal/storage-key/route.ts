import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { deriveUserStorageKeyBase64 } from '@/lib/url-crypto'

const NO_STORE_HEADERS = { 'Cache-Control': 'private, no-store' }

export async function GET(request: Request) {
  const fetchSite = request.headers.get('sec-fetch-site')
  if (fetchSite && fetchSite.toLowerCase() === 'cross-site') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403, headers: NO_STORE_HEADERS })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401, headers: NO_STORE_HEADERS })
  }

  try {
    const key = await deriveUserStorageKeyBase64(user.id)
    return NextResponse.json({ key }, { status: 200, headers: NO_STORE_HEADERS })
  } catch (error) {
    console.error('Failed to derive user storage key:', error)
    return NextResponse.json(
      { error: 'Kunci enkripsi penyimpanan belum dapat dibuat.' },
      { status: 500, headers: NO_STORE_HEADERS }
    )
  }
}
