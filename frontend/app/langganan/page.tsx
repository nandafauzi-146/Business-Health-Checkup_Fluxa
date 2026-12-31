import { redirect } from 'next/navigation'

/**
 * Backward-compatibility redirect.
 * The canonical subscription page now lives at /owner/langganan.
 * Preserves all query parameters (onboard, planId, etc.).
 */
export default async function LanggananRedirectPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const resolved = await searchParams
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(resolved)) {
    if (Array.isArray(value)) {
      value.forEach((v) => params.append(key, v))
    } else if (value !== undefined) {
      params.set(key, value)
    }
  }
  const qs = params.toString()
  redirect(`/owner/langganan${qs ? `?${qs}` : ''}`)
}
