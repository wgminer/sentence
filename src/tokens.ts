// The text is a flat list of tokens. Words keep a stable id across edits (so
// the app can tell which words changed) and the earlier versions of their slot.

export type Kind = 'w' | 's' | 'n' | 'p' // word, space, newline, punctuation

export interface Tok {
  id: string
  t: string
  k: Kind
  past?: string[]
  /** The writer picked this word from a list, so rewrites leave it alone. */
  kept?: boolean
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

/** The text as drawn: each line break shows as a space, so offsets still match. */
export const oneLine = (text: string) => text.replace(/\n/g, ' ')

/**
 * What the writer's text becomes after an edit to its one-line form. Only the
 * part before the caret can have changed, so line breaks outside the edit stay.
 */
export function restoreBreaks(text: string, typed: string, caret: number) {
  const shown = oneLine(text)
  const tail = Math.max(0, text.length - (typed.length - caret))
  let head = 0
  while (head < Math.min(caret, tail) && shown[head] === typed[head]) head++
  const next = text.slice(0, head) + typed.slice(head, caret) + text.slice(tail)
  return oneLine(next) === oneLine(typed) ? next : typed
}

/** A Markdown bullet at the start of a line: a - or * and a space. */
export const BULLET = /^[^\S\n]*[-*][^\S\n]+/

/** The ids of every - or * that starts a bulleted line. */
export function bulletMarks(toks: Tok[]): Set<string> {
  const out = new Set<string>()
  toks.forEach((t, i) => {
    if (t.k !== 'p' || (t.t !== '-' && t.t !== '*') || toks[i + 1]?.k !== 's') return
    const before = toks[i - 1]?.k === 's' ? toks[i - 2] : toks[i - 1]
    if (!before || before.k === 'n') out.add(t.id)
  })
  return out
}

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
 * Remove tokens a..b, tidying what the gap leaves behind: a comma that would
 * open the sentence or double up, and the capital a sentence starts with.
 */
export function cutSpan(toks: Tok[], a: number, b: number): Tok[] {
  let before = toks.slice(0, a)
  let after = toks.slice(b + 1)
  while (before[before.length - 1]?.k === 's') before = before.slice(0, -1)
  const prev = before[before.length - 1]
  const opens = !prev || prev.k === 'n' || /[.!?\u2026]/.test(prev.t)
  if (after[0]?.t === ',' && (opens || prev.t === ',')) after = after.slice(1)
  // Keep one space across the gap, or none before punctuation or a line edge.
  while (after[0]?.k === 's') after = after.slice(1)
  const gap = toks[a - 1]?.k === 's' ? toks[a - 1] : null
  const joins = after[0]?.k === 'w' || (after[0]?.k === 'p' && toks[b + 1]?.k === 's')
  if (gap && prev && prev.k !== 'n' && joins) before = [...before, gap]
  if (opens && after[0]?.k === 'w' && /^\p{Lu}/u.test(toks[a].t))
    after = [{ ...after[0], t: after[0].t[0].toUpperCase() + after[0].t.slice(1) }, ...after.slice(1)]
  return [...before, ...after]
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

/** One stretch of an edit: unchanged tokens, or old text and what replaces it. */
export type Edit = { same: Tok[] } | { was: string; now: string }

/** Every separate change between two texts, in order, with what stays the same between them. */
export function edits(a: Tok[], b: Tok[]): Edit[] {
  const { p, endA, endB } = diffRegion(a, b)
  const A = a.slice(p, endA)
  const B = b.slice(p, endB)
  const [n, m] = [A.length, B.length]
  const out: Edit[] = []
  const keep = (toks: Tok[]) => {
    const last = out[out.length - 1]
    if (!toks.length) return
    if (last && 'same' in last) last.same.push(...toks)
    else out.push({ same: [...toks] })
  }
  const change = (was: string, now: string) => {
    const last = out[out.length - 1]
    if (last && 'was' in last) {
      last.was += was
      last.now += now
    } else out.push({ was, now })
  }
  keep(a.slice(0, p))
  if (n * m > 4_000_000) change(toText(A), toText(B))
  else {
    const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1))
    for (let i = n - 1; i >= 0; i--)
      for (let j = m - 1; j >= 0; j--)
        dp[i][j] = A[i].t === B[j].t ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
    let i = 0
    let j = 0
    while (i < n || j < m) {
      if (i < n && j < m && A[i].t === B[j].t) {
        keep([A[i++]])
        j++
      } else if (j === m || (i < n && dp[i + 1][j] >= dp[i][j + 1])) change(A[i++].t, '')
      else change('', B[j++].t)
    }
  }
  keep(a.slice(endA))
  return out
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

/** One small change from the check: replace characters [start, end) with `to`. */
export interface TextEdit {
  start: number
  end: number
  to: string
}

/** Make every edit at once, keeping the state of the words that stay. Edits don't overlap. */
export function applyEdits(toks: Tok[], changes: TextEdit[]): Tok[] {
  let text = toText(toks)
  for (const e of [...changes].sort((x, y) => y.start - x.start)) text = text.slice(0, e.start) + e.to + text.slice(e.end)
  return carryOver(toks, tokenize(text))
}

/** Where the remaining edits sit once `done` have been made. */
export const shiftEdits = <T extends TextEdit>(rest: T[], done: TextEdit[]): T[] =>
  rest.map((e) => {
    const by = done.reduce((n, d) => (d.start < e.start ? n + d.to.length - (d.end - d.start) : n), 0)
    return { ...e, start: e.start + by, end: e.end + by }
  })

/** Whether an edit changes a word the writer picked by hand. */
export function touchesKept(toks: Tok[], e: TextEdit): boolean {
  let off = 0
  return toks.some((t) => {
    const start = off
    off += t.t.length
    return !!t.kept && start < e.end && off > e.start
  })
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
      Object.assign(B[j], { id: A[i].id, past: A[i].past, kept: A[i].kept })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) i++
    else j++
  }
  return next
}

/** The longest run of words that still reads as a phrase to swap. */
const MAX_PHRASE = 12

/**
 * Whether characters [start, end) are a stretch of text to copy, delete or type
 * over, rather than a word or phrase to find options for: everything (unless
 * that is a single bare word), more than one sentence, or a very long run.
 */
export function isPassage(toks: Tok[], start: number, end: number): boolean {
  const text = toText(toks)
  const picked = text.slice(start, end).trim()
  const count = tokenize(picked).filter((t) => t.k === 'w').length
  if (count > MAX_PHRASE) return true
  if (picked === text.trim()) return tokenize(picked).length > 1
  const touched = sentenceRanges(toks).filter(([a, b]) => offsetOf(toks, a) < end && offsetOf(toks, b) > start)
  return touched.length > 1
}

// ---- sentences -------------------------------------------------------------

/** Half-open token range. */
export type Range = [number, number]

const ABBREVIATION = /^(mr|mrs|ms|dr|st|vs|etc|\p{Lu})$/iu

/**
 * Every sentence, as a token range without the space around it or the bullet
 * before it, so rewriting one leaves its bullet alone. A sentence ends
 * at a line break, or at . ! ? or an ellipsis followed by a space and anything
 * but a lowercase word.
 */
export function sentenceRanges(toks: Tok[]): Range[] {
  const out: Range[] = []
  const marks = bulletMarks(toks)
  let start = 0
  const close = (end: number) => {
    let [a, b] = [start, end]
    while (a < b && (toks[a].k === 's' || toks[a].k === 'n' || marks.has(toks[a].id))) a++
    while (b > a && (toks[b - 1].k === 's' || toks[b - 1].k === 'n')) b--
    if (toks.slice(a, b).some((t) => t.k === 'w')) out.push([a, b])
    start = end
  }
  for (let i = 0; i < toks.length; i++) {
    if (toks[i].k === 'n') close(i)
    if (toks[i].k !== 'p' || !/[.!?\u2026]/.test(toks[i].t)) continue
    let end = i + 1
    while (toks[end]?.k === 'p' && /[.!?\u2026"'\u201d\u2019)\]]/.test(toks[end].t)) end++
    const word = toks.slice(end).find((t) => t.k === 'w')
    const abbreviated = toks[i].t === '.' && toks[i - 1]?.k === 'w' && ABBREVIATION.test(toks[i - 1].t)
    if (toks[end]?.k === 's' && !abbreviated && !(word && /^\p{Ll}/u.test(word.t))) close(end)
    i = end - 1
  }
  close(toks.length)
  return out
}

/** Where `part` sits in the text, on whole tokens, nearest to character `near`. */
export function locate(toks: Tok[], part: string, near: number): Range | null {
  if (!part) return null
  const starts = new Map<number, number>()
  let off = 0
  toks.forEach((t, i) => {
    starts.set(off, i)
    off += t.t.length
  })
  starts.set(off, toks.length)
  const text = toText(toks)
  let best: Range | null = null
  let gap = Infinity
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1)) {
    const a = starts.get(at)
    const b = starts.get(at + part.length)
    if (a == null || b == null || Math.abs(at - near) >= gap) continue
    best = [a, b]
    gap = Math.abs(at - near)
  }
  return best
}

/** Runs of words the writer picked, as phrases. */
export function keptPhrases(toks: Tok[]): string[] {
  const out: string[] = []
  let from = -1
  let to = -1
  toks.forEach((t, i) => {
    if (t.k === 's') return
    if (t.k === 'w' && t.kept) {
      if (from < 0) from = i
      to = i
    } else if (from >= 0) {
      out.push(spanText(toks, from, to))
      from = -1
    }
  })
  if (from >= 0) out.push(spanText(toks, from, to))
  return uniq(out)
}

const wordsOf = (s: string) => ` ${tokenize(s).filter((t) => t.k === 'w').map((t) => norm(t.t)).join(' ')} `

/** Whether every phrase still appears in the text, word for word. */
export const hasPhrases = (text: string, phrases: string[]) => {
  const words = wordsOf(text)
  return phrases.every((p) => words.includes(wordsOf(p)))
}

/** Put new text over a token range, keeping the state of the words that stay. */
export const replaceRange = (toks: Tok[], [a, b]: Range, text: string): Tok[] => [
  ...toks.slice(0, a),
  ...carryOver(toks.slice(a, b), tokenize(text)),
  ...toks.slice(b),
]
