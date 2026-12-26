import { toText, type Tok } from './tokens'

/** One scratch pad. The list is kept newest first. */
export interface Pad {
  id: string
  toks: Tok[]
  created: number
  updated: number
}

export interface Pads {
  pads: Pad[]
  current: string
}

const KEY = 'sentence:pads'
const OLD_KEY = 'sentence:v2' // a single text, from before there were pads

export const newPadId = () => `p${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`

export const blankPad = (toks: Tok[] = []): Pad => {
  const now = Date.now()
  return { id: newPadId(), toks, created: now, updated: now }
}

export const isBlank = (p: Pad) => !toText(p.toks).trim()

/** Saved pads, or one pad holding the old single text (or `fallback`) on first run. */
export function loadPads(fallback: () => Tok[]): Pads {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) {
      const data = JSON.parse(raw) as Pads
      if (data.pads?.length) {
        const current = data.pads.some((p) => p.id === data.current) ? data.current : data.pads[0].id
        return { pads: data.pads, current }
      }
    }
    const old = localStorage.getItem(OLD_KEY)
    const toks = old ? ((JSON.parse(old) as { toks?: Tok[] }).toks ?? []) : []
    const pad = blankPad(toks.length ? toks : fallback())
    return { pads: [pad], current: pad.id }
  } catch {
    const pad = blankPad(fallback())
    return { pads: [pad], current: pad.id }
  }
}

export function savePads(data: Pads) {
  try {
    localStorage.setItem(KEY, JSON.stringify(data))
  } catch {
    /* storage unavailable */
  }
}

/** Which date orders the list, most recent first. */
export type PadSort = 'updated' | 'created'

const SORT_KEY = 'sentence:pads-sort'

export function loadPadSort(): PadSort {
  try {
    return localStorage.getItem(SORT_KEY) === 'created' ? 'created' : 'updated'
  } catch {
    return 'updated'
  }
}

export function savePadSort(sort: PadSort) {
  try {
    localStorage.setItem(SORT_KEY, sort)
  } catch {
    /* storage unavailable */
  }
}

export const sortPads = (pads: Pad[], by: PadSort) => [...pads].sort((a, b) => b[by] - a[by])

/** Whether every word of the filter appears somewhere in the pad, in any order. */
export const matchesPad = (p: Pad, query: string) => {
  const text = toText(p.toks).toLowerCase()
  return query.toLowerCase().split(/\s+/).every((w) => text.includes(w))
}

/** The first line of a pad, for the list. */
export const padTitle = (p: Pad, max = 120) => {
  const t = toText(p.toks).trim().split('\n')[0]
  if (!t) return 'Empty'
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t
}

/** "now", "5m", "3h", "2d", or a short date. */
export function ago(ts: number) {
  const s = (Date.now() - ts) / 1000
  if (s < 60) return 'now'
  if (s < 3600) return `${Math.floor(s / 60)}m`
  if (s < 86400) return `${Math.floor(s / 3600)}h`
  if (s < 86400 * 7) return `${Math.floor(s / 86400)}d`
  return new Date(ts).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}
