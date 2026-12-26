// Keeps the speed of every model call and every opened word while developing, so
// models can be compared over days of real use. Numbers only, never the text.
import { appendFileSync, mkdirSync, readFileSync } from 'node:fs'

const DIR = '.perf'
const FILE = `${DIR}/calls.jsonl`
/** Enough recent history to compare models without old results drowning new ones. */
const RECENT = 200

export interface Measure {
  at: number
  model: string
  /** A model task, or "open" for the wait between opening a word and seeing its first option. */
  task: string
  ms: number
  first?: number
  out?: number
  thinking?: number
  cost?: number
  failed?: boolean
  /** For "open": where the list came from. */
  source?: string
}

export interface Speed {
  model: string
  task: string
  count: number
  failed: number
  /** Half of calls finish within this. */
  typical: number
  /** Nine in ten finish within this. */
  slow: number
  /** Median time to the first output, when it streams. */
  first?: number
  thinking: number
  /** Dollars per 1,000 calls. */
  cost?: number
}

let all: Measure[] | null = null

const load = (): Measure[] => {
  if (all) return all
  try {
    all = readFileSync(FILE, 'utf8')
      .split('\n')
      .filter(Boolean)
      .flatMap((l) => {
        try {
          return [JSON.parse(l) as Measure]
        } catch {
          return []
        }
      })
  } catch {
    all = []
  }
  return all
}

export function record(m: Measure) {
  load().push(m)
  mkdirSync(DIR, { recursive: true })
  appendFileSync(FILE, JSON.stringify(m) + '\n')
}

const at = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.ceil(q * sorted.length) - 1)] ?? 0
const sort = (xs: number[]) => xs.sort((a, b) => a - b)
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0)

export function summarize(measures: Measure[] = load()): Speed[] {
  const groups = new Map<string, Measure[]>()
  for (const m of measures) {
    const key = `${m.model} ${m.task}`
    groups.set(key, [...(groups.get(key) ?? []), m])
  }
  return [...groups.values()].map((g) => {
    const recent = g.slice(-RECENT)
    const good = recent.filter((m) => !m.failed)
    const times = sort(good.map((m) => m.ms))
    const firsts = sort(good.flatMap((m) => m.first ?? []))
    const costs = good.flatMap((m) => m.cost ?? [])
    return {
      model: g[0].model,
      task: g[0].task,
      count: recent.length,
      failed: recent.length - good.length,
      typical: at(times, 0.5),
      slow: at(times, 0.9),
      first: firsts.length ? at(firsts, 0.5) : undefined,
      thinking: mean(good.map((m) => m.thinking ?? 0)),
      cost: costs.length ? mean(costs) * 1000 : undefined,
    }
  })
}
