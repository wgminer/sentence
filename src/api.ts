export interface Alternate {
  text: string
  /** The whole text with this option applied, sent only when the swap forces a repair nearby. */
  full?: string
  /** Set on the locally made "what you had" option. */
  nuance?: string
}

export interface Readback {
  issue: string
  fixed: string
}

const ENDPOINT = import.meta.env.VITE_SENTENCE_API || './api/sentence'

async function call<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`)
  return data as T
}

export const requestAlternates = (
  body: { text: string; span: string; tried: string[] },
  signal?: AbortSignal,
) => call<{ alternates: Alternate[] }>({ task: 'alternates', ...body }, signal).then((r) => r.alternates)

/**
 * The same request, streamed: `onItem` gets the list so far each time another
 * option arrives. Resolves with the full list.
 */
export async function streamAlternates(
  body: { text: string; span: string; tried: string[] },
  onItem: (soFar: Alternate[]) => void,
  signal?: AbortSignal,
): Promise<Alternate[]> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ task: 'alternates', stream: true, ...body }),
    signal,
  })
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}))
    throw new Error((data as { error?: string }).error || `Request failed (${res.status})`)
  }
  const reader = res.body.getReader()
  const decoder = new TextDecoder()
  const items: Alternate[] = []
  let buf = ''
  const take = (line: string): Alternate[] | null => {
    if (!line.trim()) return null
    const msg = JSON.parse(line) as { alternate?: Alternate; done?: boolean; alternates?: Alternate[]; error?: string }
    if (msg.error) throw new Error(msg.error)
    if (msg.alternate) {
      items.push(msg.alternate)
      onItem([...items])
    }
    return msg.done ? (msg.alternates ?? items) : null
  }
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const finished = take(buf.slice(0, nl))
      buf = buf.slice(nl + 1)
      if (finished) return finished
    }
  }
  return take(buf) ?? items
}

/** Options for many single words in one request. Targets are character ranges in `text`. */
export const requestBatch = (
  body: { text: string; targets: { start: number; end: number }[]; count: number },
  signal?: AbortSignal,
) =>
  call<{ words: { start: number; end: number; options: string[] }[] }>({ task: 'batch', ...body }, signal).then(
    (r) => r.words,
  )

/**
 * Instant, context-aware synonyms from Datamuse (free, no key). Sends only the
 * word and its immediate neighbors. Empty on any failure.
 */
export async function thesaurus(
  span: string,
  left: string,
  right: string,
  signal?: AbortSignal,
): Promise<Alternate[]> {
  const q = new URLSearchParams({ ml: span, max: '12' })
  if (left) q.set('lc', left)
  if (right) q.set('rc', right)
  try {
    const res = await fetch(`https://api.datamuse.com/words?${q}`, { signal })
    if (!res.ok) return []
    const rows = (await res.json()) as { word: string }[]
    const cap = /^[A-Z]/.test(span)
    const upper = span.length > 1 && span === span.toUpperCase()
    const seen = new Set([span.toLowerCase()])
    const out: Alternate[] = []
    for (const r of rows) {
      let w = r.word
      if (seen.has(w.toLowerCase())) continue
      seen.add(w.toLowerCase())
      if (upper) w = w.toUpperCase()
      else if (cap) w = w[0].toUpperCase() + w.slice(1)
      out.push({ text: w, nuance: 'thesaurus' })
      if (out.length >= 6) break
    }
    return out
  } catch {
    return []
  }
}

export const requestReadback = (body: { text: string }, signal?: AbortSignal) =>
  call<Readback>({ task: 'readback', ...body }, signal)

export const requestCompletion = (body: { text: string }, signal?: AbortSignal) =>
  call<{ completion: string }>({ task: 'complete', ...body }, signal).then((r) => r.completion)

/** A clearer, more succinct version of the whole text. Empty text means it's already tight. */
export const requestTighten = (body: { text: string; flags: string[] }, signal?: AbortSignal) =>
  call<{ text: string; note: string }>({ task: 'tighten', ...body }, signal)
