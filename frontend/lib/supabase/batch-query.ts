/**
 * frontend/lib/supabase/batch-query.ts
 * Helpers to avoid PostgREST's default 1,000-row silent truncation
 * and HTTP 414 URI Too Long errors from oversized `.in()` filters.
 */

export function chunkArray<T>(items: T[], size = 100): T[][] {
  if (size <= 0) throw new Error('Chunk size must be positive.')
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size))
  }
  return chunks
}

export interface FetchAllOptions {
  pageSize?: number
  maxRows?: number
}

export async function fetchAllRows<T>(
  buildPageQuery: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: unknown }>,
  options: FetchAllOptions = {},
): Promise<{ data: T[]; error: unknown; truncated: boolean }> {
  const pageSize = Math.min(1000, Math.max(1, options.pageSize ?? 1000))
  const maxRows = Math.max(pageSize, options.maxRows ?? 50_000)
  const collected: T[] = []
  let offset = 0

  while (offset < maxRows) {
    const to = Math.min(offset + pageSize - 1, maxRows - 1)
    const { data, error } = await buildPageQuery(offset, to)
    if (error) {
      return { data: [], error, truncated: false }
    }
    const rows = data ?? []
    collected.push(...rows)
    if (rows.length < to - offset + 1) {
      return { data: collected, error: null, truncated: false }
    }
    offset += rows.length
  }

  return { data: collected, error: null, truncated: true }
}
