// A Hemingway-style read of the text, done locally with no model call:
// a readability grade, sentences that are hard or very hard to read, adverbs
// and qualifiers, passive voice, and wordy phrases that have a plainer form.

import { replaceSpan, toText, type Tok } from './tokens'

export type MarkKind = 'adverb' | 'passive' | 'complex'

export interface Mark {
  kind: MarkKind
  /** Token indices, inclusive. */
  a: number
  b: number
  /** Plainer wordings for a complex phrase ('' means cut it). */
  simpler?: string[]
}

export interface Sentence {
  a: number
  b: number
  words: number
  grade: number
  level: '' | 'hard' | 'vhard'
}

export interface Report {
  words: number
  grade: number
  marks: Mark[]
  sentences: Sentence[]
  /** Per token index: the mark class to draw, if any. */
  cls: string[]
  counts: Record<MarkKind | 'hard' | 'vhard', number>
}

// Wordy phrase -> plainer forms. Longest match wins.
const COMPLEX: Record<string, string[]> = {
  'in order to': ['to'],
  'in order for': ['for'],
  'so as to': ['to'],
  'due to the fact that': ['because'],
  'owing to the fact that': ['because'],
  'in light of the fact that': ['because'],
  'for the reason that': ['because'],
  'despite the fact that': ['although'],
  'in spite of the fact that': ['although'],
  'regardless of the fact that': ['although'],
  'at this point in time': ['now'],
  'at this moment in time': ['now'],
  'at the present time': ['now'],
  'at the present moment': ['now'],
  'in the event that': ['if'],
  'in the near future': ['soon'],
  'a large number of': ['many'],
  'a great deal of': ['much'],
  'the majority of': ['most'],
  'a majority of': ['most'],
  'in close proximity to': ['near'],
  'in proximity to': ['near'],
  'prior to': ['before'],
  'subsequent to': ['after'],
  'with regard to': ['about'],
  'with regards to': ['about'],
  'in regard to': ['about'],
  'with respect to': ['about'],
  'in reference to': ['about'],
  'in relation to': ['about'],
  'on the subject of': ['about'],
  'for the purpose of': ['for', 'to'],
  'in an effort to': ['to'],
  'as a means of': ['to'],
  'in the process of': [''],
  'is able to': ['can'],
  'are able to': ['can'],
  'am able to': ['can'],
  'was able to': ['could'],
  'were able to': ['could'],
  'has the ability to': ['can'],
  'have the ability to': ['can'],
  'it is important to note that': [''],
  'it should be noted that': [''],
  'it is worth noting that': [''],
  'needless to say': [''],
  'each and every': ['each', 'every'],
  'first and foremost': ['first'],
  'until such time as': ['until'],
  'in excess of': ['more than'],
  'on a daily basis': ['daily'],
  'on a weekly basis': ['weekly'],
  'on a regular basis': ['regularly'],
  'at all times': ['always'],
  'in many cases': ['often'],
  'in most cases': ['usually'],
  'in some cases': ['sometimes'],
  'take into consideration': ['consider'],
  'take into account': ['consider'],
  'give consideration to': ['consider'],
  'make a decision': ['decide'],
  'made a decision': ['decided'],
  'reach a decision': ['decide'],
  'reached a decision': ['decided'],
  'come to a conclusion': ['conclude'],
  'came to a conclusion': ['concluded'],
  'conduct an investigation': ['investigate'],
  'in the course of': ['during'],
  'during the course of': ['during'],
  'with the exception of': ['except'],
  'whether or not': ['whether'],
  'as to whether': ['whether'],
  'end result': ['result'],
  'final outcome': ['outcome'],
  'past history': ['history'],
  'future plans': ['plans'],
  'advance planning': ['planning'],
  'basic fundamentals': ['fundamentals', 'basics'],
  'utilize': ['use'],
  'utilise': ['use'],
  'utilizes': ['uses'],
  'utilized': ['used'],
  'utilizing': ['using'],
  'utilization': ['use'],
  'facilitate': ['help', 'ease'],
  'commence': ['begin', 'start'],
  'commenced': ['began', 'started'],
  'terminate': ['end', 'stop'],
  'terminated': ['ended', 'stopped'],
  'endeavor': ['try'],
  'endeavour': ['try'],
  'ascertain': ['learn', 'find out'],
  'demonstrate': ['show'],
  'demonstrates': ['shows'],
  'demonstrated': ['showed'],
  'approximately': ['about'],
  'numerous': ['many'],
  'sufficient': ['enough'],
  'additional': ['more', 'extra'],
  'assistance': ['help'],
  'assist': ['help'],
  'obtain': ['get'],
  'obtained': ['got'],
  'purchase': ['buy'],
  'purchased': ['bought'],
  'indicate': ['show'],
  'indicates': ['shows'],
  'initiate': ['start', 'begin'],
  'initiated': ['started', 'began'],
  'optimal': ['best'],
  'subsequently': ['later', 'then'],
  'nevertheless': ['still', 'but'],
  'notwithstanding': ['despite'],
  'consequently': ['so'],
  'frequently': ['often'],
  'inquire': ['ask'],
  'modify': ['change'],
  'modified': ['changed'],
  'possess': ['have', 'own'],
  'possesses': ['has', 'owns'],
  'regarding': ['about'],
  'remainder': ['rest'],
  'retain': ['keep'],
  'transmit': ['send'],
  'accomplish': ['do'],
  'aforementioned': ['this', 'these'],
  'methodology': ['method'],
  'cognizant': ['aware'],
  'magnitude': ['size'],
  'amongst': ['among'],
  'whilst': ['while'],
}

const MAX_PHRASE = Math.max(...Object.keys(COMPLEX).map((k) => k.split(' ').length))

// Words that weaken without ending in -ly.
const QUALIFIERS = new Set(['very', 'really', 'quite', 'rather', 'somewhat', 'just', 'actually', 'basically'])

// -ly words that aren't adverbs, or are adverbs no one would cut.
const NOT_ADVERBS = new Set(
  (
    'only early likely unlikely daily weekly monthly yearly hourly nightly family reply supply apply comply imply rely ' +
    'multiply ally rally tally belly bully jelly holy holly jolly folly lily july italy ugly silly chilly curly fly ' +
    'sly ply butterfly firefly dragonfly assembly anomaly homily melancholy monopoly friendly unfriendly lovely ' +
    'lonely lively costly deadly elderly orderly timely untimely worldly manly womanly motherly fatherly brotherly ' +
    'sisterly cowardly kindly lowly heavenly ghostly beastly bodily burly hilly smelly woolly wily oily gully sully ' +
    'scaly prickly crinkly wrinkly wobbly bubbly sickly stately comely courtly measly portly'
  ).split(' '),
)

const BE = new Set(['am', 'is', 'are', 'was', 'were', 'be', 'been', 'being'])

// Words that may sit between "was" and the participle: "was not seen".
const BETWEEN = new Set(['not', 'never', 'also', 'already', 'often', 'always', 'being', 'just', 'still', 'then'])

const IRREGULAR = new Set(
  (
    'written given taken seen done made known shown born borne broken chosen driven eaten fallen forgotten forgiven ' +
    'frozen gotten hidden held kept left lost meant met paid said sent shot shut sold sought spent spoken stolen ' +
    'struck sung sunk sworn taught thrown told thought torn understood woken worn won bought brought built caught ' +
    'found fed felt fought hung hurt laid led lit beaten begun bitten blown drawn drunk flown grown ridden risen ' +
    'shaken slain sewn sown swept undone withdrawn bound dealt dug bent bled cast burnt spun spread stung stuck ' +
    'strung forbidden mistaken overtaken beheld awoken hewn mown proven shorn strewn trodden woven wrung'
  ).split(' '),
)

// -ed words that aren't participles.
const NOT_PARTICIPLES = new Set(
  'need seed bed red shed bred feed speed hundred sacred naked wicked rugged ragged indeed steed greed creed weed bleed breed'.split(
    ' ',
  ),
)

const norm = (w: string) => w.toLowerCase().replace(/’/g, "'")
const letters = (w: string) => (w.match(/[\p{L}\p{N}]/gu) ?? []).length

// Automated Readability Index, the measure Hemingway-style tools use.
const ari = (chars: number, words: number, sentences: number) =>
  words ? 4.71 * (chars / words) + 0.5 * (words / Math.max(1, sentences)) - 21.43 : 0

const isAdverb = (w: string) =>
  QUALIFIERS.has(w) || (w.length > 4 && w.endsWith('ly') && !NOT_ADVERBS.has(w))

const isParticiple = (w: string) =>
  IRREGULAR.has(w) || (w.length > 4 && w.endsWith('ed') && !NOT_PARTICIPLES.has(w))

export function analyze(toks: Tok[]): Report {
  const cls: string[] = new Array(toks.length).fill('')
  const marks: Mark[] = []
  const counts = { adverb: 0, passive: 0, complex: 0, hard: 0, vhard: 0 }
  const ws = toks.flatMap((t, i) => (t.k === 'w' ? [i] : []))
  const lw = ws.map((i) => norm(toks[i].t))
  // Two words are in one phrase only if nothing but spaces sits between them.
  const joined = (p: number) => toks.slice(ws[p] + 1, ws[p + 1]).every((t) => t.k === 's')

  const taken = new Set<number>()
  const mark = (kind: MarkKind, p: number, q: number, simpler?: string[]) => {
    for (let k = p; k <= q; k++) if (taken.has(k)) return
    for (let k = p; k <= q; k++) taken.add(k)
    const m: Mark = { kind, a: ws[p], b: ws[q], ...(simpler && { simpler }) }
    marks.push(m)
    counts[kind]++
  }

  // Complex phrases first: they carry a fix, so they win over the other marks.
  for (let p = 0; p < ws.length; p++) {
    for (let n = Math.min(MAX_PHRASE, ws.length - p); n > 0; n--) {
      let ok = true
      for (let k = p; k < p + n - 1; k++) if (!joined(k)) ok = false
      if (!ok) continue
      const hit = COMPLEX[lw.slice(p, p + n).join(' ')]
      if (hit) {
        mark('complex', p, p + n - 1, hit)
        p += n - 1
        break
      }
    }
  }

  for (let p = 0; p < ws.length; p++) {
    if (!BE.has(lw[p])) continue
    let q = p + 1
    while (q < ws.length && q - p <= 2 && BETWEEN.has(lw[q]) && joined(q - 1)) q++
    if (q < ws.length && joined(q - 1) && isParticiple(lw[q]) && !(lw[q] === 'being' && q === p + 1)) {
      mark('passive', p, q)
      p = q
    }
  }

  for (let p = 0; p < ws.length; p++) if (isAdverb(lw[p])) mark('adverb', p, p)

  for (const m of marks) for (let i = m.a; i <= m.b; i++) cls[i] = `cl-${m.kind}`

  // Sentences end at . ! ? or a blank line.
  const sentences: Sentence[] = []
  let start = -1
  let words = 0
  let chars = 0
  const close = (end: number) => {
    if (start >= 0 && words) {
      const grade = ari(chars, words, 1)
      const level = words >= 14 && grade >= 14 ? 'vhard' : words >= 14 && grade >= 10 ? 'hard' : ''
      sentences.push({ a: start, b: end, words, grade, level })
    }
    start = -1
    words = 0
    chars = 0
  }
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i]
    if (t.k === 'w') {
      if (start < 0) start = i
      words++
      chars += letters(t.t)
    } else if (t.k === 'p' && /[.!?…]/.test(t.t)) {
      // Keep closing quotes and brackets with their sentence.
      let end = i
      while (toks[end + 1]?.k === 'p' && /["'”’)\]]/.test(toks[end + 1].t)) end++
      close(end)
      i = end
    } else if (t.k === 'n' && toks[i + 1]?.k === 'n') {
      close(i - 1)
    }
  }
  close(toks.length - 1)

  for (const s of sentences) {
    if (!s.level) continue
    counts[s.level]++
    for (let i = s.a; i <= s.b; i++) cls[i] = `${cls[i]} cl-${s.level}`.trim()
  }

  const totalChars = ws.reduce((n, i) => n + letters(toks[i].t), 0)
  const grade = ws.length ? Math.max(1, Math.round(ari(totalChars, ws.length, sentences.length))) : 0
  return { words: ws.length, grade, marks, sentences, cls, counts }
}

const matchCase = (rep: string, like: string) =>
  rep && /^[A-Z]/.test(like) ? rep[0].toUpperCase() + rep.slice(1) : rep

/** The text with a mark's tokens replaced by `rep`. */
export function rewrite(toks: Tok[], m: Mark, rep: string): string {
  let out = toText(replaceSpan(toks, m.a, m.b, matchCase(rep, toks[m.a].t)).toks)
  // A cut at the very start leaves a lowercase first word; lift it.
  if (!rep && m.a === 0) out = out.replace(/^(\s*)(\p{Ll})/u, (_, s: string, c: string) => s + c.toUpperCase())
  return out
}

/**
 * Plainer options for the open span tokA..tokB, from any mark it touches.
 * Each comes with the whole revised text, so a phrase can be fixed from any
 * word inside it.
 */
export function clarityOptions(
  toks: Tok[],
  report: Report,
  tokA: number,
  tokB: number,
): { text: string; full: string; nuance: 'clarity' }[] {
  const out: { text: string; full: string; nuance: 'clarity' }[] = []
  for (const m of report.marks) {
    if (m.b < tokA || m.a > tokB) continue
    const reps = m.kind === 'complex' ? (m.simpler ?? []) : m.kind === 'adverb' ? [''] : []
    for (const rep of reps) {
      out.push({ text: matchCase(rep, toks[m.a].t), full: rewrite(toks, m, rep), nuance: 'clarity' })
    }
  }
  return out
}

/** One line per mark, as hints for the model when tightening. */
export function describe(toks: Tok[], report: Report): string[] {
  const span = (a: number, b: number) => toText(toks.slice(a, b + 1))
  const lines = report.marks.map((m) =>
    m.kind === 'adverb'
      ? `adverb or qualifier: "${span(m.a, m.b)}"`
      : m.kind === 'passive'
        ? `passive voice: "${span(m.a, m.b)}"`
        : `wordy: "${span(m.a, m.b)}" (try "${(m.simpler ?? []).filter(Boolean).join('" or "') || 'cutting it'}")`,
  )
  for (const s of report.sentences)
    if (s.level) lines.push(`${s.level === 'vhard' ? 'very hard' : 'hard'} to read (${s.words} words): "${span(s.a, s.b).trim()}"`)
  return lines.slice(0, 20)
}
