// Times the same small set of jobs on each model, side by side.
//   npm run bench                            every model with a key
//   npm run bench -- gpt-5.4-nano            just these
//   npm run bench -- --samples               also print what each one wrote
import { ENV, MODELS } from '../server/providers.ts'
import { handle, setTracer, type CallTrace } from '../server/sentence.ts'
import { summarize, type Measure } from '../server/speeds.ts'

const AD =
  'Men wanted for hazardous journey. Small wages, bitter cold, long months of complete darkness, constant danger, safe return doubtful. Honor and recognition in case of success.'

const alternates = (word: string) => ({ task: 'alternates', text: AD.replace(word, `⟦${word}⟧`), span: word, count: 6 })
const batch = {
  task: 'batch',
  text: AD,
  count: 6,
  targets: [...AD.matchAll(/[a-z]{4,}/gi)].slice(0, 16).map((m) => ({ start: m.index, end: m.index + m[0].length })),
}
const rewrite = (was: string, now: string, sentence: string) => ({
  task: 'rewrite',
  text: AD.replace(was, `⟦${now}⟧`),
  sentence: sentence.replace(was, `⟦${now}⟧`),
  was,
  now,
})
const [first, second] = AD.split(/(?<=\.) /)
const gentle = AD.replace('hazardous', 'gentle')
const starts = [0, gentle.indexOf('Small'), gentle.indexOf('Honor')]
const spread = {
  task: 'spread',
  text: gentle,
  sentences: starts.map((start, i) => ({ start, end: (starts[i + 1] ?? gentle.length + 1) - 1 })),
  changed: 0,
  before: first,
  shift: 'from danger to calm',
}

const JOBS: Record<string, unknown>[] = [
  ...['hazardous', 'bitter', 'complete', 'doubtful', 'success', 'Honor', 'wages', 'darkness', 'danger', 'journey'].map(alternates),
  batch,
  batch,
  batch,
  rewrite('bitter', 'welcome', second),
  rewrite('hazardous', 'gentle', first),
  rewrite('darkness', 'silence', second),
  spread,
  spread,
  spread,
  { task: 'readback', text: AD },
  { task: 'readback', text: AD.replace('danger', 'the the danger') },
  { task: 'complete', text: 'I went to the woods because I wished to' },
]

/** Calls to one model at a time. More would measure its rate limit. */
const LANES = 3

const args = process.argv.slice(2)
const samples = args.includes('--samples')
const names = args.filter((a) => !a.startsWith('--'))
const unknown = names.filter((n) => !MODELS.some((m) => m.model === n))
if (unknown.length) {
  console.error(`Not in server/providers.ts: ${unknown.join(', ')}\nChoose from: ${MODELS.map((m) => m.model).join(', ')}`)
  process.exit(1)
}
const wanted = MODELS.filter((m) => !names.length || names.includes(m.model))
const ready = wanted.filter((m) => process.env[ENV[m.provider].key])
for (const m of wanted) if (!ready.includes(m)) console.log(`Skipping ${m.model}: ${ENV[m.provider].key} is not set`)

const measures: Measure[] = []
const errors = new Map<string, string>()
setTracer((c: CallTrace) => {
  measures.push({
    at: Date.now(),
    model: c.model,
    task: c.task,
    ms: c.total,
    first: c.streamed ? c.first : undefined,
    thinking: c.usage.reasoning,
    cost: c.cost,
    failed: !!c.error,
  })
  if (c.error) errors.set(c.model, c.error)
})
console.info = () => {} // the server's own line per call

const written = new Map<string, string[]>()
await Promise.all(
  ready.map(async (m) => {
    const lines: string[] = []
    let next = 0
    const lane = async () => {
      while (next < JOBS.length) {
        const i = next++
        const job = JOBS[i]
        try {
          const { call: _call, ...out } = await handle(job, undefined, job.task === 'alternates' ? () => {} : undefined, undefined, m.model)
          lines[i] = `${job.task} ${job.span ?? job.now ?? ''}: ${JSON.stringify(out)}`
        } catch (e) {
          lines[i] = `${job.task}: ${e instanceof Error ? e.message : e}`
        }
      }
    }
    await Promise.all(Array.from({ length: LANES }, lane))
    written.set(m.model, lines)
  }),
)

const speeds = summarize(measures)
const secs = (ms?: number) => (ms == null ? '' : `${(ms / 1000).toFixed(2)}s`)
console.table(
  Object.fromEntries(
    ready
      .map((m) => {
        const of = (task: string) => speeds.find((s) => s.model === m.model && s.task === task)
        const one = of('alternates')
        return [
          m.model,
          {
            'first option': secs(one?.first),
            'one word': secs(one?.typical),
            'one word, slow': secs(one?.slow),
            'many words': secs(of('batch')?.typical),
            rewrite: secs(of('rewrite')?.typical),
            spread: secs(of('spread')?.typical),
            thinking: Math.round(speeds.filter((s) => s.model === m.model).reduce((n, s) => n + s.thinking * s.count, 0) / JOBS.length),
            '$ per 1,000 words': one?.cost?.toFixed(2),
            failed: speeds.filter((s) => s.model === m.model).reduce((n, s) => n + s.failed, 0),
          },
        ] as const
      })
      .sort((a, b) => parseFloat(a[1]['one word'] || '99') - parseFloat(b[1]['one word'] || '99')),
  ),
)
for (const [model, error] of errors) console.log(`${model}: ${error}`)
if (samples) for (const [model, lines] of written) console.log(`\n${model}\n  ${lines.join('\n  ')}`)
