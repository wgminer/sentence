// Production adapter: a standard Web `Request -> Response` handler.
// Works as a Vercel function (api/sentence.ts -> /api/sentence) and is easy to
// wrap for Netlify, Cloudflare Workers, or a Firebase HTTPS function.
import { handle, type Timings } from '../server/sentence.ts'

const origin = process.env.ALLOWED_ORIGIN || ''

const headers = (timings: Timings = []): Record<string, string> => ({
  'content-type': 'application/json',
  ...(timings.length ? { 'server-timing': timings.join(', ') } : {}),
  ...(origin
    ? {
        'access-control-allow-origin': origin,
        'access-control-allow-methods': 'POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
        // Lets the cross-origin page read Server-Timing in devtools and the Performance API.
        'timing-allow-origin': origin,
        vary: 'origin',
      }
    : {}),
})

export function OPTIONS(): Response {
  return new Response(null, { status: 204, headers: headers() })
}

export async function POST(req: Request): Promise<Response> {
  const timings: Timings = []
  try {
    const body = (await req.json()) as Record<string, unknown>
    if (body.stream && body.task === 'alternates') return streamed(body)
    const result = await handle(body, timings)
    return new Response(JSON.stringify(result), { status: 200, headers: headers(timings) })
  } catch (err) {
    const status = (err as { status?: number }).status ?? 500
    const message = err instanceof Error ? err.message : 'Something went wrong'
    return new Response(JSON.stringify({ error: message }), { status, headers: headers(timings) })
  }
}

/** One JSON object per line, written as each option arrives. */
function streamed(body: Record<string, unknown>): Response {
  const encoder = new TextEncoder()
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const line = (obj: unknown) => controller.enqueue(encoder.encode(JSON.stringify(obj) + '\n'))
      try {
        const result = (await handle(body, undefined, line)) as Record<string, unknown>
        line({ done: true, ...result })
      } catch (err) {
        const status = (err as { status?: number }).status ?? 500
        line({ error: err instanceof Error ? err.message : 'Something went wrong', status })
      }
      controller.close()
    },
  })
  return new Response(stream, {
    status: 200,
    headers: { ...headers(), 'content-type': 'application/x-ndjson', 'cache-control': 'no-cache' },
  })
}
