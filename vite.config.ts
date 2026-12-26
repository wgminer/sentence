import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import type { IncomingMessage } from 'node:http'
import { ENV, MODELS, pickModel } from './server/providers.ts'
import type { CallTrace } from './server/sentence.ts'
import { record, summarize, type Measure } from './server/speeds.ts'

// Serves POST /api/sentence during local development, using the same
// handler that api/sentence.ts exposes in production.
function sentenceApi(): Plugin {
  return {
    name: 'sentence-api',
    configureServer(server) {
      // The Dev tools panel asks for the models and speeds when it opens, and
      // reports how long each opened word took to show its first option.
      server.ws.on('sentence:hello', (_, client) =>
        client.send('sentence:setup', {
          models: MODELS.map((m) => ({ ...m, needs: process.env[ENV[m.provider].key] ? undefined : ENV[m.provider].key })),
          standard: pickModel().model,
          speeds: summarize(),
        }),
      )
      server.ws.on('sentence:open', (m: { model: string; ms: number; source: string }) => {
        record({ at: Date.now(), model: m.model || pickModel().model, task: 'open', ms: m.ms, source: m.source })
        server.ws.send('sentence:speeds', summarize())
      })
      const onCall = (c: CallTrace) => {
        const m: Measure = {
          at: Date.now(),
          model: c.model,
          task: c.task,
          ms: Math.round(c.total),
          first: c.streamed ? Math.round(c.first) : undefined,
          out: c.usage.out,
          thinking: c.usage.reasoning,
          cost: c.cost,
          failed: c.error ? true : undefined,
        }
        record(m)
        server.ws.send('sentence:call', c)
        server.ws.send('sentence:speeds', summarize())
      }
      server.middlewares.use('/api/sentence', async (req, res) => {
        const timings: string[] = []
        const send = (status: number, body: unknown) => {
          res.statusCode = status
          res.setHeader('content-type', 'application/json')
          if (timings.length) res.setHeader('server-timing', timings.join(', '))
          res.end(JSON.stringify(body))
        }
        if (req.method !== 'POST') return send(405, { error: 'POST only' })
        try {
          const mod = await server.ssrLoadModule('/server/sentence.ts')
          // Each model call, in full, for the Dev tools panel.
          mod.setTracer(onCall)
          const body = JSON.parse((await readBody(req)) || '{}')
          if (body.stream && body.task === 'alternates') {
            // One JSON object per line, written as each option arrives.
            res.statusCode = 200
            res.setHeader('content-type', 'application/x-ndjson')
            res.setHeader('cache-control', 'no-cache')
            const line = (obj: unknown) => res.write(JSON.stringify(obj) + '\n')
            try {
              const result = await mod.handle(body, timings, line, undefined, body.model)
              line({ done: true, ...result })
            } catch (err) {
              const status = (err as { status?: number }).status ?? 500
              line({ error: err instanceof Error ? err.message : 'Something went wrong', status })
            }
            return res.end()
          }
          send(200, await mod.handle(body, timings, undefined, undefined, body.model))
        } catch (err) {
          const status = (err as { status?: number }).status ?? 500
          send(status, { error: err instanceof Error ? err.message : 'Something went wrong' })
        }
      })
    },
  }
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = ''
    req.on('data', (chunk) => (data += chunk))
    req.on('end', () => resolve(data))
    req.on('error', reject)
  })
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  for (const key of [
    'LLM_PROVIDER',
    'OPENAI_API_KEY',
    'OPENAI_MODEL',
    'OPENAI_REASONING_EFFORT',
    'GOOGLE_API_KEY',
    'GOOGLE_MODEL',
    'GOOGLE_THINKING_LEVEL',
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_MODEL',
    'ANTHROPIC_EFFORT',
    'LLM_TIMING',
  ]) {
    if (env[key] && !process.env[key]) process.env[key] = env[key]
  }
  return {
    base: './',
    plugins: [react(), sentenceApi()],
  }
})
