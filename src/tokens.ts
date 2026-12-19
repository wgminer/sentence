// The text is a flat list of tokens. Words keep a stable id across edits (so
// the app can tell which words changed) and the earlier versions of their slot.

export type Kind = 'w' | 's' | 'n' | 'p' // word, space, newline, punctuation

export interface Tok {
  id: string
  t: string
  k: Kind
  past?: string[]
}

let counter = 0
const uid = () => `t${(counter++).toString(36)}${Math.random().toString(36).slice(2, 6)}`

const RE = /(\n)|([^\S\n]+)|([\p{L}\p{N}]+(?:['’\-][\p{L}\p{N}]+)*)|([^\p{L}\p{N}\s])/gu

export function tokenize(text: string): Tok[] {
  const out: Tok[] = []
  for (const m of text.matchAll(RE)) {
    const k: Kind = m[1] ? 'n' : m[2] ? 's' : m[3] ? 'w' : 'p'
    out.push({ id: uid(), t: m[0], k })
  }
  return out
}

export const toText = (toks: Tok[]) => toks.map((t) => t.t).join('')

/** Token indices of every word, in order. A word's position is its index in this list. */
export const wordIndices = (toks: Tok[]) => toks.flatMap((t, i) => (t.k === 'w' ? [i] : []))

export const spanText = (toks: Tok[], a: number, b: number) => toText(toks.slice(a, b + 1))

export const markedText = (toks: Tok[], a: number, b: number) =>
  toks.map((t, i) => (i === a ? '⟦' : '') + t.t + (i === b ? '⟧' : '')).join('')

/** Character offset where token i starts. */
export const offsetOf = (toks: Tok[], i: number) => toText(toks.slice(0, i)).length

const uniq = (xs: string[]) => [...new Set(xs.filter(Boolean))]

/**
 * Replace tokens a..b with new text. Returns the new list and how many words
 * the replacement has (0 means the span was cut).
 */
export function replaceSpan(toks: Tok[], a: number, b: number, text: string) {
  const old = toks.slice(a, b + 1)
  const before = toText(old)
  const oldWords = old.filter((t) => t.k === 'w')
  const trimmed = text.trim()

  if (!trimmed) {
    let start = a
    let end = b
    if (toks[end + 1]?.k === 's') end++
    else if (toks[start - 1]?.k === 's') start--
    return { toks: [...toks.slice(0, start), ...toks.slice(end + 1)], count: 0 }
  }

  const fresh = tokenize(trimmed)
  const words = fresh.filter((t) => t.k === 'w')
  if (words.length) words[0].past = uniq([...(oldWords[0]?.past ?? []), before]).filter((p) => p !== trimmed)
  return { toks: [...toks.slice(0, a), ...fresh, ...toks.slice(b + 1)], count: words.length }
}

/**
 * Where two token lists differ: a[p..endA) became b[p..endB).
 * Everything before p and after the ends is identical.
 */
export function diffRegion(a: Tok[], b: Tok[]) {
  let p = 0
  while (p < a.length && p < b.length && a[p].t === b[p].t) p++
  let q = 0
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q].t === b[b.length - 1 - q].t) q++
  return { p, endA: a.length - q, endB: b.length - q }
}

const norm = (w: string) => w.toLowerCase().replace(/’/g, "'")

/** Adjacent repeated words ("the the"), counted across the whole text. */
function repeats(toks: Tok[]) {
  const ws = toks.filter((t) => t.k === 'w').map((t) => norm(t.t))
  let n = 0
  for (let i = 1; i < ws.length; i++) if (ws[i] === ws[i - 1]) n++
  return n
}

export interface Option {
  text: string
  full?: string
}

const bare = (w: string) => norm(w.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''))

/** Put the option's words in the span, trimming words that echo the neighbors. */
function splice(toks: Tok[], a: number, b: number, text: string): Tok[] {
  let words = text.trim().split(/\s+/).filter(Boolean)
  const before = toks.slice(0, a).filter((t) => t.k === 'w').map((t) => norm(t.t))
  const after = toks.slice(b + 1).filter((t) => t.k === 'w').map((t) => norm(t.t))
  for (let k = Math.min(3, words.length - 1, before.length); k > 0; k--) {
    if (words.slice(0, k).every((w, i) => bare(w) === before[before.length - k + i])) {
      words = words.slice(k)
      break
    }
  }
  for (let k = Math.min(3, words.length - 1, after.length); k > 0; k--) {
    if (words.slice(-k).every((w, i) => bare(w) === after[i])) {
      words = words.slice(0, -k)
      break
    }
  }
  return replaceSpan(toks, a, b, words.join(' ')).toks
}

/** The whole text the model returned, keeping the original's outer whitespace. */
function wholeText(toks: Tok[], full: string) {
  const text = toText(toks)
  const lead = text.match(/^\s*/)![0]
  const trail = text.match(/\s*$/)![0]
  return tokenize(lead + full.trim() + trail)
}

/**
 * Apply a suggested option to tokens a..b. The option's words always go in
 * the span (spliced, with echoes of the neighbors trimmed). The model also
 * returns the whole text, rewritten as little as possible so it still reads
 * right ("a" to "an", a verb that has to agree, a connective that no longer
 * fits). That version is used when its extra changes are small: at most three
 * words changed, added or dropped beyond the swap itself. Otherwise the plain
 * splice is used. Returns null if nothing changes or it would double a word.
 */
export function applyOption(toks: Tok[], a: number, b: number, opt: Option): Tok[] | null {
  const base = repeats(toks)
  const spliced = splice(toks, a, b, opt.text)

  if (opt.full) {
    const candidate = wholeText(toks, opt.full)
    if (toText(candidate) !== toText(toks) && repeats(candidate) <= base) {
      if (toText(candidate) === toText(spliced)) return stamp(toks, candidate)
      const d = diffRegion(spliced, candidate)
      const count = (ts: Tok[]) => ts.filter((t) => t.k === 'w').length
      if (count(spliced.slice(d.p, d.endA)) <= 3 && count(candidate.slice(d.p, d.endB)) <= 3)
        return stamp(toks, candidate)
    }
  }

  if (toText(spliced) === toText(toks)) return null
  if (repeats(spliced) > base) return null
  return spliced
}

/**
 * Turn a whole revised text into tokens, keeping each untouched word's id and
 * giving the changed stretch a memory of what was there before.
 */
function stamp(prev: Tok[], next: Tok[]): Tok[] {
  carryOver(prev, next)
  const { p, endA, endB } = diffRegion(prev, next)
  const oldWords = prev.slice(p, endA).filter((t) => t.k === 'w')
  const newWords = next.slice(p, endB).filter((t) => t.k === 'w')
  if (newWords.length) {
    const before = toText(prev.slice(p, endA)).trim()
    const first = newWords[0]
    first.past = uniq([...(oldWords[0]?.past ?? []), before]).filter((x) => x !== toText(next.slice(p, endB)).trim())
  }
  return next
}

/**
 * A suggested fix for the whole text, as tokens, keeping word state where
 * words match. Only accepted if it is a small, local edit: at most four words
 * changed, added or removed, all within one short stretch, and no new
 * characters like "<". Otherwise null.
 */
export function applyText(prev: Tok[], full: string): Tok[] | null {
  const next = wholeText(prev, full)
  if (toText(next) === toText(prev)) return null
  if (/[<>{}\[\]]/.test(full) && !/[<>{}\[\]]/.test(toText(prev))) return null
  const { p, endA, endB } = diffRegion(prev, next)
  const count = (ts: Tok[]) => ts.filter((t) => t.k === 'w').length
  if (count(prev.slice(p, endA)) > 4 || count(next.slice(p, endB)) > 4) return null
  return carryOver(prev, next)
}

/**
 * A suggested fix for the whole text, applied as is, keeping word state where
 * words match. Used when the fix is too big for applyText. Null if nothing
 * changes or the fix brings in markup characters the text didn't have.
 */
export function applyWhole(prev: Tok[], full: string): Tok[] | null {
  const next = wholeText(prev, full)
  if (toText(next) === toText(prev)) return null
  if (/[<>{}\[\]]/.test(full) && !/[<>{}\[\]]/.test(toText(prev))) return null
  return carryOver(prev, next)
}

/** Word positions (indices among words) covered by tokens [from, to). */
export function wordRange(toks: Tok[], from: number, to: number): [number, number] | null {
  let pos = 0
  let lo = -1
  let hi = -1
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].k !== 'w') continue
    if (i >= from && i < to) {
      if (lo < 0) lo = pos
      hi = pos
    }
    pos++
  }
  return lo < 0 ? null : [lo, hi]
}

/**
 * After free editing, carry each word's state over to the new tokens by
 * matching the longest common run of words.
 */
export function carryOver(prev: Tok[], next: Tok[]): Tok[] {
  const A = prev.filter((t) => t.k === 'w')
  const B = next.filter((t) => t.k === 'w')
  const n = A.length
  const m = B.length
  if (!n || !m || n * m > 4_000_000) return next
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      dp[i][j] = A[i].t === B[j].t ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (A[i].t === B[j].t) {
      Object.assign(B[j], { id: A[i].id, past: A[i].past })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++
    else j++
  }
  return next
}
