// Turns the check's suggestions into exact places in the text, and drops any
// that are too big. The prompt asks for small edits; this makes sure of it.

import { diffRegion, toText, tokenize, type TextEdit, type Tok } from '../src/tokens.ts'

/** In the order they're shown. When two rules want the same words, the earlier one wins. */
export const RULES = ['mistakes', 'filler', 'plain', 'repeats'] as const
export type Rule = (typeof RULES)[number]

export interface RawEdit {
  rule: string
  from: string
  to: string
}

export interface RuleEdit extends TextEdit {
  rule: Rule
}

/** The most words an edit can take out, and put in. Set phrases like "due to the fact that" need the 5. */
const LIMITS: Record<Rule, [number, number]> = {
  mistakes: [3, 3],
  filler: [5, 2],
  plain: [2, 2],
  repeats: [2, 2],
}

const count = (toks: Tok[]) => toks.filter((t) => t.k === 'w').length
const isWord = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c)

/** Everywhere `part` appears in the text without starting or ending inside a word. */
function places(text: string, part: string): number[] {
  const out: number[] = []
  for (let at = text.indexOf(part); at >= 0; at = text.indexOf(part, at + 1)) {
    const end = at + part.length
    if (isWord(text[at - 1]) && isWord(part[0])) continue
    if (isWord(text[end]) && isWord(part[part.length - 1])) continue
    out.push(at)
  }
  return out
}

export function placeEdits(text: string, raw: RawEdit[]): RuleEdit[] {
  const used = new Map<string, number>()
  const placed: RuleEdit[] = []

  for (const { rule: name, from, to } of raw) {
    const rule = RULES.find((r) => r === name)
    if (!rule || !from || from === to) continue
    if (/[<>{}[\]\u27E6\u27E7]/.test(to) && !/[<>{}[\]]/.test(from)) continue

    // Words that appear more than once are only safe to place when there is a
    // suggestion for each of them.
    const at = places(text, from)
    const asked = raw.filter((r) => r.from === from && r.rule === name).length
    const nth = used.get(name + from) ?? 0
    used.set(name + from, nth + 1)
    // A repeat is always the last one.
    const spot = rule === 'repeats' && at.length > 1 ? at[at.length - 1] : at.length === asked ? at[nth] : -1
    if (spot < 0) continue

    // The quote can include neighbors, so narrow it to what changes.
    const a = tokenize(from)
    const b = tokenize(to)
    const { p, endA, endB } = diffRegion(a, b)
    const [out, put] = [a.slice(p, endA), b.slice(p, endB)]
    const [maxOut, maxIn] = LIMITS[rule]
    const [gone, added] = [count(out), count(put)]
    if (gone > maxOut || added > maxIn) continue
    // Filler only gets shorter, and the word rules only swap words.
    if (rule === 'filler' && added >= gone) continue
    if ((rule === 'plain' || rule === 'repeats') && (!gone || !added)) continue

    let start = spot + toText(a.slice(0, p)).length
    let end = start + toText(out).length
    let now = toText(put)
    // A cut takes one of the spaces around it along.
    if (!now && out.length) {
      const [before, after] = [text[start - 1], text[end]]
      if (after === ' ' && (!before || /\s/.test(before))) end++
      else if (before === ' ' && (!after || /[\s.,;:!?)]/.test(after))) start--
    }
    // Cutting the words that open a sentence passes their capital on.
    const opens = /(^|\n|[.!?\u2026]["'\u201d\u2019)\]]*)\s*$/.test(text.slice(0, start))
    if (!now && opens && /^\s*\p{Lu}/u.test(text.slice(start, end)) && /\p{Ll}/u.test(text[end] ?? '')) {
      now = text[end].toUpperCase()
      end++
    }
    if (text.slice(start, end) !== now) placed.push({ rule, start, end, to: now })
  }

  const kept: RuleEdit[] = []
  for (const e of placed.sort((x, y) => RULES.indexOf(x.rule) - RULES.indexOf(y.rule)))
    if (!kept.some((k) => k.start === e.start || (e.start < k.end && k.start < e.end))) kept.push(e)
  return kept.sort((x, y) => x.start - y.start)
}
