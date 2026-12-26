// The model services behind every job in sentence.ts, and the models to choose from.
// Each is one fetch call that takes the same input and returns the same shape.

export type Provider = 'google' | 'openai' | 'anthropic'

export interface ModelSpec {
  provider: Provider
  model: string
  label: string
  /** How hard it thinks before answering, in the provider's own words. Unset sends nothing. */
  effort?: string
  /** Dollars per million tokens, in and out. */
  price?: [number, number]
}

// Each at the least thinking it allows. These jobs are small and someone is
// waiting, and a model left free to think sometimes does so for 20 seconds.
// Prices checked December 2026.
export const MODELS: ModelSpec[] = [
  { provider: 'google', model: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite', effort: 'minimal', price: [0.3, 2.5] },
  { provider: 'google', model: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash', effort: 'minimal', price: [0.75, 3.75] },
  { provider: 'google', model: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', effort: 'low', price: [0.75, 3.75] },
  { provider: 'openai', model: 'gpt-5.4-nano', label: 'GPT-5.4 nano', effort: 'none', price: [0.2, 1.25] },
  { provider: 'openai', model: 'gpt-6-luna', label: 'GPT-6 Luna', effort: 'none', price: [0.1, 0.5] },
  { provider: 'openai', model: 'gpt-5.4-mini', label: 'GPT-5.4 mini', effort: 'none', price: [0.75, 4.5] },
  { provider: 'anthropic', model: 'claude-haiku-5-5', label: 'Claude Haiku 5.5', effort: 'off', price: [0.1, 0.5] },
  { provider: 'anthropic', model: 'claude-sonnet-5-6', label: 'Claude Sonnet 5.6', effort: 'low', price: [2, 10] },
  { provider: 'anthropic', model: 'claude-opus-5-6', label: 'Claude Opus 5.6', effort: 'low', price: [4, 20] },
]

/** The environment variables that hold each provider's key, model and effort. */
export const ENV: Record<Provider, { key: string; model: string; effort: string }> = {
  google: { key: 'GOOGLE_API_KEY', model: 'GOOGLE_MODEL', effort: 'GOOGLE_THINKING_LEVEL' },
  openai: { key: 'OPENAI_API_KEY', model: 'OPENAI_MODEL', effort: 'OPENAI_REASONING_EFFORT' },
  anthropic: { key: 'ANTHROPIC_API_KEY', model: 'ANTHROPIC_MODEL', effort: 'ANTHROPIC_EFFORT' },
}

const DEFAULTS: Record<Provider, string> = {
  google: 'gemini-3.5-flash-lite',
  openai: 'gpt-5.4-nano',
  anthropic: 'claude-haiku-5-5',
}

/** The model a request names, or the one the environment sets: LLM_PROVIDER, then that provider's own settings. */
export function pickModel(id?: string): ModelSpec {
  const named = MODELS.find((m) => m.model === id)
  if (named) return named
  const set = process.env.LLM_PROVIDER as Provider
  const provider = set in ENV ? set : 'openai'
  const model = process.env[ENV[provider].model] || DEFAULTS[provider]
  const known = MODELS.find((m) => m.model === model)
  const effort = process.env[ENV[provider].effort] || known?.effort
  // "none" in the environment means send no setting at all.
  return { label: model, ...known, provider, model, effort: process.env[ENV[provider].effort] === 'none' ? undefined : effort }
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message)
  }
}

/** Tokens used by one model call. `out` includes any thinking, which is billed as output. */
export interface Usage {
  in?: number
  cached?: number
  out?: number
  reasoning?: number
}

/** What each provider call hands back, in one shape. */
export interface ModelReply {
  model: string
  /** The exact model that answered, when the name asked for is an alias. */
  version?: string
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
  model?: string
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
export type OnDelta = (chunk: string) => void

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

export const tryJSON = <T>(s: string): T | null => {
  try {
    return JSON.parse(s) as T
  } catch {
    return null
  }
}

interface ChatChunk {
  model?: string
  usage?: ChatResponse['usage']
  choices?: Array<{ finish_reason?: string | null; delta?: { content?: string | null; refusal?: string | null } }>
}

async function callOpenAI(
  { model, effort }: ModelSpec,
  system: string,
  user: string,
  schema: Record<string, unknown>,
  onDelta?: OnDelta,
): Promise<ModelReply> {
  const apiKey = process.env.OPENAI_API_KEY
  if (!apiKey) throw new HttpError(500, 'OPENAI_API_KEY is not set on the server.')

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
      ...(effort && { reasoning_effort: effort }),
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
    let version: string | undefined
    for await (const data of sseData(res)) {
      if (data === '[DONE]') break
      const chunk = tryJSON<ChatChunk>(data)
      if (!chunk) continue
      if (chunk.usage) usage = chunk.usage
      if (chunk.model) version = chunk.model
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
      version,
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
    version: data.model,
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
  modelVersion?: string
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
  { model, effort }: ModelSpec,
  system: string,
  user: string,
  schema: Record<string, unknown>,
  onDelta?: OnDelta,
): Promise<ModelReply> {
  const apiKey = process.env.GOOGLE_API_KEY
  if (!apiKey) throw new HttpError(500, 'GOOGLE_API_KEY is not set on the server.')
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
          ...(effort && { thinkingConfig: { thinkingLevel: effort } }),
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
      if (chunk.modelVersion) last = { ...last, modelVersion: chunk.modelVersion }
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
    version: last.modelVersion,
    status: res.status,
    ok: true,
    ttfb: ttfb || performance.now() - start,
    serverMs: 0,
    text,
    stop: blocked || GEMINI_BLOCKED.has(finish) ? 'declined' : finish === 'MAX_TOKENS' ? 'cut' : 'ok',
    usage: {
      in: u?.promptTokenCount,
      cached: u?.cachedContentTokenCount,
      out: u && (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0),
      reasoning: u?.thoughtsTokenCount,
    },
  }
}

interface AnthropicUsage {
  input_tokens?: number
  cache_read_input_tokens?: number | null
  cache_creation_input_tokens?: number | null
  output_tokens?: number
}

interface AnthropicMessage {
  model?: string
  stop_reason?: string | null
  content?: Array<{ type: string; text?: string }>
  usage?: AnthropicUsage
  error?: { message?: string }
}

interface AnthropicEvent {
  type: string
  message?: AnthropicMessage
  delta?: { type?: string; text?: string; stop_reason?: string | null }
  usage?: AnthropicUsage
  error?: { message?: string }
}

async function callAnthropic(
  { model, effort }: ModelSpec,
  system: string,
  user: string,
  schema: Record<string, unknown>,
  onDelta?: OnDelta,
): Promise<ModelReply> {
  const apiKey = process.env.ANTHROPIC_API_KEY
  if (!apiKey) throw new HttpError(500, 'ANTHROPIC_API_KEY is not set on the server.')

  const start = performance.now()
  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': apiKey, 'anthropic-version': '2026-10-21' },
    body: JSON.stringify({
      model,
      max_tokens: 4000,
      system,
      messages: [{ role: 'user', content: user }],
      // Only Haiku can turn thinking off. The others think less at a lower effort.
      ...(effort === 'off' && { thinking: { type: 'disabled' } }),
      output_config: {
        ...(effort && { effort: effort === 'off' ? 'low' : effort }),
        format: { type: 'json_schema', schema },
      },
      ...(onDelta && { stream: true }),
    }),
  })

  let ttfb = 0
  let text = ''
  let stop = ''
  let version: string | undefined
  let usage: AnthropicUsage = {}
  let problem = ''
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as AnthropicMessage
    problem = res.status === 401 ? 'key' : data.error?.message || `status ${res.status}`
  } else if (onDelta) {
    for await (const data of sseData(res)) {
      const e = tryJSON<AnthropicEvent>(data)
      if (!e) continue
      if (e.type === 'error') problem = e.error?.message || 'The stream broke off'
      if (e.message) version = e.message.model
      usage = { ...usage, ...e.message?.usage, ...e.usage }
      if (e.delta?.stop_reason) stop = e.delta.stop_reason
      if (e.delta?.type === 'text_delta' && e.delta.text) {
        if (!ttfb) ttfb = performance.now() - start
        text += e.delta.text
        onDelta(e.delta.text)
      }
    }
  } else {
    ttfb = performance.now() - start
    const data = (await res.json().catch(() => ({}))) as AnthropicMessage
    version = data.model
    stop = data.stop_reason ?? ''
    usage = data.usage ?? {}
    text = (data.content ?? []).map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('')
  }
  if (stop === 'schema_enforcement_failed') problem = 'The reply came back in the wrong shape'

  return {
    model,
    version,
    status: res.status,
    ok: !problem,
    ttfb: ttfb || performance.now() - start,
    serverMs: 0,
    text,
    stop: stop === 'refusal' ? 'declined' : stop === 'max_tokens' ? 'cut' : 'ok',
    error: problem || undefined,
    usage: {
      in:
        usage.input_tokens == null
          ? undefined
          : usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
      cached: usage.cache_read_input_tokens ?? undefined,
      out: usage.output_tokens,
    },
  }
}

const CALLS = { google: callGoogle, openai: callOpenAI, anthropic: callAnthropic }

export const callModel = (
  spec: ModelSpec,
  system: string,
  user: string,
  schema: Record<string, unknown>,
  onDelta?: OnDelta,
): Promise<ModelReply> => CALLS[spec.provider](spec, system, user, schema, onDelta)
