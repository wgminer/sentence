import { defineConfig, loadEnv, type Plugin } from 'vite'
import react from '@vitejs/plugin-react'
import type { IncomingMessage } from 'node:http'

// Serves POST /api/sentence during local development, using the same
// handler that api/sentence.ts exposes in production.
function sentenceApi(): Plugin {
  return {
    name: 'sentence-api',
    configureServer(server) {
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
          const body = JSON.parse((await readBody(req)) || '{}')
          if (body.stream && body.task === 'alternates') {
            // One JSON object per line, written as each option arrives.
            res.statusCode = 200
            res.setHeader('content-type', 'application/x-ndjson')
            res.setHeader('cache-control', 'no-cache')
            const line = (obj: unknown) => res.write(JSON.stringify(obj) + '\n')
            try {
              const result = await mod.handle(body, timings, line)
              line({ done: true, ...result })
            } catch (err) {
              const status = (err as { status?: number }).status ?? 500
              line({ error: err instanceof Error ? err.message : 'Something went wrong', status })
            }
            return res.end()
          }
          send(200, await mod.handle(body, timings))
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
    'LLM_TIMING',
  ]) {
    if (env[key] && !process.env[key]) process.env[key] = env[key]
  }
  return {
    base: './',
    plugins: [react(), sentenceApi()],
  }
})
