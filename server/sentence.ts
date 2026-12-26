// One endpoint, a few small jobs:
//   alternates  - options for the marked word or phrase
//   batch       - options for many single words at once
//   rewrite     - one sentence recast around a word the writer just chose
//   spread      - the other sentences that change reaches, each rewritten
//   readback    - small edits, sorted by rule: mistakes, filler, plainer words, repeats
//   complete    - the next few words, for tab completion while writing

import { RULES, placeEdits, type RawEdit } from './edits.ts'
import { HttpError, callModel, pickModel, tryJSON, type OnDelta, type Provider, type Usage } from './providers.ts'

export { HttpError, type Usage }

const MAX_TEXT = 4000

export interface Alternate {
  text: string
  /** The whole text with this option in place, only when the swap forces a repair nearby. */
  full?: string
}

const str = (v: unknown, max: number, field: string, required = false): string => {
  if (v == null || v === '') {
    if (required) throw new HttpError(400, `${field} is required`)
    return ''
  }
  if (typeof v !== 'string') throw new HttpError(400, `${field} must be a string`)
  if (v.length > max) throw new HttpError(413, `${field} is too long`)
  return v
}

const strList = (v: unknown, maxItems: number, maxLen: number): string[] =>
  Array.isArray(v)
    ? v
        .filter((s): s is string => typeof s === 'string')
        .slice(0, maxItems)
        .map((s) => s.slice(0, maxLen))
    : []

const tag = (name: string, value: string) => (value ? `<${name}>\n${value}\n</${name}>\n` : '')

/** Remove anything from our prompt format the model may have copied into its output. */
const TAGS = /<\/?(text|span|already_tried|sentence|old_word|new_word|keep|before|after|shift|piece)>/gi
const clean = (s: string) => s.replace(TAGS, '').replace(/[\u27E6\u27E7]/g, '').trim()

/** A rewritten sentence never brings in line breaks of its own. */
const oneLine = (s: string) => clean(s).replace(/\s*\n\s*/g, ' ')

/** Server-Timing entries for one request, e.g. "llm;dur=812.4, llm-ttfb;dur=640.1". */
export type Timings = string[]

// One line per model call in development, or anywhere with LLM_TIMING=1.
const LOG_TIMING = process.env.LLM_TIMING === '1' || process.env.NODE_ENV !== 'production'

const ms = (n: number) => Math.round(n)

/** One model call in full, for the About and dev panels. */
export interface CallTrace {
  id: number
  task: string
  provider: Provider
  model: string
  /** The model's everyday name. */
  label: string
  version?: string
  thinking: string
  streamed: boolean
  /** Milliseconds to the first output, and to the end. */
  first: number
  total: number
  usage: Usage
  /** Dollars, at list price. */
  cost?: number
  system: string
  user: string
  reply: string
  error?: string
}

/** What a reply says about the call behind it. Failed calls get no reply to carry it. */
export type PublicCall = Omit<CallTrace, 'id' | 'error'>

type OnCall = (c: CallTrace) => void

// Every call from everyone, so only the local dev server sets this. Hosted
// versions never keep what people write, and only send it back to its writer.
let onTrace: ((t: CallTrace) => void) | undefined
let traceId = 0
export const setTracer = (fn: (t: CallTrace) => void) => {
  onTrace = fn
}

async function callJSON<T>(
  task: string,
  system: string,
  user: string,
  schema: Record<string, unknown>,
  timings?: Timings,
  onDelta?: OnDelta,
  onCall?: OnCall,
  modelId?: string,
): Promise<T> {
  const spec = pickModel(modelId)
  const which = spec.provider
  const start = performance.now()
  const r = await callModel(spec, system, user, schema, onDelta)
  const total = performance.now() - start
  const trace: CallTrace = {
    id: ++traceId,
    task,
    provider: which,
    model: r.model,
    label: spec.label,
    version: r.version,
    thinking: spec.effort || 'default',
    cost: r.usage.in != null && spec.price ? (r.usage.in * spec.price[0] + (r.usage.out ?? 0) * spec.price[1]) / 1e6 : undefined,
    streamed: !!onDelta,
    first: r.ttfb,
    total,
    usage: r.usage,
    system,
    user,
    reply: r.text,
    error: r.ok ? undefined : r.error || `status ${r.status}`,
  }
  onCall?.(trace)
  onTrace?.(trace)

  timings?.push(
    `llm;desc="${which} ${task}";dur=${total.toFixed(1)}`,
    `llm-ttfb;dur=${r.ttfb.toFixed(1)}`,
    ...(r.serverMs ? [`llm-server;dur=${r.serverMs}`] : []),
  )
  if (LOG_TIMING) {
    const u = r.usage
    console.info(
      `[llm] ${task}${onDelta ? ' (stream)' : ''} ${r.status} total=${ms(total)}ms ttfb=${ms(r.ttfb)}ms` +
        ` server=${r.serverMs || '?'}ms in=${u.in ?? '?'} cached=${u.cached ?? 0} out=${u.out ?? '?'}` +
        ` reasoning=${u.reasoning ?? 0} model=${which}/${r.model}`,
    )
  }

  if (!r.ok) {
    if (r.status === 429) throw new HttpError(429, 'Too many requests. Give it a moment.')
    if (r.error === 'key') throw new HttpError(500, 'The server API key was rejected.')
    throw new HttpError(502, `Model error: ${r.error || `status ${r.status}`}`)
  }
  if (r.stop === 'declined') throw new HttpError(422, 'The model declined to work on this text.')
  if (r.stop === 'cut') throw new HttpError(502, 'The response was cut off. Try again.')
  try {
    return JSON.parse(r.text) as T
  } catch {
    throw new HttpError(502, 'The model returned something unreadable. Try again.')
  }
}

/**
 * Pull finished objects out of a JSON array as it streams in. For output shaped
 * like {"list":[{...},{...}]}, each {...} is handed over once its closing brace
 * arrives, so the first option can show before the rest are written.
 */
function itemStream(onItem: (item: unknown) => void): OnDelta {
  let buf = ''
  let depth = 0
  let inString = false
  let escaped = false
  let start = -1
  return (chunk) => {
    const from = buf.length
    buf += chunk
    for (let i = from; i < buf.length; i++) {
      const c = buf[i]
      if (inString) {
        if (escaped) escaped = false
        else if (c === '\\') escaped = true
        else if (c === '"') inString = false
        continue
      }
      if (c === '"') inString = true
      else if (c === '{' || c === '[') {
        depth++
        if (c === '{' && depth === 3) start = i
      } else if (c === '}' || c === ']') {
        if (c === '}' && depth === 3 && start >= 0) {
          const item = tryJSON(buf.slice(start, i + 1))
          if (item) onItem(item)
          start = -1
        }
        depth--
      }
    }
  }
}

const alternatesSystem = (count: number) => `You are the second reader for a writer who is choosing every word of a short piece of writing by hand. Usually it is a single sentence; sometimes a few lines of verse. The span they are reconsidering is marked ⟦like this⟧. Offer replacements for that span only.

Each option has two fields:
- text: only the words that replace the marked span. Never repeat words that sit just outside the brackets. If the text reads "a ⟦small⟧ argument", the option is "quiet", not "a quiet" or "quiet argument".
- full: usually an empty string. Fill it only when dropping the option into the span leaves something wrong outside it: "a" to "an", a verb agreeing with a new subject, a pronoun, a preposition or connective that no longer fits. Then full is the entire text with the option in place, without the brackets, and the smallest repair made: at most three words outside the span, everything else exactly as written, line breaks included. Don't improve anything else.

Before you return an option, read the text with it in place once, as a stranger would. If it repeats a word, breaks the grammar, or stops making sense and a small repair can't fix that, drop the option.

How to choose options:
- Each option must fit the marked position: match tense, number, part of speech, capitalization, and the punctuation around it.
- Order options from closest to the current meaning to furthest. Start with two or three near neighbors that differ in connotation, register, or sound. Then options that tilt the meaning. End with one or two bolder reframings a good poet might reach for.
- Every option should change something a careful reader would feel. No filler synonyms, no repeats of the current span, nothing listed in <already_tried>.
- An option may be longer or shorter than the span. Prefer fewer, truer words: plain and concrete over abstract or Latinate, a strong verb over a weak verb propped up by an adverb. When two options say the same thing, keep the shorter one.
- After the replacements, add one last option that cuts the span: text is an empty string. The repair rule for full applies to it too.

Return exactly ${count} replacements and then the cut, as compact JSON with no extra whitespace.`

/** Replacements to ask for per word: 3 to 8, or 6 when the request doesn't say. */
const optionCount = (v: unknown) => Math.max(3, Math.min(8, Math.round(Number(v)) || 6))

const REWRITE_SYSTEM = `A writer is choosing every word of a short piece by hand. They just changed one word or phrase in one sentence, marked \u27E6like this\u27E7. A sentence is one complete thought, so a new word in it means a new thought. Work out how the thought moved, then write the sentence that thought deserves.

- shift: how the meaning moved from the old word to the new one, in under 12 words.
- sentence: the sentence recast around the marked words. Keep the new words exactly as written and never go back to the old ones. Everything else is open: other word choices, order, rhythm, images. Carry the shift through all of it, so no part still belongs to the old word. If the shift is tiny, change little.
- <keep> lists words the writer chose by hand earlier. Each one stays in the sentence exactly as written.

Keep the writer's voice, their point of view and roughly the length. Don't add facts. <text> is context; don't rewrite the rest of it. No brackets in the answer.`

const SPREAD_SYSTEM = `A writer changed one sentence in a short piece. You get the sentence before and after, how its meaning shifted, and the whole piece as numbered sentences with the change in place. Find the other sentences the change reaches, and rewrite only those.

- A sentence is reached when it now contradicts the changed one, refers to something that is gone or different, repeats it, or clashes with a clear shift in tone or point of view. Being on the same subject is not enough.
- Most changes reach nothing. An empty list is a good answer.
- Make each rewrite as small as it can be. Keep the writer's voice and add no new facts or ideas.
- <keep> lists words the writer chose by hand. Leave them exactly as written wherever they appear.
- Never return the changed sentence itself.

For each one give its number, the new sentence, and why in under 10 words.`

const READBACK_SYSTEM = `You copyedit a short piece of writing by suggesting small separate edits. The writer looks at each rule's edits on their own and decides whether to take them. You never rewrite: a sentence keeps its structure, its order and its voice.

Every edit belongs to one rule:
- mistakes: real errors only. Spelling, typos, the wrong word of a pair that sounds alike (its/it's), agreement, tense that slips, articles, missing or doubled words, apostrophes, commas, end marks, capitals, spacing. Find every one.
- filler: words that add nothing. Only ever cut or shorten; never swap in a different word. Cut empty intensifiers (really, very, basically, actually, kind of), spoken stumbles (um, like, you know), and words that say the same thing twice ("end result", "past history"). Shorten padded phrases: "in order to" to "to", "due to the fact that" to "because".
- plain: a showy, formal or jargon word where a shorter everyday one means the same: "utilize" to "use", "commence" to "start", "leverage" to "use".
- repeats: the same uncommon word used again close by, where it reads as an accident. Replace the later one.

Leave alone:
- For mistakes, choices that look deliberate: fragments and clipped phrases with no verb or article ("Men wanted for long journey."), verse, line breaks, all lowercase throughout, dialect, slang, starting with "And" or "But", British or American spelling, a serial comma or its absence, invented words and names. When you can't tell a mistake from a choice, it is a choice.
- For the other rules, any word that does work: "I think", "maybe" and "might" when the writer is unsure or being polite, "just" meaning "only" or "recently" ("I just got home"), a word that carries tone, an exact or technical term, repetition for rhythm or emphasis, quotations, literary or historical writing. Suggest an edit only when most careful editors would make it. Good writing often needs none.

Each edit has:
- rule: one of the four names.
- from: the words to change, copied exactly from the text, with their punctuation. Keep it to the words that change. Add a neighboring word or two only if the same words appear elsewhere in the text.
- to: what replaces them. One or two words where possible, or an empty string to cut them. The text around it must still read right, so when a cut leaves a stray comma, or a new first word that needs a capital, include that part in both from and to: "Basically, we" to "We".

One edit per change: two misspelled words are two edits, even side by side. If nothing needs changing, edits is an empty list.`

const COMPLETE_SYSTEM = `You suggest the next few words for a writer composing a short piece of writing, usually one sentence. Their cursor is at the end of <text>.

- completion: what should come right after the text. One to eight words, stopping at a natural pause. If the sentence is nearly done, finish it.
- If the text ends partway through a word, start by finishing that word, with no leading space. If it ends after a whole word, start with a single space. If it ends with a space, don't start with one.
- Match the writer's voice, tense, and register. Plain words over showy ones, active voice, no filler or hedging. Never repeat what is already written.
- If the text already feels finished, or nothing good comes, return an empty string.`

const alternatesSchema = {
  type: 'object',
  properties: {
    alternates: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string' },
          full: { type: 'string' },
        },
        required: ['text', 'full'],
        additionalProperties: false,
      },
    },
  },
  required: ['alternates'],
  additionalProperties: false,
}

const batchSystem = (count: number) => `You are the second reader for a writer choosing every word of a short piece of writing by hand. Several words are marked like \u27E6n word\u27E7, where n is a number. For each marked word, offer ${count} replacements.

- Each option replaces only that word, and must fit its position exactly as written: tense, number, part of speech, capitalization. Never include neighboring words.
- Order options from closest to the current meaning to furthest: near neighbors that differ in connotation, register, or sound first, then ones that tilt the meaning, then one bolder reframing.
- Every option should change something a careful reader would feel. No filler synonyms, no repeats of the word itself.
- Answer every marked word, by its number.

Return compact JSON with no extra whitespace.`

const batchSchema = {
  type: 'object',
  properties: {
    words: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          n: { type: 'integer' },
          options: { type: 'array', items: { type: 'string' } },
        },
        required: ['n', 'options'],
        additionalProperties: false,
      },
    },
  },
  required: ['words'],
  additionalProperties: false,
}

const rewriteSchema = {
  type: 'object',
  properties: { shift: { type: 'string' }, sentence: { type: 'string' } },
  required: ['shift', 'sentence'],
  additionalProperties: false,
}

const spreadSchema = {
  type: 'object',
  properties: {
    changes: {
      type: 'array',
      items: {
        type: 'object',
        properties: { n: { type: 'integer' }, sentence: { type: 'string' }, why: { type: 'string' } },
        required: ['n', 'sentence', 'why'],
        additionalProperties: false,
      },
    },
  },
  required: ['changes'],
  additionalProperties: false,
}

const readbackSchema = {
  type: 'object',
  properties: {
    edits: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          rule: { type: 'string', enum: [...RULES] },
          from: { type: 'string' },
          to: { type: 'string' },
        },
        required: ['rule', 'from', 'to'],
        additionalProperties: false,
      },
    },
  },
  required: ['edits'],
  additionalProperties: false,
}

const completeSchema = {
  type: 'object',
  properties: { completion: { type: 'string' } },
  required: ['completion'],
  additionalProperties: false,
}

/** Streamed output, one object per line: {alternate}, then {done}. */
export type Emit = (obj: Record<string, unknown>) => void

/**
 * Pass `timings` to collect Server-Timing entries for the response header.
 * Pass `emit` with an alternates request to stream each option as it arrives.
 * `onCall` gets each model call once it ends, with its token counts.
 * `modelId` picks a model from the list in providers.ts. Never pass a visitor's
 * choice here on a public server; it decides what a call costs.
 * The result carries the call behind it as `call`, for the About panel.
 */
export async function handle(
  body: Record<string, unknown>,
  timings?: Timings,
  emit?: Emit,
  onCall?: OnCall,
  modelId?: string,
): Promise<Record<string, unknown>> {
  let call: PublicCall | undefined
  const result = await run(
    body,
    timings,
    emit,
    (c) => {
      const { id: _id, error: _error, ...rest } = c
      call = rest
      onCall?.(c)
    },
    modelId,
  )
  return call ? { ...result, call } : result
}

async function run(
  body: Record<string, unknown>,
  timings?: Timings,
  emit?: Emit,
  onCall?: OnCall,
  modelId?: string,
): Promise<Record<string, unknown>> {
  const task = body?.task

  if (task === 'alternates') {
    const text = str(body.text, MAX_TEXT, 'text', true)
    const span = str(body.span, 400, 'span', true)
    const tried = strList(body.tried, 30, 200)
    const count = optionCount(body.count)
    const user = tag('text', text) + tag('span', span) + tag('already_tried', tried.join('\n'))
    const seen = new Set([span.trim().toLowerCase()])
    const alternates: Alternate[] = []
    // Clean, drop repeats, and keep at most the replacements and the cut, whether streamed or not.
    const accept = (raw: unknown) => {
      const a = raw as Partial<Alternate>
      if (typeof a?.text !== 'string' || alternates.length > count) return
      const option: Alternate = { text: clean(a.text) }
      const full = clean(typeof a.full === 'string' ? a.full : '')
      if (full) option.full = full
      const k = option.text.toLowerCase()
      if (seen.has(k)) return
      seen.add(k)
      alternates.push(option)
      emit?.({ alternate: option })
    }
    const out = await callJSON<{ alternates: Alternate[] }>(
      'alternates',
      alternatesSystem(count),
      user,
      alternatesSchema,
      timings,
      emit ? itemStream(accept) : undefined,
      onCall,
      modelId,
    )
    out.alternates.forEach(accept)
    return { alternates }
  }

  if (task === 'batch') {
    // Options for many single words at once, so any of them opens instantly.
    const text = str(body.text, MAX_TEXT, 'text', true)
    const count = optionCount(body.count)
    const targets = (Array.isArray(body.targets) ? body.targets : [])
      .map((t) => t as { start?: unknown; end?: unknown })
      .filter((t): t is { start: number; end: number } => Number.isInteger(t.start) && Number.isInteger(t.end))
      .filter((t) => t.start >= 0 && t.end > t.start && t.end <= text.length)
      .sort((x, y) => x.start - y.start)
      .filter((t, i, all) => i === 0 || t.start >= all[i - 1].end)
      .slice(0, 16)
    if (!targets.length) return { words: [] }
    let marked = ''
    let at = 0
    targets.forEach((t, i) => {
      marked += text.slice(at, t.start) + `\u27E6${i + 1} ${text.slice(t.start, t.end)}\u27E7`
      at = t.end
    })
    marked += text.slice(at)
    const out = await callJSON<{ words: Array<{ n: number; options: string[] }> }>(
      'batch',
      batchSystem(count),
      tag('text', marked),
      batchSchema,
      timings,
      undefined,
      onCall,
      modelId,
    )
    const words = targets.map((t) => {
      const span = text.slice(t.start, t.end)
      const seen = new Set([span.trim().toLowerCase()])
      const hit = out.words.find((w) => w.n === targets.indexOf(t) + 1)
      const options = (hit?.options ?? [])
        .map((o) => clean(o).replace(/^\d+\s+/, ''))
        .filter((o) => {
          const k = o.toLowerCase()
          if (seen.has(k)) return false
          seen.add(k)
          return true
        })
        .slice(0, count)
      return { start: t.start, end: t.end, options }
    })
    return { words }
  }

  if (task === 'rewrite') {
    // text and sentence both arrive with the new words marked.
    const text = str(body.text, MAX_TEXT, 'text', true)
    const sentence = str(body.sentence, MAX_TEXT, 'sentence', true)
    const user =
      tag('text', text) +
      tag('sentence', sentence) +
      tag('old_word', str(body.was, 400, 'was', true)) +
      tag('new_word', str(body.now, 400, 'now', true)) +
      tag('keep', strList(body.keep, 40, 200).join('\n'))
    const out = await callJSON<{ shift: string; sentence: string }>(
      'rewrite',
      REWRITE_SYSTEM,
      user,
      rewriteSchema,
      timings,
      undefined,
      onCall,
      modelId,
    )
    return { shift: clean(out.shift), sentence: oneLine(out.sentence) }
  }

  if (task === 'spread') {
    const text = str(body.text, MAX_TEXT, 'text', true)
    const sentences = (Array.isArray(body.sentences) ? body.sentences : [])
      .map((r) => r as { start?: unknown; end?: unknown })
      .filter((r): r is { start: number; end: number } => Number.isInteger(r.start) && Number.isInteger(r.end))
      .filter((r) => r.start >= 0 && r.end > r.start && r.end <= text.length)
      .slice(0, 80)
      .map((r) => text.slice(r.start, r.end))
    const changed = Number(body.changed)
    if (!sentences[changed]) throw new HttpError(400, 'changed must be the index of a sentence')
    const user =
      tag('before', str(body.before, MAX_TEXT, 'before', true)) +
      tag('after', sentences[changed]) +
      tag('shift', str(body.shift, 400, 'shift')) +
      tag('piece', sentences.map((s, i) => `${i + 1}. ${s}`).join('\n')) +
      tag('keep', strList(body.keep, 40, 200).join('\n'))
    const out = await callJSON<{ changes: Array<{ n: number; sentence: string; why: string }> }>(
      'spread',
      SPREAD_SYSTEM,
      user,
      spreadSchema,
      timings,
      undefined,
      onCall,
      modelId,
    )
    const seen = new Set([changed])
    const changes = out.changes.flatMap((c) => {
      const i = c.n - 1
      const sentence = oneLine(c.sentence)
      if (!sentences[i] || seen.has(i) || !sentence || sentence === sentences[i]) return []
      seen.add(i)
      return [{ index: i, sentence, why: clean(c.why) }]
    })
    return { changes }
  }

  if (task === 'readback') {
    const text = str(body.text, MAX_TEXT, 'text', true)
    const out = await callJSON<{ edits: RawEdit[] }>(
      'readback',
      READBACK_SYSTEM,
      tag('text', text),
      readbackSchema,
      timings,
      undefined,
      onCall,
      modelId,
    )
    return { edits: placeEdits(text, out.edits) }
  }

  if (task === 'complete') {
    const text = str(body.text, MAX_TEXT, 'text', true)
    // Nothing to add right after a finished sentence; a trailing space asks for another.
    if (/[.!?]["'\u201d\u2019)\]]*$/.test(text)) return { completion: '' }
    const out = await callJSON<{ completion: string }>(
      'complete',
      COMPLETE_SYSTEM,
      tag('text', text),
      completeSchema,
      timings,
      undefined,
      onCall,
      modelId,
    )
    // Keep the model's leading space (it decides whether a word is being finished),
    // but never double one up, or leave one after an opening bracket or quote
    // or before closing punctuation.
    let completion = out.completion.replace(TAGS, '').trimEnd().replace(/\s+/g, ' ')
    if (/(?:\s|[(\[{\u201c\u2018]|(?:^|[\s(\[{])["'])$/.test(text) || /^ [,.;:!?)\]}]/.test(completion)) completion = completion.trimStart()
    return { completion }
  }

  throw new HttpError(400, 'Unknown task')
}
