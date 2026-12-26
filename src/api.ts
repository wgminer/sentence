import type { PublicCall } from '../server/sentence'
import { logCall } from './calls'
import type { TextEdit } from './tokens'

export interface Alternate {
  text: string
  /** The whole text with this option applied, sent only when the swap forces a repair nearby. */
  full?: string
  /** Set on the locally made "what you had" option. */
  nuance?: string
}

/** What a small edit is for. */
export type Rule = 'mistakes' | 'filler' | 'plain' | 'repeats'

export interface RuleEdit extends TextEdit {
  rule: Rule
}

const ENDPOINT = import.meta.env.VITE_SENTENCE_API || './api/sentence'

let model = ''
/** Development only: ask for a particular model. The public API ignores it. */
export const setModel = (id: string) => {
  model = id
}
const withModel = (body: Record<string, unknown>) => JSON.stringify(model ? { ...body, model } : body)

async function call<T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: withModel(body),
    signal,
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error((data as { error?: string }).error || `Request failed (${res.status})`)
  logCall((data as { call?: PublicCall }).call)
  return data as T
}

export const requestAlternates = (
  body: { text: string; span: string; tried: string[]; count: number },
  signal?: AbortSignal,
) => call<{ alternates: Alternate[] }>({ task: 'alternates', ...body }, signal).then((r) => r.alternates)

/**
 * The same request, streamed: `onItem` gets the list so far each time another
 * option arrives. Resolves with the full list.
 */
export async function streamAlternates(
  body: { text: string; span: string; tried: string[]; count: number },
  onItem: (soFar: Alternate[]) => void,
  signal?: AbortSignal,
): Promise<Alternate[]> {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: withModel({ task: 'alternates', stream: true, ...body }),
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
    const msg = JSON.parse(line) as { alternate?: Alternate; done?: boolean; alternates?: Alternate[]; error?: string; call?: PublicCall }
    if (msg.error) throw new Error(msg.error)
    if (msg.alternate) {
      items.push(msg.alternate)
      onItem([...items])
    }
    logCall(msg.call)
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

/** One sentence recast around the words just chosen, which arrive marked in both texts. */
export const requestRewrite = (
  body: { text: string; sentence: string; was: string; now: string; keep: string[] },
  signal?: AbortSignal,
) => call<{ shift: string; sentence: string }>({ task: 'rewrite', ...body }, signal)

/** The other sentences a changed one reaches. Sentences are character ranges in `text`. */
export const requestSpread = (
  body: {
    text: string
    sentences: { start: number; end: number }[]
    changed: number
    before: string
    shift: string
    keep: string[]
  },
  signal?: AbortSignal,
) =>
  call<{ changes: { index: number; sentence: string; why: string }[] }>({ task: 'spread', ...body }, signal).then(
    (r) => r.changes,
  )

export const requestReadback = (body: { text: string }, signal?: AbortSignal) =>
  call<{ edits: RuleEdit[] }>({ task: 'readback', ...body }, signal).then((r) => r.edits)

export const requestCompletion = (body: { text: string }, signal?: AbortSignal) =>
  call<{ completion: string }>({ task: 'complete', ...body }, signal).then((r) => r.completion)
