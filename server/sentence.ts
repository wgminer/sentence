// One endpoint, three small jobs:
//   alternates  - options for the marked word or phrase
//   readback    - checks the text for a mechanical problem and the smallest fix
//   complete    - the next few words, for tab completion while writing
//   tighten     - a clearer, more succinct version of the whole text

// LLM_PROVIDER picks the model service: openai (default) or google.
type Provider = 'openai' | 'google'
const provider = (): Provider => (process.env.LLM_PROVIDER === 'google' ? 'google' : 'openai')
const openaiModel = () => process.env.OPENAI_MODEL || 'gpt-5.4-nano'
const googleModel = () => process.env.GOOGLE_MODEL || 'gemini-flash-latest'

const MAX_TEXT = 4000

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

export interface Alternate {
  text: string
  /** The whole text with this option in place, only when the swap forces a repair nearby. */
  full?: string
}

export interface Readback {
  issue: string
  fixed: string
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
const TAGS = /<\/?(text|span|already_tried|flags)>/gi
const clean = (s: string) => s.replace(TAGS, '').replace(/[\u27E6\u27E7]/g, '').trim()

/** Server-Timing entries for one request, e.g. "llm;dur=812.4, llm-ttfb;dur=640.1". */
export type Timings = string[]

// One line per model call in development, or anywhere with LLM_TIMING=1.
const LOG_TIMING = process.env.LLM_TIMING === '1' || process.env.NODE_ENV !== 'production'

const ms = (n: number) => Math.round(n)

/** Tokens used by one model call. */
export interface Usage {
  in?: number
  cached?: number
  out?: number
  reasoning?: number
}

/** What each provider call hands back, in one shape. */
interface ModelReply {
  model: string
  status: number
  ok: boolean
  ttfb: number
  /** The provider's own processing time, when it reports one. */
  serverMs: number
  text: string
  /** cut: ran out of tokens. declined: refused or blocked for safety. */
  stop: 'ok' | 'cut' | 'declined'
  error?: string
  usage: Usage
}

interface ChatResponse {
  error?: { message?: string }
  usage?: {
    prompt_tokens?: number
    completion_tokens?: number
    prompt_tokens_details?: { cached_tokens?: number }
    completion_tokens_details?: { reasoning_tokens?: number }
  }
  choices?: Array<{
    finish_reason?: string
    message?: { content?: string | null; refusal?: string | null }
  }>
}

/** Called with each new piece of model output when a call streams. */
type OnDelta = (chunk: string) => void

/** Yield the data payload of each server-sent event in a streaming response. */
async function* sseData(res: Response): AsyncGenerator<string> {
  const reader = res.body?.getReader()
  if (!reader) return
  const decoder = new TextDecoder()
  let buf = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    buf += decoder.decode(value, { stream: true })
    let nl: number
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim()
      buf = buf.slice(nl + 1)
      if (line.startsWith('data:')) yield line.slice(5).trim()
    }
  }
  const last = buf.trim()
  if (last.startsWith('data:')) yield last.slice(5).trim()
}

const tryJSON = <T>(s: string): T | null => {
  try {
    return JSON.parse(s) as T
  } catch {
    return null
  }
}

interface ChatChunk {
  usage?: ChatResponse['usage']
  choices?: Array<{ finish_reason?: string | null; delta?: { content?: string | null; refusal?: string | null } }>
}

async function callOpenAI(
  system: string,
  user: string,
  schema: Record<string, unknown>,
  onDelta?: OnDelta,
): Promise<ModelReply> {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) throw new HttpError(500, 'OPENAI_API_KEY is not set on the server.')
  const model = openaiModel()
  const effort = process.env.OPENAI_REASONING_EFFORT

  const start = performance.now()
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      response_format: { type: 'json_schema', json_schema: { name: 'result', strict: true, schema } },
      ...(effort && effort !== 'none' && { reasoning_effort: effort }),
      max_completion_tokens: 4000,
      ...(onDelta && { stream: true, stream_options: { include_usage: true } }),
    }),
  })
  const serverMs = Number(res.headers.get('openai-processing-ms')) || 0
  const fail = (data: ChatResponse): ModelReply => ({
    model,
    status: res.status,
    ok: false,
    ttfb: performance.now() - start,
    serverMs,
    text: '',
    stop: 'ok',
    error: res.status === 401 ? 'key' : data.error?.message,
    usage: {},
  })

  if (onDelta) {
    if (!res.ok) return fail((await res.json().catch(() => ({}))) as ChatResponse)
    let ttfb = 0
    let text = ''
    let finish = ''
    let refused = false
    let usage: ChatResponse['usage']
    for await (const data of sseData(res)) {
      if (data === '[DONE]') break
      const chunk = tryJSON<ChatChunk>(data)
      if (!chunk) continue
      if (chunk.usage) usage = chunk.usage
      const c = chunk.choices?.[0]
      if (c?.delta?.refusal) refused = true
      if (c?.finish_reason) finish = c.finish_reason
      const piece = c?.delta?.content
      if (piece) {
        if (!ttfb) ttfb = performance.now() - start
        text += piece
        onDelta(piece)
      }
    }
    return {
      model,
      status: res.status,
      ok: true,
      ttfb: ttfb || performance.now() - start,
      serverMs,
      text,
      stop: refused ? 'declined' : finish === 'length' ? 'cut' : 'ok',
      usage: {
        in: usage?.prompt_tokens,
        cached: usage?.prompt_tokens_details?.cached_tokens,
        out: usage?.completion_tokens,
        reasoning: usage?.completion_tokens_details?.reasoning_tokens,
      },
    }
  }

  const ttfb = performance.now() - start
  const data = (await res.json().catch(() => ({}))) as ChatResponse
  if (!res.ok) return fail(data)
  const choice = data.choices?.[0]
  const u = data.usage
  return {
    model,
    status: res.status,
    ok: true,
    ttfb,
    serverMs,
    text: choice?.message?.content ?? '',
    stop: choice?.message?.refusal ? 'declined' : choice?.finish_reason === 'length' ? 'cut' : 'ok',
    usage: {
      in: u?.prompt_tokens,
      cached: u?.prompt_tokens_details?.cached_tokens,
      out: u?.completion_tokens,
      reasoning: u?.completion_tokens_details?.reasoning_tokens,
    },
  }
}

interface GeminiResponse {
  error?: { message?: string; status?: string; details?: Array<{ reason?: string }> }
  promptFeedback?: { blockReason?: string }
  usageMetadata?: {
    promptTokenCount?: number
    cachedContentTokenCount?: number
    candidatesTokenCount?: number
    thoughtsTokenCount?: number
  }
  candidates?: Array<{
    finishReason?: string
    content?: { parts?: Array<{ text?: string; thought?: boolean }> }
  }>
}

const GEMINI_BLOCKED = new Set(['SAFETY', 'PROHIBITED_CONTENT', 'BLOCKLIST', 'SPII', 'RECITATION'])

const geminiText = (r: GeminiResponse) =>
  (r.candidates?.[0]?.content?.parts ?? [])
    .filter((part) => !part.thought)
    .map((part) => part.text ?? '')
    .join('')

async function callGoogle(
  system: string,
  user: string,
  schema: Record<string, unknown>,
  onDelta?: OnDelta,
): Promise<ModelReply> {
  const apiKey = process.env.GOOGLE_API_KEY
  if (!apiKey) throw new HttpError(500, 'GOOGLE_API_KEY is not set on the server.')
  const model = googleModel()
  const thinking = process.env.GOOGLE_THINKING_LEVEL || 'low'
  const method = onDelta ? 'streamGenerateContent?alt=sse' : 'generateContent'

  const start = performance.now()
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:${method}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: {
          responseMimeType: 'application/json',
          responseJsonSchema: schema,
          maxOutputTokens: 4000,
          ...(thinking !== 'none' && { thinkingConfig: { thinkingLevel: thinking } }),
        },
      }),
    },
  )

  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as GeminiResponse
    const badKey =
      res.status === 401 ||
      res.status === 403 ||
      !!data.error?.details?.some((d) => d.reason === 'API_KEY_INVALID')
    return {
      model,
      status: res.status,
      ok: false,
      ttfb: performance.now() - start,
      serverMs: 0,
      text: '',
      stop: 'ok',
      error: badKey ? 'key' : data.error?.message,
      usage: {},
    }
  }

  let ttfb = 0
  let text = ''
  let last: GeminiResponse = {}
  let blocked = false
  if (onDelta) {
    for await (const data of sseData(res)) {
      const chunk = tryJSON<GeminiResponse>(data)
      if (!chunk) continue
      if (chunk.promptFeedback?.blockReason) blocked = true
      if (chunk.usageMetadata) last = { ...last, usageMetadata: chunk.usageMetadata }
      if (chunk.candidates?.[0]?.finishReason) last = { ...last, candidates: chunk.candidates }
      const piece = geminiText(chunk)
      if (piece) {
        if (!ttfb) ttfb = performance.now() - start
        text += piece
        onDelta(piece)
      }
    }
  } else {
    ttfb = performance.now() - start
    last = (await res.json().catch(() => ({}))) as GeminiResponse
    text = geminiText(last)
    blocked = !!last.promptFeedback?.blockReason
  }

  const finish = last.candidates?.[0]?.finishReason ?? ''
  const u = last.usageMetadata
  return {
    model,
    status: res.status,
    ok: true,
    ttfb: ttfb || performance.now() - start,
    serverMs: 0,
    text,
    stop: blocked || GEMINI_BLOCKED.has(finish) ? 'declined' : finish === 'MAX_TOKENS' ? 'cut' : 'ok',
    usage: {
      in: u?.promptTokenCount,
      cached: u?.cachedContentTokenCount,
      out: u?.candidatesTokenCount,
      reasoning: u?.thoughtsTokenCount,
    },
  }
}

async function callJSON<T>(
  task: string,
  system: string,
  user: string,
  schema: Record<string, unknown>,
  timings?: Timings,
  onDelta?: OnDelta,
  onUsage?: (u: Usage) => void,
): Promise<T> {
  const which = provider()
  const start = performance.now()
  const r = await (which === 'google' ? callGoogle : callOpenAI)(system, user, schema, onDelta)
  const total = performance.now() - start
  onUsage?.(r.usage)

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

const ALTERNATES_SYSTEM = `You are the second reader for a writer who is choosing every word of a short piece of writing by hand. Usually it is a single sentence; sometimes a few lines of verse. The span they are reconsidering is marked ⟦like this⟧. Offer replacements for that span only.

Each option has two fields:
- text: only the words that replace the marked span. Never repeat words that sit just outside the brackets. If the text reads "a ⟦small⟧ argument", the option is "quiet", not "a quiet" or "quiet argument".
- full: usually an empty string. Fill it only when dropping the option into the span leaves something wrong outside it: "a" to "an", a verb agreeing with a new subject, a pronoun, a preposition or connective that no longer fits. Then full is the entire text with the option in place, without the brackets, and the smallest repair made: at most three words outside the span, everything else exactly as written, line breaks included. Don't improve anything else.

Before you return an option, read the text with it in place once, as a stranger would. If it repeats a word, breaks the grammar, or stops making sense and a small repair can't fix that, drop the option.

How to choose options:
- Each option must fit the marked position: match tense, number, part of speech, capitalization, and the punctuation around it.
- Order options from closest to the current meaning to furthest. Start with two or three near neighbors that differ in connotation, register, or sound. Then options that tilt the meaning. End with one or two bolder reframings a good poet might reach for.
- Every option should change something a careful reader would feel. No filler synonyms, no repeats of the current span, nothing listed in <already_tried>.
- An option may be longer or shorter than the span. Prefer fewer, truer words: plain and concrete over abstract or Latinate, a strong verb over a weak verb propped up by an adverb. When two options say the same thing, keep the shorter one.
- If the text would be better without the span, include one option whose text is an empty string.

Return exactly 8 options, as compact JSON with no extra whitespace.`

const NO_ISSUE = /^(no\b|none\b|n\/a\b|nothing\b|looks (good|fine|correct))/i

const READBACK_SYSTEM = `You proofread a short piece of writing for one thing: a real mechanical problem.

- issue: if the text has one, name it in under 14 words: a repeated or doubled word, broken grammar or agreement, a garbled phrase, a clause that no longer connects to the rest. Unusual word choices, fragments, and line breaks that look deliberate in verse are not problems. Empty string if there is none.
- fixed: if issue is not empty, the whole text with the smallest edit that fixes it, changing as few words as possible and keeping every other character, line break included. Otherwise an empty string.

When there is no problem, both fields are empty strings. Never write "none", "no issues found", or similar.`

const COMPLETE_SYSTEM = `You suggest the next few words for a writer composing a short piece of writing, usually one sentence. Their cursor is at the end of <text>.

- completion: what should come right after the text. One to eight words, stopping at a natural pause. If the sentence is nearly done, finish it.
- If the text ends partway through a word, start by finishing that word, with no leading space. If it ends after a whole word, start with a single space. If it ends with a space, don't start with one.
- Match the writer's voice, tense, and register. Plain words over showy ones, active voice, no filler or hedging. Never repeat what is already written.
- If the text already feels finished, or nothing good comes, return an empty string.`

const TIGHTEN_SYSTEM = `You edit a short piece of writing, usually one sentence, to make it clearer and more succinct, the way a good editor works with a pencil.

- Cut words that add nothing: filler, hedges and qualifiers ("very", "really", "I think"), wordy phrases ("in order to", "due to the fact that"), throat-clearing, and repeats.
- Prefer the active voice, and a strong verb to a weak verb plus an adverb. Prefer short, common words to long or abstract ones.
- If a sentence is long and hard to follow, it's fine to split it.
- Keep the writer's meaning, voice, tense, person, and any deliberate rhythm or imagery. Add no ideas, and don't flatten it into something generic. Keep line breaks in verse.
- Change only what it takes. If the text is already clear and tight, return it unchanged.

<flags> lists what an automatic checker noticed. Treat them as hints, not orders: fix the ones that matter and ignore the rest.

- text: the revised text.
- note: under 12 words on what you changed, like "Cut 'in order to'; made the verb active." Empty if unchanged.`

const tightenSchema = {
  type: 'object',
  properties: { text: { type: 'string' }, note: { type: 'string' } },
  required: ['text', 'note'],
  additionalProperties: false,
}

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

const readbackSchema = {
  type: 'object',
  properties: {
    issue: { type: 'string' },
    fixed: { type: 'string' },
  },
  required: ['issue', 'fixed'],
  additionalProperties: false,
}

const completeSchema = {
  type: 'object',
  properties: { completion: { type: 'string' } },
  required: ['completion'],
  additionalProperties: false,
}

/** Pass `timings` to collect Server-Timing entries for the response header. */
/** Streamed output, one object per line: {alternate}, then {done}. */
export type Emit = (obj: Record<string, unknown>) => void

/**
 * Pass `timings` to collect Server-Timing entries for the response header.
 * Pass `emit` with an alternates request to stream each option as it arrives.
 * `onUsage` gets the token counts of each model call.
 */
export async function handle(
  body: Record<string, unknown>,
  timings?: Timings,
  emit?: Emit,
  onUsage?: (u: Usage) => void,
): Promise<unknown> {
  const task = body?.task

  if (task === 'alternates') {
    const text = str(body.text, MAX_TEXT, 'text', true)
    const span = str(body.span, 400, 'span', true)
    const tried = strList(body.tried, 30, 200)
    const user = tag('text', text) + tag('span', span) + tag('already_tried', tried.join('\n'))
    const seen = new Set([span.trim().toLowerCase()])
    const alternates: Alternate[] = []
    // Clean, drop repeats, and keep at most nine, whether streamed or not.
    const accept = (raw: unknown) => {
      const a = raw as Partial<Alternate>
      if (typeof a?.text !== 'string' || alternates.length >= 9) return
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
      ALTERNATES_SYSTEM,
      user,
      alternatesSchema,
      timings,
      emit ? itemStream(accept) : undefined,
      onUsage,
    )
    out.alternates.forEach(accept)
    return { alternates }
  }

  if (task === 'batch') {
    // Options for many single words at once, so any of them opens instantly.
    const text = str(body.text, MAX_TEXT, 'text', true)
    const count = Math.max(3, Math.min(8, Number(body.count) || 6))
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
      onUsage,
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

  if (task === 'readback') {
    const text = str(body.text, MAX_TEXT, 'text', true)
    const out = await callJSON<Readback>('readback', READBACK_SYSTEM, tag('text', text), readbackSchema, timings, undefined, onUsage)
    // Only report a problem that comes with a real fix. Models sometimes fill
    // issue with "no issues found" instead of leaving it empty.
    const issue = out.issue.trim()
    const fixed = clean(out.fixed)
    if (!issue || NO_ISSUE.test(issue) || !fixed || fixed === text.trim()) return { issue: '', fixed: '' }
    return { issue, fixed }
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
      onUsage,
    )
    // Keep the model's leading space (it decides whether a word is being finished),
    // but never double one up.
    let completion = out.completion.replace(TAGS, '').replace(/\s+$/, '').replace(/\n/g, ' ')
    if (/\s$/.test(text)) completion = completion.trimStart()
    return { completion }
  }

  if (task === 'tighten') {
    const text = str(body.text, MAX_TEXT, 'text', true)
    const flags = strList(body.flags, 20, 400)
    const out = await callJSON<{ text: string; note: string }>(
      'tighten',
      TIGHTEN_SYSTEM,
      tag('text', text) + tag('flags', flags.join('\n')),
      tightenSchema,
      timings,
      undefined,
      onUsage,
    )
    const revised = clean(out.text)
    if (!revised || revised === text.trim()) return { text: '', note: '' }
    return { text: revised, note: out.note.trim() }
  }

  throw new HttpError(400, 'Unknown task')
}
