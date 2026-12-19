// Public API for the hosted app: a Cloudflare Worker around the same handler the
// dev server uses. Every request passes three gates before it can spend money:
//   1. the Origin header must be the site
//   2. a per-visitor rate limit (Cloudflare's rate limiter, keyed by IP)
//   3. a daily budget shared by everyone, kept in one Durable Object
import { DurableObject } from 'cloudflare:workers'
import { handle, HttpError, type Usage } from '../server/sentence.ts'

interface Env {
  BUDGET: DurableObjectNamespace<Budget>
  LIMITER: { limit(opts: { key: string }): Promise<{ success: boolean }> }
  ALLOWED_ORIGIN: string
  DAILY_BUDGET_USD: string
  PRICE_IN_PER_M: string
  PRICE_OUT_PER_M: string
}

const MAX_BODY = 12_000
/** The public app is for a sentence or a few lines, so it takes less than local dev does. */
const MAX_PUBLIC_TEXT = 1200
/** The most one call can return, matching max_completion_tokens in server/sentence.ts. */
const MAX_OUT_TOKENS = 4000
/** Generous allowance for the prompt and schema sent with every call. */
const PROMPT_TOKENS = 1500

const RESTING = 'Sentence has used up its budget for today. It comes back at midnight UTC.'

/**
 * Today's spending in micro-dollars. Each call reserves its worst case up front and
 * settles to the real cost afterwards, so parallel calls can't overshoot the limit.
 * A call that never settles stays counted at its worst case.
 */
export class Budget extends DurableObject<Env> {
  async reserve(amount: number, limit: number): Promise<string | null> {
    const day = new Date().toISOString().slice(0, 10)
    const spent = (await this.ctx.storage.get<number>(day)) ?? 0
    if (spent + amount > limit) return null
    if (!spent) await this.ctx.storage.deleteAll()
    await this.ctx.storage.put(day, spent + amount)
    return day
  }

  async settle(day: string, reserved: number, actual: number): Promise<void> {
    const spent = await this.ctx.storage.get<number>(day)
    if (spent != null) await this.ctx.storage.put(day, Math.max(0, spent - reserved + actual))
  }
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'access-control-allow-origin': env.ALLOWED_ORIGIN,
      'access-control-allow-methods': 'POST, OPTIONS',
      'access-control-allow-headers': 'content-type',
      'access-control-max-age': '86400',
      vary: 'origin',
    }
    const fail = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers })

    if (req.headers.get('origin') !== env.ALLOWED_ORIGIN) return fail(403, 'Not allowed')
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers })
    if (req.method !== 'POST') return fail(405, 'POST only')

    const ip = req.headers.get('cf-connecting-ip') ?? 'unknown'
    if (!(await env.LIMITER.limit({ key: ip })).success) return fail(429, 'Too many requests. Give it a minute.')

    const raw = await req.text()
    if (raw.length > MAX_BODY) return fail(413, 'That text is too long.')
    let body: Record<string, unknown>
    try {
      body = JSON.parse(raw) as Record<string, unknown>
    } catch {
      return fail(400, 'Invalid JSON')
    }
    if (!body || typeof body !== 'object') return fail(400, 'Invalid JSON')
    if (typeof body.text === 'string' && body.text.length > MAX_PUBLIC_TEXT) {
      return fail(413, `Keep it under ${MAX_PUBLIC_TEXT} characters here.`)
    }

    // Dollars per million tokens is the same number as micro-dollars per token.
    const priceIn = Number(env.PRICE_IN_PER_M)
    const priceOut = Number(env.PRICE_OUT_PER_M)
    const worst = Math.ceil((raw.length + PROMPT_TOKENS) * priceIn + MAX_OUT_TOKENS * priceOut)
    const budget = env.BUDGET.get(env.BUDGET.idFromName('shared'))
    const day = await budget.reserve(worst, Number(env.DAILY_BUDGET_USD) * 1_000_000)
    if (!day) return fail(429, RESTING)

    // Stays at the worst case if a model call starts but never reports its tokens.
    let actual = worst
    const onUsage = (u: Usage) => {
      if (u.in != null && u.out != null) actual = Math.ceil(u.in * priceIn + u.out * priceOut)
    }
    const settle = () => budget.settle(day, worst, actual)
    const problem = (err: unknown): [number, string] => {
      if (!(err instanceof HttpError) || err.status >= 500) return [502, 'Something went wrong. Try again.']
      // Rejected by validation before any model call, so it cost nothing.
      if (err.status === 400 || err.status === 413) actual = 0
      return [err.status, err.message]
    }

    if (body.stream && body.task === 'alternates') {
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
      const writer = writable.getWriter()
      const encoder = new TextEncoder()
      // Writes fail once the visitor leaves; the model call still finishes and settles.
      const line = (obj: unknown) => void writer.write(encoder.encode(JSON.stringify(obj) + '\n')).catch(() => {})
      ctx.waitUntil(
        (async () => {
          try {
            const result = (await handle(body, undefined, line, onUsage)) as Record<string, unknown>
            line({ done: true, ...result })
          } catch (err) {
            const [status, error] = problem(err)
            line({ error, status })
          }
          await settle()
          await writer.close().catch(() => {})
        })(),
      )
      return new Response(readable, {
        headers: { ...headers, 'content-type': 'application/x-ndjson', 'cache-control': 'no-cache' },
      })
    }

    try {
      return new Response(JSON.stringify(await handle(body, undefined, undefined, onUsage)), { headers })
    } catch (err) {
      return fail(...problem(err))
    } finally {
      ctx.waitUntil(settle())
    }
  },
}
