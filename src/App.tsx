import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  carryOver,
  markedText,
  offsetOf,
  oneLine,
  applyOption,
  applyEdits,
  BULLET,
  bulletMarks,
  cutSpan,
  diffRegion,
  edits,
  wordRange,
  hasPhrases,
  isPassage,
  keptPhrases,
  locate,
  replaceRange,
  sentenceRanges,
  shiftEdits,
  spanText,
  toText,
  restoreBreaks,
  tokenize,
  touchesKept,
  wordIndices,
  type Range,
  type Tok,
} from './tokens'
import {
  requestAlternates,
  requestBatch,
  requestCompletion,
  requestReadback,
  requestRewrite,
  requestSpread,
  setModel,
  streamAlternates,
  type Alternate,
  type Rule,
  type RuleEdit,
} from './api'
import { useKnobs, type Knobs } from './knobs'
import DevPanel from './DevPanel'
import PadsMenu from './PadsMenu'
import {
  blankPad,
  isBlank,
  loadPads,
  loadPadSort,
  savePads,
  savePadSort,
  sortPads,
  type Pads,
} from './pads'
import type { SampleSize } from './samplePads'
import Panel, { CUT } from './Panel'
import Scrollbar from './Scrollbar'
import Flap from './Flap'
import Offer from './Offer'
import About from './About'
import KeyHint from './KeyHint'
import PaceNote from './PaceNote'
import ViewToggle, { loadView, saveView, type View } from './ViewToggle'
import { usePace } from './pace'

type Sel = { anchor: number; focus: number } | null

interface AltState {
  key: string
  items: Alternate[]
  loading: boolean
  error?: string
}

interface Flight {
  promise: Promise<Alternate[]>
  ctrl: AbortController
  prefetch: boolean
  /** Part of a whole-sentence batch; doesn't count against the prefetch cap. */
  batch?: boolean
  /** Options streamed in so far, and who wants to hear about more. */
  partial: Alternate[]
  listeners: Set<(soFar: Alternate[]) => void>
}

/** A sentence being recast around a word just picked. Dropped if that sentence changes first. */
interface Rewrite {
  id: number
  /** The sentence with the new word in place, and roughly where it starts. */
  sentence: string
  at: number
  /** The sentence before the word was swapped. */
  before: string
  result?: { shift: string; sentence: string }
}

/** A change to another sentence, offered because of one the writer made. */
interface Ripple {
  /** The changed sentence behind it. If that goes, so does the offer. */
  cause: string
  from: string
  at: number
  to: string
  why: string
}

/** How the open word's list arrived, for the dev panel. */
interface Timing {
  key: string
  word: string
  start: number
  source: string
  first?: number
  done?: number
  failed?: boolean
}

const fmtMs = (n: number) => (n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(1)}s`)

const describeTiming = (t: Timing) =>
  [
    `${t.word}: ${t.source}`,
    t.first != null && t.done !== 0 && `first ${fmtMs(t.first)}`,
    t.done == null ? 'waiting' : t.failed ? `failed after ${fmtMs(t.done)}` : t.done > 0 && `all ${fmtMs(t.done)}`,
  ]
    .filter(Boolean)
    .join(' · ')

const MAX_PREFETCH = 3

// Words rarely worth fetching ahead of time. They can still be opened.
const STOPWORDS = new Set(
  'a an the and or but nor so of to in on at by for with from as is are was were be been am it its this that these those i you he she we they me him her us them my your our their not no do does did has have had will would can could should just than then there here'.split(
    ' ',
  ),
)

const isAbort = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

// A sentence that looks finished. Checking and fetching ahead wait for this
// (or for a word to be opened), so a half-written draft isn't nagged.
const FINISHED = /[.!?…]["'”’)\]]*\s*$/

interface ReadState {
  edits: RuleEdit[]
  /** The text these edits belong to. */
  forText?: string
}

const RULES: { rule: Rule; label: string }[] = [
  { rule: 'mistakes', label: 'Spelling and grammar' },
  { rule: 'filler', label: 'Filler words' },
  { rule: 'plain', label: 'Plainer words' },
  { rule: 'repeats', label: 'Repeated words' },
]

// The first-run text explains the app and gives the check something to fix. The
// four mistakes are deliberate: chosing, speling, too, diffrent. It ends in a
// period, so the check and fetching ahead run.
const SAMPLE =
  "This is a tool for chosing the right words. It has already spotted the speling mistakes in this paragraph, so click the red icon at the top right too fix them. Then select any word and press the down arrow to try diffrent ones. When you're ready, delete all this and write your own."
const HINTED = 'sentence:hinted'

const loadHinted = () => {
  try {
    return localStorage.getItem(HINTED) === '1'
  } catch {
    return false
  }
}

const errText = (e: unknown) => (e instanceof Error ? e.message : 'Something went wrong')

/** Character range [start, end) covered by word positions in s. */
function charRange(toks: Tok[], s: NonNullable<Sel>): [number, number] {
  const w = wordIndices(toks)
  const a = w[Math.min(s.anchor, s.focus)]
  const b = w[Math.max(s.anchor, s.focus)]
  return [offsetOf(toks, a), offsetOf(toks, b) + toks[b].t.length]
}

/** Word positions touched by the character range [start, end). */
function wordsIn(toks: Tok[], start: number, end: number): Sel {
  let off = 0
  let pos = 0
  let lo = -1
  let hi = -1
  for (const t of toks) {
    const len = t.t.length
    if (t.k === 'w') {
      if (off < end && off + len > start) {
        if (lo < 0) lo = pos
        hi = pos
      }
      pos++
    }
    off += len
  }
  return lo < 0 ? null : { anchor: lo, focus: hi }
}

/** The word the caret sits in, or just after. */
function wordAt(toks: Tok[], caret: number): number {
  let off = 0
  let pos = 0
  let best = -1
  for (const t of toks) {
    const len = t.t.length
    if (t.k === 'w') {
      if (off <= caret && caret <= off + len) return pos
      if (off + len <= caret) best = pos
      pos++
    }
    off += len
  }
  return best
}

const sameSel = (a: Sel, b: Sel) => a === b || (!!a && !!b && a.anchor === b.anchor && a.focus === b.focus)

/**
 * Words in `next` that differ from `prev`, each with the text it replaced, so
 * they can flip from old to new.
 */
function changedWords(prev: Tok[], next: Tok[]): Map<string, string> {
  const old = new Map(prev.filter((t) => t.k === 'w').map((t) => [t.id, t.t]))
  const { p, endA, endB } = diffRegion(prev, next)
  const removed = prev.slice(p, endA).filter((t) => t.k === 'w')
  const out = new Map<string, string>()
  let k = 0
  for (const t of next.slice(p, endB)) {
    if (t.k !== 'w') continue
    const was = old.get(t.id)
    if (was !== t.t) out.set(t.id, was ?? removed[k]?.t ?? '')
    k++
  }
  return out
}

export default function App() {
  const [padState, setPadState] = useState<Pads>(() => loadPads(() => tokenize(SAMPLE)))
  // Development only: stand-in drafts, for seeing the menu at other sizes.
  const [sampleSize, setSampleSize] = useState<SampleSize>('Normal')
  /** Development only: the first visit being replayed, and what to go back to after it. */
  const [firstRun, setFirstRun] = useState<{ id: string; back: string; hinted: boolean; view: View } | null>(null)
  const [padSort, setPadSort] = useState(loadPadSort)
  const [toks, setToks] = useState<Tok[]>(
    () => padState.pads.find((p) => p.id === padState.current)?.toks ?? [],
  )
  const [sel, setSel] = useState<Sel>(null)
  const [checkOpen, setCheckOpen] = useState(false)
  const [aboutOpen, setAboutOpen] = useState(false)
  /** The pointer or keyboard focus is on this rule's fix, so the text shows it. */
  const [tryFix, setTryFix] = useState<Rule | null>(null)
  const [alts, setAlts] = useState<AltState>({ key: '', items: [], loading: false })
  const [preview, setPreview] = useState<number | null>(null)
  const [regen, setRegen] = useState(0)
  const [reading, setReading] = useState<ReadState>({ edits: [] })
  const [flap, setFlap] = useState<Map<string, string>>(new Map())
  const [focused, setFocused] = useState(false)
  const [atEnd, setAtEnd] = useState(false)
  /** A word or phrase is selected, so up or down would open its options. */
  const [openable, setOpenable] = useState(false)
  const [ghost, setGhost] = useState<{ forText: string; text: string } | null>(null)
  const [hinted, setHinted] = useState(loadHinted)
  const [toast, setToast] = useState('')
  const [copyNote, setCopyNote] = useState('')
  const { pace, typed: trackPace, stop: stopPace } = usePace()
  const [knobs, setKnobs] = useKnobs()
  const [view, setView] = useState(loadView)
  /** The text wraps into a column, instead of running on one line that scrolls sideways. */
  const wrap = view !== 'line'
  const drawn = (s: string) => (wrap ? s : oneLine(s))
  useLayoutEffect(() => setModel(knobs.model), [knobs.model])
  const [timing, setTiming] = useState<Timing | null>(null)
  const [rewrites, setRewrites] = useState<Rewrite[]>([])
  const [ripples, setRipples] = useState<Ripple[]>([])
  const rewriteCtrls = useRef(new Map<number, AbortController>())
  const rewriteId = useRef(0)

  const cache = useRef(new Map<string, Alternate[]>())
  const loose = useRef(new Map<string, { text: string; items: Alternate[] }>())
  const inflight = useRef(new Map<string, Flight>())
  const completions = useRef(new Map<string, string>())
  const lastDir = useRef<1 | -1>(1)
  const past = useRef<Tok[][]>([])
  const future = useRef<Tok[][]>([])
  const lastTyped = useRef(0)
  const lastRead = useRef('')
  const dragging = useRef(false)
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const endRef = useRef<HTMLSpanElement>(null)
  const stageRef = useRef<HTMLElement>(null)
  const pendingCaret = useRef<number | null>(null)

  const text = useMemo(() => toText(toks), [toks])
  // The draft as it was when opened, to tell whether it has been edited since.
  const openedText = useRef(text)
  const words = useMemo(() => wordIndices(toks), [toks])
  const range: [number, number] | null =
    sel && words.length
      ? [Math.min(sel.anchor, sel.focus, words.length - 1), Math.min(Math.max(sel.anchor, sel.focus), words.length - 1)]
      : null
  const tokA = range ? words[range[0]] : -1
  const tokB = range ? words[range[1]] : -1
  const selText = range ? spanText(toks, tokA, tokB) : ''
  // Exact key: this span, in this exact text.
  const ctxFor = (t: Tok[]) => toText(t)
  const keyFor = (t: Tok[], a: number, b: number) => `${ctxFor(t)}\u0000${a}:${b}`
  // Loose key: the same words in the same slot, even if other words around them changed.
  const looseFor = (t: Tok[], a: number, b: number) =>
    `${t[a].id}:${t[b].id}\u0000${spanText(t, a, b)}`
  const altKey = range ? keyFor(toks, tokA, tokB) : ''
  const panelOpen = !!range
  const finished = FINISHED.test(text)
  const altsLoading = alts.key !== altKey || alts.loading
  const altsError = alts.key === altKey ? alts.error : undefined
  // The replacements that apply cleanly to the text as it stands.
  const fitted = useMemo(() => {
    const out: { item: Alternate; next: Tok[] }[] = []
    if (tokA < 0 || alts.key !== altKey) return out
    for (const item of alts.items) {
      if (!item.text || out.length === knobs.options) continue
      const next = applyOption(toks, tokA, tokB, item)
      if (next) out.push({ item, next })
    }
    return out
  }, [alts, altKey, toks, tokA, tokB, knobs.options])
  // The cut needs no model, so it's there from the moment a word opens. Once the
  // model's version arrives, it may also repair the words around the gap.
  const cutNext = useMemo(() => {
    if (tokA < 0) return null
    const repaired = alts.key === altKey && alts.items.find((a) => !a.text && a.full)
    return (repaired && applyOption(toks, tokA, tokB, repaired)) || cutSpan(toks, tokA, tokB)
  }, [alts, altKey, toks, tokA, tokB])
  /** The text with row i of the list applied. */
  const nextFor = (i: number) => (i === CUT ? cutNext : fitted[i]?.next)
  const items = useMemo(() => fitted.map((f) => f.item), [fitted])
  const rewriting = useMemo(
    () => rewrites.map((r) => locate(toks, r.sentence, r.at)).filter((r) => r !== null),
    [rewrites, toks],
  )
  // Offers still true to the text, each with the sentence it would replace. An
  // accepted one no longer matches, so undoing it brings the offer back.
  const offers = useMemo(
    () =>
      (knobs.ripple ? ripples : []).flatMap((r) => {
        const where = text.includes(r.cause) ? locate(toks, r.from, r.at) : null
        return where ? [{ ...r, where, ripple: r }] : []
      }),
    [knobs.ripple, ripples, toks, text],
  )
  const offer = !range && !rewrites.length ? offers[0] : undefined
  const ghostText = knobs.complete && ghost && ghost.forText === text && focused && atEnd && !range ? ghost.text : ''

  /**
   * Get alternates for tokens a..b of t. Cached results return at once, and a
   * request already in flight (say, a prefetch) is shared rather than repeated.
   * Prefetches are capped; past the cap this returns null.
   */
  const fetchAlts = (
    t: Tok[],
    a: number,
    b: number,
    prefetch: boolean,
    force = false,
  ): Promise<Alternate[]> | null => {
    const key = keyFor(t, a, b)
    const hit = cache.current.get(key)
    if (hit) return Promise.resolve(hit)
    const flying = inflight.current.get(key)
    // A batch takes a few times longer than one word, so an opened word gets its
    // own request too, and whichever answers first is used.
    const batch = flying?.batch && !prefetch ? flying.promise : null
    if (flying && !batch) {
      if (!prefetch) flying.prefetch = false
      return flying.promise
    }
    if (prefetch && !force) {
      let n = 0
      for (const f of inflight.current.values()) if (f.prefetch && !f.batch) n++
      if (n >= MAX_PREFETCH) return null
    }
    const ctrl = new AbortController()
    const lk = looseFor(t, a, b)
    const body = {
      text: markedText(t, a, b),
      span: spanText(t, a, b),
      tried: [...(t[a].past ?? [])],
      count: knobs.options,
    }
    const flight: Flight = { promise: Promise.resolve([]), ctrl, prefetch, partial: [], listeners: new Set() }
    const request = knobs.stream
      ? streamAlternates(
          body,
          (soFar) => {
            flight.partial = soFar
            flight.listeners.forEach((fn) => fn(soFar))
          },
          ctrl.signal,
        )
      : requestAlternates(body, ctrl.signal)
    const soonest = batch
      ? Promise.any([
          request,
          batch.then((res) => {
            if (flight.partial.length) return request // already showing; don't swap the list
            ctrl.abort()
            return res
          }),
        ]).catch((e: AggregateError) => {
          throw e.errors[0]
        })
      : request
    flight.promise = soonest
      .then((res) => {
        cache.current.set(key, res)
        loose.current.set(lk, { text: toText(t), items: res })
        return res
      })
      .finally(() => {
        if (inflight.current.get(key)?.ctrl === ctrl) inflight.current.delete(key)
      })
    inflight.current.set(key, flight)
    return flight.promise
  }

  /**
   * One request for every content word not already fetched. Each word gets its
   * own flight, so opening one mid-batch waits on the batch instead of asking
   * again. A word the batch skips falls back to a single request.
   */
  const fetchBatch = (t: Tok[]) => {
    const ws = wordIndices(t)
    const targets = ws
      .filter((i) => !STOPWORDS.has(t[i].t.toLowerCase()))
      .filter((i) => {
        const key = keyFor(t, i, i)
        return !cache.current.has(key) && !inflight.current.has(key)
      })
      .slice(0, 16)
    if (targets.length < 2) return
    const ctrl = new AbortController()
    const ranges = targets.map((i) => ({ start: offsetOf(t, i), end: offsetOf(t, i) + t[i].t.length }))
    const batch = requestBatch({ text: toText(t), targets: ranges, count: knobs.options }, ctrl.signal)
    targets.forEach((i, n) => {
      const key = keyFor(t, i, i)
      const flight: Flight = {
        promise: batch
          .then((res) => {
            const hit = res.find((w) => w.start === ranges[n].start)
            if (hit?.options.length) return hit.options.map((o) => ({ text: o }))
            return requestAlternates(
              { text: markedText(t, i, i), span: spanText(t, i, i), tried: [...(t[i].past ?? [])], count: knobs.options },
              ctrl.signal,
            )
          })
          .then((res) => {
            // The word was opened and answered on its own first. Keep that list.
            const own = cache.current.get(key)
            if (own) return own
            cache.current.set(key, res)
            loose.current.set(looseFor(t, i, i), { text: toText(t), items: res })
            return res
          })
          .finally(() => {
            if (inflight.current.get(key)?.ctrl === ctrl) inflight.current.delete(key)
          }),
        ctrl,
        prefetch: true,
        batch: true,
        partial: [],
        listeners: new Set(),
      }
      flight.promise.catch(() => {})
      inflight.current.set(key, flight)
    })
  }

  /** Hover prefetch: fetch the word under the pointer once it rests there. */
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const hoverId = useRef('')
  /** The id of the word drawn under a point, or ''. */
  const wordAtPoint = (x: number, y: number) => {
    for (const el of document.querySelectorAll<HTMLElement>('.mirror [data-w]')) {
      for (const r of el.getClientRects()) {
        if (x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return el.dataset.w ?? ''
      }
    }
    return ''
  }

  const onHover = (x: number, y: number) => {
    if (!knobs.hover || !knobs.lists) return
    const id = wordAtPoint(x, y)
    if (id === hoverId.current) return
    hoverId.current = id
    if (hoverTimer.current) clearTimeout(hoverTimer.current)
    if (!id) return
    hoverTimer.current = setTimeout(() => {
      const i = toks.findIndex((t) => t.id === id)
      if (i >= 0 && !STOPWORDS.has(toks[i].t.toLowerCase())) fetchAlts(toks, i, i, true, true)?.catch(() => {})
    }, 150)
  }

  // When the text changes, requests for the old version are wasted.
  const ctx = ctxFor(toks)
  useEffect(() => {
    for (const [key, f] of inflight.current) {
      if (!key.startsWith(ctx + '\u0000')) {
        f.ctrl.abort()
        inflight.current.delete(key)
      }
    }
  }, [ctx])

  // Keep the open pad in step with the text, and save all pads in the browser.
  useEffect(() => {
    setPadState((s) => {
      const pad = s.pads.find((p) => p.id === s.current)
      if (!pad || pad.toks === toks) return s
      const changed = toText(pad.toks) !== toText(toks)
      return {
        ...s,
        pads: s.pads.map((p) => (p.id === s.current ? { ...p, toks, updated: changed ? Date.now() : p.updated } : p)),
      }
    })
  }, [toks])
  useEffect(() => {
    if (!firstRun) return savePads(padState)
    // The replayed first visit is never saved among the real drafts.
    const { pads, current } = padState
    savePads({ pads: pads.filter((p) => p.id !== firstRun.id), current: current === firstRun.id ? firstRun.back : current })
  }, [padState, firstRun])
  useEffect(() => savePadSort(padSort), [padSort])
  const orderedPads = useMemo(() => sortPads(padState.pads, padSort), [padState.pads, padSort])

  // The first time a word is opened, the hint has done its job.
  useEffect(() => {
    if (!panelOpen || hinted) return
    setHinted(true)
    try {
      localStorage.setItem(HINTED, '1')
    } catch {
      /* storage unavailable */
    }
  }, [panelOpen, hinted])

  // Fetch alternates for the selected span.
  useEffect(() => {
    setPreview(null)
    if (!altKey) return
    const key = altKey
    const start = performance.now()
    const mark = (patch: Partial<Timing>) => setTiming((s) => (s && s.key === key ? { ...s, ...patch } : s))
    const since = () => performance.now() - start
    const timingBase = { key, word: spanText(toks, tokA, tokB), start }

    const hit = cache.current.get(key)
    if (hit) {
      setAlts({ key, items: hit, loading: false })
      setTiming({ ...timingBase, source: 'cached', first: 0, done: 0 })
      return
    }
    const flying = inflight.current.get(key)
    setTiming({
      ...timingBase,
      source: flying ? (flying.batch ? 'its own request, racing the prefetch' : 'prefetch in flight') : knobs.stream ? 'stream' : 'request',
    })
    // Options for these words from an earlier version of the text: use them as
    // they are, so the list never changes while it's open. Fresh ones load
    // quietly for the next time. The repaired sentences only hold for the exact
    // text they were written for.
    const earlier = loose.current.get(looseFor(toks, tokA, tokB))
    if (earlier) {
      const usable = earlier.text === text ? earlier.items : earlier.items.map(({ full: _, ...a }) => a)
      setAlts({ key, items: usable, loading: false })
      setTiming({ ...timingBase, source: 'earlier list', first: 0, done: 0 })
      const timer = setTimeout(() => fetchAlts(toks, tokA, tokB, true, true)?.catch(() => {}), 200)
      return () => clearTimeout(timer)
    }
    setAlts({ key, items: [], loading: true })
    let live = true

    const go = () => {
      const promise = fetchAlts(toks, tokA, tokB, false)
      const flight = inflight.current.get(key)
      const onPartial = (soFar: Alternate[]) => {
        if (!live || !soFar.length) return
        setTiming((t) => (t && t.key === key && t.first == null ? { ...t, first: since() } : t))
        setAlts((s) => (s.key !== key ? s : { key, items: soFar, loading: true }))
      }
      if (flight) {
        flight.listeners.add(onPartial)
        if (flight.partial.length) onPartial(flight.partial)
      }
      promise
        ?.then((res) => {
          if (!live) return
          mark({ done: since() })
          setTiming((t) => (t && t.key === key && t.first == null ? { ...t, first: t.done } : t))
          setAlts((s) => (s.key !== key ? s : { key, items: res, loading: false }))
        })
        .catch((e) => {
          if (!live || isAbort(e)) return
          mark({ done: since(), failed: true })
          setAlts((s) => {
            if (s.key !== key) return s
            if (s.items.length) return { ...s, loading: false }
            return { key, items: [], loading: false, error: errText(e) }
          })
        })
      return () => flight?.listeners.delete(onPartial)
    }
    // Already on its way (prefetched)? Attach now. Otherwise wait a beat, so
    // sweeping across words with the arrow keys doesn't fire a request per word.
    let detach: (() => void) | undefined
    const timer = flying && !flying.batch ? ((detach = go()), null) : setTimeout(() => (detach = go()), 200)
    return () => {
      live = false
      detach?.()
      if (timer) clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [altKey, regen])

  // Development only: log how long the open word took to show something.
  const logged = useRef('')
  useEffect(() => {
    if (!import.meta.env.DEV || timing?.first == null || logged.current === `${timing.key}${timing.start}`) return
    logged.current = `${timing.key}${timing.start}`
    import.meta.hot?.send('sentence:open', { model: knobs.model, ms: Math.round(timing.first), source: timing.source })
  }, [timing, knobs.model])

  // Fetch ahead: the words the writer is likely to open next. While a sentence
  // is still being written this waits, so typing doesn't fire requests.
  useEffect(() => {
    // A rewrite is about to change the text, so options for it would be wasted.
    if (!knobs.lists || !words.length || rewrites.length) return
    // Whole-sentence prefetch: when the sentence looks done, or after a pause.
    if (!range && knobs.batch) {
      const timer = setTimeout(() => fetchBatch(toks), finished ? 600 : 2500)
      return () => clearTimeout(timer)
    }
    if (!range && !finished) return
    const n = words.length
    const content = (pos: number) => !STOPWORDS.has(toks[words[pos]].t.toLowerCase())
    const timer = setTimeout(
      () => {
        const targets: number[] = []
        const add = (pos: number) => {
          if (pos >= 0 && pos < n && !targets.includes(pos) && (!range || pos < range[0] || pos > range[1]))
            targets.push(pos)
        }
        if (range) {
          const dir = lastDir.current
          const ahead = dir > 0 ? range[1] : range[0]
          const behind = dir > 0 ? range[0] : range[1]
          add(ahead + dir) // the next word in the direction of travel
          add(behind - dir) // the one just behind
          for (let p = ahead + 2 * dir; p >= 0 && p < n; p += dir) {
            if (content(p)) {
              add(p) // the next word that carries meaning
              break
            }
          }
        } else {
          // Nothing open yet: the longest content words are the likeliest first picks.
          const ranked = words
            .map((_, p) => p)
            .filter(content)
            .sort((x, y) => toks[words[y]].t.length - toks[words[x]].t.length)
          ranked.slice(0, 2).forEach(add)
        }
        for (const pos of targets) fetchAlts(toks, words[pos], words[pos], true)?.catch(() => {})
      },
      range ? 350 : 1200,
    )
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ctx, range?.[0], range?.[1], finished, knobs.lists, knobs.batch, knobs.options, knobs.model, !!rewrites.length])

  // Look for mistakes and loose wording once it looks finished.
  useEffect(() => {
    if (!knobs.check || rewrites.length || !text.trim() || (!finished && !range) || lastRead.current === text) return
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const edits = await requestReadback({ text }, ctrl.signal)
        lastRead.current = text
        setReading({ edits, forText: text })
      } catch {
        /* a missed check is fine; the next edit tries again */
      }
    }, 1500)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, finished, !!range, !!rewrites.length, knobs.check])

  // Tab completion: when the caret rests at the end of the text, ask for the
  // next few words and show them faintly after it.
  useEffect(() => {
    if (!knobs.complete || !focused || !atEnd || range || !text.trim() || ghost?.forText === text) return
    const hit = completions.current.get(text)
    if (hit != null) {
      setGhost({ forText: text, text: hit })
      return
    }
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const completion = await requestCompletion({ text }, ctrl.signal)
        completions.current.set(text, completion)
        setGhost({ forText: text, text: completion })
      } catch {
        /* no suggestion this time */
      }
    }, 450)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, focused, atEnd, !!range, knobs.complete])

  const found = useMemo(
    () =>
      knobs.check && reading.forText === text
        ? // Words picked by hand are only touched to correct them.
          reading.edits.filter((e) => e.rule === 'mistakes' || !touchesKept(toks, e))
        : [],
    [knobs.check, reading, text, toks],
  )
  const rules = RULES.flatMap((r) => {
    const count = found.filter((e) => e.rule === r.rule).length
    return count ? [{ ...r, count }] : []
  })
  const summary = rules.map((r) => `${r.label.toLowerCase()} ${r.count}`).join(', ')
  // The check folds away once nothing is left, so the next one starts closed.
  useEffect(() => {
    if (found.length) return
    setCheckOpen(false)
    setTryFix(null)
  }, [found.length])

  // Clear the flip markers once the animation has had time to run.
  useEffect(() => {
    if (!flap.size) return
    const t = setTimeout(() => setFlap(new Map()), 1200)
    return () => clearTimeout(t)
  }, [flap])

  useEffect(() => {
    if (!toast) return
    const t = setTimeout(() => setToast(''), 1800)
    return () => clearTimeout(t)
  }, [toast])

  useEffect(() => {
    if (!copyNote) return
    const t = setTimeout(() => setCopyNote(''), 1800)
    return () => clearTimeout(t)
  }, [copyNote])

  useEffect(() => {
    const up = () => (dragging.current = false)
    // React only reports a selection when the mouse comes up. Follow it live,
    // so an open word closes as soon as a drag leaves it.
    const change = () => {
      if (document.activeElement === areaRef.current) readSelectionRef.current()
    }
    window.addEventListener('mouseup', up)
    document.addEventListener('selectionchange', change)
    return () => {
      window.removeEventListener('mouseup', up)
      document.removeEventListener('selectionchange', change)
    }
  }, [])

  // Keep the textarea's selection on whole words, matching the open span, and
  // place the caret after edits made by the app.
  useLayoutEffect(() => {
    const el = areaRef.current
    if (!el) return
    if (pendingCaret.current != null) {
      const c = pendingCaret.current
      pendingCaret.current = null
      if (!sel) {
        el.setSelectionRange(c, c)
        return
      }
    }
    if (!sel || dragging.current || !words.length) return
    const [a, b] = charRange(toks, sel)
    if (el.selectionStart !== a || el.selectionEnd !== b)
      el.setSelectionRange(a, b, sel.focus < sel.anchor ? 'backward' : 'forward')
  }, [sel, toks, words.length, view])

  // Keep the end of the line in view while writing there. Its scroll margin
  // leaves room for the suggested words.
  useLayoutEffect(() => {
    if (atEnd && !range) endRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [text, atEnd, !!range, view])

  // Scrolling locks while a word is open, which hides the scrollbars. Note
  // their size beforehand so padding can fill in and the text stays put.
  useLayoutEffect(() => {
    const el = stageRef.current
    if (!el || range) return
    el.style.setProperty('--bar-x', `${el.offsetWidth - el.clientWidth}px`)
    el.style.setProperty('--bar-y', `${el.offsetHeight - el.clientHeight}px`)
  }, [text, !!range, view])

  // Ready to write on arrival: focus the text with the caret at the end.
  useEffect(() => {
    const el = areaRef.current
    if (!el) return
    el.focus()
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  // ---- edits -------------------------------------------------------------

  /** A discrete edit by the app: its own undo step, optionally flipped into place. */
  const update = (next: Tok[], animate = false) => {
    past.current.push(toks)
    if (past.current.length > 200) past.current.shift()
    future.current = []
    lastTyped.current = 0
    if (animate) setFlap(changedWords(toks, next))
    setToks(next)
  }

  const caretAfterChange = (prev: Tok[], next: Tok[]) => {
    const { endB } = diffRegion(prev, next)
    pendingCaret.current = offsetOf(next, endB)
  }

  /** Swap one sentence for another in place, leaving the caret by the word it was on. */
  const swapSentence = (where: Range, sentence: string) => {
    const next = replaceRange(toks, where, sentence)
    const caret = areaRef.current?.selectionEnd ?? text.length
    const from = offsetOf(toks, where[0])
    const to = offsetOf(toks, where[1])
    if (caret <= from) pendingCaret.current = caret
    else if (caret >= to) pendingCaret.current = caret + toText(next).length - text.length
    else {
      const on = toks[words[wordAt(toks, caret)]]
      const i = next.findIndex((t) => t.id === on?.id)
      pendingCaret.current = i < 0 ? from + sentence.length : offsetOf(next, i) + next[i].t.length
    }
    update(next, true)
    return next
  }

  // ---- the change moves outward ------------------------------------------

  /** Recast the sentence around the words at `picked`, just put in place in `next`. */
  const startRewrite = (next: Tok[], picked: Range, was: string, before: string) => {
    if (!knobs.ripple) return
    const [a, b] = [picked[0], picked[1] - 1]
    const inside = sentenceRanges(next).filter(([s, e]) => s <= b && e > a)
    if (!inside.length) return
    const [s, e] = [inside[0][0], inside[inside.length - 1][1]]
    // Nothing to recast when the picked words are the whole sentence.
    if (!next.slice(s, e).some((t, i) => t.k === 'w' && (s + i < a || s + i > b))) return
    const now = spanText(next, a, b)
    // Earlier picks only, so one right beside the new words isn't tied to them.
    const keep = keptPhrases(next.slice(s, e).map((t, i) => (s + i >= a && s + i <= b ? { ...t, kept: false } : t)))
    const id = ++rewriteId.current
    const ctrl = new AbortController()
    rewriteCtrls.current.set(id, ctrl)
    setRewrites((rs) => [...rs, { id, sentence: toText(next.slice(s, e)), at: offsetOf(next, s), before }])
    requestRewrite(
      { text: markedText(next, a, b), sentence: markedText(next.slice(s, e), a - s, b - s), was, now, keep },
      ctrl.signal,
    )
      .then((result) => {
        if (!result.sentence || !hasPhrases(result.sentence, [now, ...keep])) throw new Error('Lost a chosen word')
        setRewrites((rs) => rs.map((r) => (r.id === id ? { ...r, result } : r)))
      })
      .catch((e) => {
        setRewrites((rs) => rs.filter((r) => r.id !== id))
        if (!isAbort(e)) setToast("Couldn't rewrite that sentence")
      })
      .finally(() => rewriteCtrls.current.delete(id))
  }

  /** Ask which other sentences the change reaches, and offer those, nearest first. */
  const startSpread = (next: Tok[], cause: string, at: number, before: string, shift: string) => {
    const ranges = sentenceRanges(next)
    const spans = ranges.map(([a, b]) => ({ start: offsetOf(next, a), end: offsetOf(next, b) }))
    const changed = spans.findIndex((r) => r.end > at)
    if (changed < 0 || spans.length < 2) return
    const whole = toText(next)
    const keep = keptPhrases(next)
    requestSpread({ text: whole, sentences: spans, changed, before, shift, keep })
      .then((changes) => {
        const found = changes
          .filter((c) => hasPhrases(c.sentence, keptPhrases(next.slice(...ranges[c.index]))))
          .sort((x, y) => Math.abs(x.index - changed) - Math.abs(y.index - changed))
          .map((c) => {
            const { start, end } = spans[c.index]
            return { cause, from: whole.slice(start, end), at: start, to: c.sentence, why: c.why }
          })
        setRipples((rs) => [...rs.filter((r) => !found.some((f) => f.from === r.from)), ...found])
      })
      .catch(() => {
        /* the sentence itself is done; no offers this time */
      })
  }

  // A rewrite whose sentence has since changed is out of date.
  useEffect(() => {
    const stale = rewrites.filter((r) => !text.includes(r.sentence))
    if (!stale.length) return
    for (const r of stale) rewriteCtrls.current.get(r.id)?.abort()
    setRewrites((rs) => rs.filter((r) => !stale.includes(r)))
  }, [text, rewrites])

  // Put a finished rewrite in place, but never under a word that's open.
  useEffect(() => {
    const done = rewrites.find((r) => r.result)
    if (!done?.result || range) return
    const where = locate(toks, done.sentence, done.at)
    if (!where) return
    setRewrites((rs) => rs.filter((r) => r !== done))
    const { sentence, shift } = done.result
    const next = sentence === done.sentence ? toks : swapSentence(where, sentence)
    startSpread(next, sentence, offsetOf(toks, where[0]), done.before, shift)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rewrites, toks, !!range])

  const skipOffer = () => offer && setRipples((rs) => rs.filter((r) => r !== offer.ripple))
  const acceptOffer = () => {
    if (offer) swapSentence(offer.where, offer.to)
  }

  const undo = () => {
    const prev = past.current.pop()
    if (!prev) return
    future.current.push(toks)
    setFlap(changedWords(toks, prev))
    caretAfterChange(toks, prev)
    setToks(prev)
    setSel(null)
  }

  const redo = () => {
    const next = future.current.pop()
    if (!next) return
    past.current.push(toks)
    setFlap(changedWords(toks, next))
    caretAfterChange(toks, next)
    setToks(next)
    setSel(null)
  }

  /** Typing. Bursts of typing share one undo step. */
  const onType = (value: string) => {
    setPreview(null)
    setSel(null)
    const now = Date.now()
    if (now - lastTyped.current > 1200) {
      past.current.push(toks)
      if (past.current.length > 200) past.current.shift()
      future.current = []
    }
    lastTyped.current = now
    trackPace(text, value)
    // Typed what the suggestion said? Keep the rest of it showing.
    if (ghost && ghost.forText === text && value.startsWith(text)) {
      const typed = value.slice(text.length)
      if (typed && ghost.text.startsWith(typed)) setGhost({ forText: value, text: ghost.text.slice(typed.length) })
    }
    setToks(carryOver(toks, tokenize(value)))
  }

  const acceptGhost = () => {
    if (!ghostText) return false
    const next = carryOver(toks, tokenize(text + ghostText))
    update(next)
    pendingCaret.current = text.length + ghostText.length
    setGhost(null)
    return true
  }

  /** The words up or down would open for a selection. A passage opens nothing. */
  const opened = (s: number, e: number): Sel =>
    !knobs.lists || s === e || isPassage(toks, s, e) ? null : wordsIn(toks, s, e)

  /**
   * Read the textarea's selection. Selecting never opens a word, so double and
   * triple clicks work as usual, but moving off the open word closes it.
   */
  const readSelection = () => {
    const el = areaRef.current
    if (!el) return
    const { selectionStart: s, selectionEnd: e, value } = el
    setAtEnd(s === e && !value.slice(e).trim())
    const next = opened(s, e)
    setOpenable(!!next)
    // A phrase widened to the left runs backward, so compare it in text order.
    const inOrder = (p: NonNullable<Sel>) => ({ anchor: Math.min(p.anchor, p.focus), focus: Math.max(p.anchor, p.focus) })
    setSel((prev) => (prev && sameSel(inOrder(prev), next) ? prev : null))
  }

  const readSelectionRef = useRef(readSelection)
  readSelectionRef.current = readSelection

  /** Let go of the open word, leaving the caret at its end. */
  const release = () => {
    const el = areaRef.current
    if (range) pendingCaret.current = offsetOf(toks, tokB) + toks[tokB].t.length
    else if (el) pendingCaret.current = el.selectionEnd
    setPreview(null)
    setSel(null)
  }

  /**
   * Take a revised token list for the selected span. The new selection covers
   * the old span plus anything the change touched nearby. Returns it, with the
   * new word count.
   */
  const applyNext = (next: Tok[], carry?: Alternate[], animate = false): { sel: Sel; n: number } => {
    if (!range) return { sel, n: words.length }
    const before = selText
    update(next, animate)
    setPreview(null)
    const nw = wordIndices(next)
    const { p, endA, endB } = diffRegion(toks, next)
    const start = Math.min(tokA, p)
    const end = Math.max(tokB, endA - 1) + (endB - endA)
    const r = wordRange(next, start, end + 1)
    if (!r) {
      pendingCaret.current = offsetOf(next, Math.min(start, next.length))
      setSel(null)
      return { sel: null, n: nw.length }
    }
    const s = { anchor: r[0], focus: r[1] }
    if (carry) {
      // Reopening the word offers the rest of the list, led by what it replaced.
      // Each option still carries its full text, and is checked again against
      // the new text before it's offered.
      const now = spanText(next, nw[s.anchor], nw[s.focus])
      const others = carry.filter((a) => a.text && a.text !== now && a.text !== before && a.nuance !== 'previous')
      const list = [{ text: before, full: text, nuance: 'previous' }, ...others]
      loose.current.set(looseFor(next, nw[s.anchor], nw[s.focus]), { text: toText(next), items: list })
    }
    setSel(s)
    return { sel: s, n: nw.length }
  }

  const fixShown = useMemo(() => {
    const changes = checkOpen ? found.filter((e) => e.rule === tryFix) : []
    return changes.length ? edits(toks, applyEdits(toks, changes)) : null
  }, [tryFix, checkOpen, found, toks])

  // On one long line every change can be out of view. If so, go to the first.
  useEffect(() => {
    const stage = stageRef.current?.getBoundingClientRect()
    if (!fixShown || !stage) return
    const changes = [...document.querySelectorAll('.mirror .pv')]
    const seen = changes.some((el) => {
      const r = el.getBoundingClientRect()
      return r.right > stage.left && r.left < stage.right && r.bottom > stage.top && r.top < stage.bottom
    })
    if (!seen) changes[0]?.scrollIntoView({ block: 'center', inline: 'center', behavior: knobs.motion ? 'smooth' : 'auto' })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fixShown])

  const applyFix = (rule: Rule) => {
    const changes = found.filter((e) => e.rule === rule)
    if (!changes.length) return
    const next = applyEdits(toks, changes)
    caretAfterChange(toks, next)
    // Showing the fix already flipped it into place.
    update(next, !fixShown)
    // The other rules' edits still hold, so keep them instead of checking again.
    const forText = toText(next)
    lastRead.current = forText
    setReading({ edits: shiftEdits(found.filter((e) => e.rule !== rule), changes), forText })
    setTryFix(null)
    setSel(null)
  }

  const regenerate = () => {
    if (!range) return
    cache.current.delete(altKey)
    loose.current.delete(looseFor(toks, tokA, tokB))
    inflight.current.get(altKey)?.ctrl.abort()
    inflight.current.delete(altKey)
    setRegen((x) => x + 1)
  }

  /** Lists already loaded came from the old model or number of options, so a change starts over. */
  const changeKnobs = (patch: Partial<Knobs>) => {
    const { options = knobs.options, model = knobs.model } = patch
    if (options !== knobs.options || model !== knobs.model) {
      completions.current.clear()
      for (const f of inflight.current.values()) f.ctrl.abort()
      inflight.current.clear()
      cache.current.clear()
      loose.current.clear()
      setRegen((x) => x + 1)
    }
    if (patch.lists === false && range) release()
    if (patch.ripple === false) {
      for (const c of rewriteCtrls.current.values()) c.abort()
      setRewrites([])
    }
    setKnobs(patch)
  }

  // Trying an option already flipped it into place, so keeping it doesn't
  // flip again. Picking one without trying it first does.
  const commit = (i: number) => {
    const next = nextFor(i)
    if (!next) return { sel, n: words.length }
    // A cut word's options don't belong to whichever word is left in its place.
    if (i === CUT) return applyNext(next, undefined, preview !== i)
    // The picked words, or whatever changed if an echo of a neighbor was trimmed.
    const d = diffRegion(toks, next)
    const picked = locate(next, fitted[i].item.text, offsetOf(toks, tokA)) ?? [d.p, d.endB]
    const marked = next.map((t, j) => (j >= picked[0] && j < picked[1] && t.k === 'w' ? { ...t, kept: true } : t))
    const inside = sentenceRanges(toks).filter(([s, e]) => s <= tokB && e > tokA)
    if (inside.length && picked[1] > picked[0])
      startRewrite(marked, picked, selText, toText(toks.slice(inside[0][0], inside[inside.length - 1][1])))
    return applyNext(marked, items, preview !== i)
  }

  // Picking an option (click or Enter) keeps it and closes the list, with the
  // caret right after the change. The rest of the list is still remembered, so
  // reopening the word offers it again at once.
  const keep = (i: number) => {
    const next = nextFor(i)
    if (!next) return
    commit(i)
    caretAfterChange(toks, next)
    setSel(null)
  }

  // ---- pads ----------------------------------------------------------------

  /** Show another pad's text, with a fresh undo history and the caret at its end. */
  const showPad = (next: Tok[]) => {
    stopPace()
    setSel(null)
    setPreview(null)
    setGhost(null)
    setFlap(new Map())
    setRipples([])
    past.current = []
    future.current = []
    openedText.current = toText(next)
    pendingCaret.current = openedText.current.length
    setToks(next)
    areaRef.current?.focus()
  }

  /** Open a pad. An empty pad being left behind is dropped rather than kept. */
  const openPad = (id: string) => {
    if (id === padState.current) return areaRef.current?.focus()
    const target = padState.pads.find((p) => p.id === id)
    if (!target) return
    const leaving = padState.pads.find((p) => p.id === padState.current)
    const dropLeaving = !!leaving && !toText(toks).trim()
    setPadState((s) => ({
      current: id,
      pads: dropLeaving ? s.pads.filter((p) => p.id !== leaving.id) : s.pads,
    }))
    showPad(target.toks)
  }

  /** Save this pad (it already is) and start a blank one. */
  const newPad = () => {
    if (!text.trim()) return areaRef.current?.focus()
    const edited = text !== openedText.current
    const pad = blankPad()
    setPadState((s) => ({ current: pad.id, pads: [pad, ...s.pads] }))
    showPad([])
    if (edited) setToast('Saved')
  }

  /** Open a ready-made text as its own pad, or go back to it if it's there unedited. */
  const prefill = (value: string) => {
    const same = padState.pads.find((p) => toText(p.toks) === value)
    if (same) return openPad(same.id)
    const pad = blankPad(tokenize(value))
    setPadState((s) => ({ current: pad.id, pads: [pad, ...s.pads.filter((p) => !isBlank(p))] }))
    showPad(pad.toks)
  }

  /** Development only: show what a new visitor sees, or put everything back. */
  const toggleFirstRun = () => {
    setCheckOpen(false)
    if (!firstRun) {
      const pad = blankPad(tokenize(SAMPLE))
      setFirstRun({ id: pad.id, back: padState.current, hinted, view })
      setPadState((s) => ({ current: pad.id, pads: [pad, ...s.pads] }))
      setHinted(false)
      setView('wrap')
      return showPad(pad.toks)
    }
    const rest = padState.pads.filter((p) => p.id !== firstRun.id)
    setFirstRun(null)
    setHinted(firstRun.hinted)
    setView(firstRun.view)
    saveView(firstRun.view)
    if (padState.current !== firstRun.id) return setPadState((s) => ({ ...s, pads: rest }))
    const next = rest.find((p) => p.id === firstRun.back) ?? rest[0] ?? blankPad()
    setPadState({ current: next.id, pads: rest.length ? rest : [next] })
    showPad(next.toks)
  }

  const deletePad = (id: string) => {
    const rest = padState.pads.filter((p) => p.id !== id)
    if (id !== padState.current) return setPadState((s) => ({ ...s, pads: rest }))
    const next = sortPads(rest, padSort).find((p) => !isBlank(p)) ?? blankPad()
    setPadState({ current: next.id, pads: rest.some((p) => p.id === next.id) ? rest : [next, ...rest] })
    showPad(next.toks)
  }

  /** Step to the pad above (-1) or below (+1) in the menu's order. */
  const flipPad = (dir: 1 | -1) => {
    const list = orderedPads.filter((p) => !isBlank(p) || p.id === padState.current)
    const at = list.findIndex((p) => p.id === padState.current)
    const target = list[at + dir]
    if (target) openPad(target.id)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setCopyNote('Copied')
    } catch {
      setCopyNote('Copy failed')
    }
  }

  const changeView = (next: View) => {
    // Line breaks are drawn differently on one line, which resets the textarea's caret.
    pendingCaret.current = areaRef.current?.selectionEnd ?? null
    setView(next)
    saveView(next)
  }

  // On one line the textarea holds spaces for line breaks, so put the real ones back.
  const onCopyOrCut = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart: from, selectionEnd: to } = e.currentTarget
    if (!text.slice(from, to).includes('\n')) return
    e.preventDefault()
    e.clipboardData.setData('text/plain', text.slice(from, to))
    if (e.type === 'cut') document.execCommand('delete')
  }

  // ---- keyboard ----------------------------------------------------------

  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.key.toLowerCase() === 'z') {
      e.preventDefault()
      if (e.shiftKey) redo()
      else undo()
      return
    }
    if (mod && e.key === 'Enter') {
      e.preventDefault()
      return newPad()
    }
    if (e.altKey && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
      e.preventDefault()
      return flipPad(e.key === 'ArrowUp' ? -1 : 1)
    }
    if (mod || e.altKey) return

    if (!range) {
      if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && !e.shiftKey) {
        // With a word or phrase selected, up or down opens its list.
        const s = opened(e.currentTarget.selectionStart, e.currentTarget.selectionEnd)
        if (!s) return
        e.preventDefault()
        return setSel(s)
      }
      if (wrap && e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
        // Enter after a bullet starts the next one. On an empty bullet it ends the list.
        const el = e.currentTarget
        const { selectionStart: from, selectionEnd: to } = el
        const start = from ? text.lastIndexOf('\n', from - 1) + 1 : 0
        const mark = text.slice(start, from).match(BULLET)?.[0]
        if (!mark) return
        e.preventDefault()
        const empty = from === to && !text.slice(start + mark.length).split('\n')[0].trim()
        if (empty) {
          el.setSelectionRange(start, from)
          document.execCommand('delete')
        } else document.execCommand('insertText', false, `\n${mark}`)
        return
      }
      if (e.key === 'Tab' && ghostText) {
        e.preventDefault()
        acceptGhost()
      } else if (e.key === 'Tab' && offer && !e.shiftKey) {
        e.preventDefault()
        acceptOffer()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        const { selectionStart: from, selectionEnd: to } = e.currentTarget
        if (from !== to) return e.currentTarget.setSelectionRange(to, to)
        if (ghostText) return setGhost(null)
        if (offer) return skipOffer()
        // Esc with a bare caret opens the word it sits in.
        const pos = knobs.lists ? wordAt(toks, from) : -1
        if (pos >= 0) setSel({ anchor: pos, focus: pos })
      }
      return
    }

    const n = words.length
    const move = (dir: 1 | -1) => {
      e.preventDefault()
      lastDir.current = dir
      let s = sel
      let len = n
      if (preview != null) ({ sel: s, n: len } = commit(preview))
      if (!len || !s) return
      if (e.shiftKey) {
        return setSel({ anchor: s.anchor, focus: Math.max(0, Math.min(len - 1, s.focus + dir)) })
      }
      const lo = Math.min(s.anchor, s.focus)
      const hi = Math.max(s.anchor, s.focus)
      const p = Math.max(0, Math.min(len - 1, (dir > 0 ? hi : lo) + dir))
      setSel({ anchor: p, focus: p })
    }

    switch (e.key) {
      case 'ArrowRight':
        return move(1)
      case 'ArrowLeft':
        return move(-1)
      // Up and down cycle one loop: the original, each alternative, the cut,
      // then back to the original. Neither key ever dead-ends, and up from the
      // original always lands on the cut, even while the rest load.
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault()
        const loop = [null, ...items.map((_, i) => i), CUT]
        const step = e.key === 'ArrowDown' ? 1 : -1
        return setPreview((p) => loop[(loop.indexOf(p) + step + loop.length) % loop.length])
      }
      case 'Enter':
        e.preventDefault()
        if (preview != null) return keep(preview)
        return release()
      case 'Escape':
        e.preventDefault()
        if (preview != null) return setPreview(null)
        return release()
    }
  }

  // ---- render ------------------------------------------------------------

  // The phrase around the open word stays bright so it can be reread with each
  // option in place: out to the nearest clause break, at most four words a side.
  const fragment = useMemo((): [number, number] | null => {
    if (tokA < 0) return null
    const BREAK = /[.,;:!?\u2014\u2013()"\u201C\u201D\n]/
    const reach = (from: number, step: 1 | -1) => {
      let edge = from
      let n = 0
      for (let i = from + step; i >= 0 && i < toks.length; i += step) {
        const t = toks[i]
        if (t.k !== 'w' && BREAK.test(t.t)) break
        if (t.k === 'w') {
          if (n === 4) break
          n++
          edge = i
        }
      }
      return edge
    }
    return [reach(tokA, -1), reach(tokB, 1)]
  }, [toks, tokA, tokB])
  const near = (i: number) => !!fragment && i >= fragment[0] && i <= fragment[1]

  // Only the wrapped column shows lines, so only it shows bullets.
  const bullets = useMemo(() => (wrap ? bulletMarks(toks) : new Set<string>()), [toks, wrap])

  const renderWord = (t: Tok, i = -1) => {
    const within = (r?: Range) => !!r && i >= r[0] && i < r[1]
    const cls =
      [
        bullets.has(t.id) && 'bullet',
        near(i) && 'near',
        !t.kept && rewriting.some(within) && 'rewriting',
        !range && offers.some((o) => within(o.where)) && 'reached',
        within(offer?.where) && 'offered',
      ]
        .filter(Boolean)
        .join(' ') || undefined
    return knobs.motion && flap.has(t.id) ? (
      <span key={t.id} className={cls}>
        <Flap text={drawn(t.t)} from={flap.get(t.id)} />
      </span>
    ) : (
      <span key={t.id} className={cls} data-w={t.k === 'w' ? t.id : undefined}>
        {drawn(t.t)}
      </span>
    )
  }

  /** The text with the fix in place: corrections in color, dropped words struck out. */
  const renderFix = () =>
    fixShown?.map((e, i) => {
      if ('same' in e) {
        return (
          <span key={i}>
            {e.same.map((t) => (bullets.has(t.id) ? <span key={t.id} className="bullet">{t.t}</span> : drawn(t.t)))}
          </span>
        )
      }
      const [was, now] = [drawn(e.was), drawn(e.now)]
      const cut = !now.trim() && !!was.trim()
      return (
        <span key={i} className={`pv${cut ? ' cut' : ''}`}>
          {/* A flipping word can't wrap, so longer changes just appear. */}
          {knobs.motion && !cut && !/\s/.test(now) ? <Flap text={now} from={was} /> : cut ? was : now}
        </span>
      )
    })

  const renderTokens = () => {
    const out: ReactNode[] = []
    let i = 0
    // While trying an option, show exactly what it changes, including any
    // small repair it makes elsewhere in the sentence.
    const pvNext = preview != null ? nextFor(preview) : undefined
    const pv = pvNext ? diffRegion(toks, pvNext) : null
    const selStart = pv ? Math.min(pv.p, tokA) : tokA
    const selEnd = pv ? Math.max(pv.endA - 1, tokB, pv.p - 1) : tokB
    while (i < toks.length) {
      if (i === selStart && tokA >= 0) {
        const inner: ReactNode[] = []
        const plain = (from: number, to: number) => {
          for (let j = from; j < to; j++) inner.push(renderWord(toks[j]))
        }
        if (pv && pvNext) {
          plain(selStart, pv.p)
          const added = drawn(toText(pvNext.slice(pv.p, pv.endB)))
          const removed = drawn(toText(toks.slice(pv.p, pv.endA)))
          inner.push(
            <span key="pv" className={`pv${added.trim() ? '' : ' cut'}`}>
              {knobs.motion ? (
                <Flap text={added.trim() ? added : removed} from={removed} />
              ) : (
                added.trim() ? added : removed
              )}
            </span>,
          )
          plain(pv.endA, selEnd + 1)
        } else {
          plain(tokA, tokB + 1)
        }
        out.push(
          <span key="sel" className="selspan">
            {inner}
          </span>,
        )
        i = selEnd + 1
        continue
      }
      out.push(renderWord(toks[i], i))
      i++
    }
    return out
  }


  /** Clicking a key in the hint goes through the same handler as pressing it. */
  const pressKey = (key: string) =>
    areaRef.current?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))

  return (
    <div className={`app${knobs.motion ? '' : ' still'}`}>
      <header className="bar">
        <PadsMenu
          pads={orderedPads}
          current={padState.current}
          sort={padSort}
          onSort={setPadSort}
          onOpen={openPad}
          onDelete={deletePad}
          onNew={newPad}
          sampleSize={sampleSize}
        />
        <ViewToggle view={view} onView={changeView} />
        <nav className="tools">
          {rules.length > 0 && (
            <div className={`check${checkOpen ? ' open' : ''}${rules[0].rule === 'mistakes' ? '' : ' style'}`}>
              <button
                className="check-icon"
                aria-label={checkOpen ? 'Hide the check' : `Check: ${summary}`}
                aria-expanded={checkOpen}
                title={checkOpen ? undefined : 'Something to check'}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setCheckOpen((v) => !v)}
              >
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
                  <circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" strokeWidth="1.25" />
                  <path d="M8 4.6v4.1" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                  <circle cx="8" cy="11.2" r="0.9" fill="currentColor" />
                </svg>
              </button>
              {checkOpen && (
                <ul className="issues">
                  {rules.map((r) => (
                    <li key={r.rule}>
                      <span>{r.label}</span>
                      <span className="count">{r.count}</span>
                      <button
                        className="fix"
                        aria-label={`Fix ${r.label.toLowerCase()}`}
                        onMouseDown={(e) => e.preventDefault()}
                        onMouseEnter={() => setTryFix(r.rule)}
                        onMouseLeave={() => setTryFix(null)}
                        onFocus={() => setTryFix(r.rule)}
                        onBlur={() => setTryFix(null)}
                        onClick={() => applyFix(r.rule)}
                      >
                        Fix it
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="copy">
            <button className="ghost ghost-icon" aria-label="Copy" title="Copy" onClick={copy} disabled={!text.trim()}>
              <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden>
                <rect x="5.5" y="5.5" width="8" height="8" rx="1.5" />
                <path d="M10.5 5.5V4A1.5 1.5 0 0 0 9 2.5H4A1.5 1.5 0 0 0 2.5 4v5A1.5 1.5 0 0 0 4 10.5h1.5" />
              </svg>
            </button>
            {copyNote && <div className="toast">{copyNote}</div>}
          </div>
          <button
            className={`ghost ghost-icon${aboutOpen ? ' on' : ''}`}
            aria-label={aboutOpen ? 'Close About' : 'About'}
            title={aboutOpen ? 'Close' : 'About'}
            aria-expanded={aboutOpen}
            aria-controls="about"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => setAboutOpen((v) => !v)}
          >
            {/* No circle, so it isn't mistaken for the check's icon. */}
            <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
              <path
                d={aboutOpen ? 'M4.5 4.5l7 7M11.5 4.5l-7 7' : 'M5.25 5.75a2.75 2.75 0 1 1 4.2 2.33C8.5 8.67 8 9.1 8 10.1'}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.25"
                strokeLinecap="round"
              />
              {!aboutOpen && <circle cx="8" cy="12.75" r="0.8" fill="currentColor" />}
            </svg>
          </button>
        </nav>
      </header>

      {aboutOpen && <About onClose={() => setAboutOpen(false)} />}

      <main
        ref={stageRef}
        className={`stage${wrap ? ' wrap' : ''}${range ? ' locked' : ''}`}
        onMouseDown={(e) => {
          if (e.target === e.currentTarget && range) {
            e.preventDefault()
            release()
          }
        }}
      >
        <div className="column">
          {/* The visible text is drawn underneath; the textarea on top takes
              the typing, caret and selection, with its own letters invisible. */}
          <div className={`surface${fixShown ? ' fixing' : range ? ' focusing' : ''}${range && !knobs.dim ? ' undimmed' : ''}${offer ? ' offering' : ''}`}>
            <div className="text mirror" aria-hidden>
              {renderFix() ?? renderTokens()}
              {ghostText && <span className="ghost-text">{ghostText}</span>}
              <span ref={endRef} className="end">
                {'\u200b'}
              </span>
            </div>
            <textarea
              ref={areaRef}
              className="text area"
              value={drawn(text)}
              spellCheck={false}
              placeholder="Write a sentence."
              aria-label="Your text"
              onChange={(e) => {
                const { value, selectionEnd } = e.target
                if (wrap) return onType(value)
                // A typed line break is redrawn as a space, which would send
                // the caret to the end.
                if (value.includes('\n')) pendingCaret.current = selectionEnd
                onType(restoreBreaks(text, value, selectionEnd))
              }}
              onCopy={onCopyOrCut}
              onCut={onCopyOrCut}
              onSelect={readSelection}
              onKeyDown={onKeyDown}
              onFocus={() => {
                setFocused(true)
                readSelection()
              }}
              onBlur={() => setFocused(false)}
              onMouseDown={() => (dragging.current = true)}
              onMouseMove={(e) => onHover(e.clientX, e.clientY)}
              onMouseLeave={() => onHover(-1, -1)}
            />
            <Panel
              open={panelOpen && !fixShown}
              anchorKey={range ? `${range[0]}:${range[1]}:${view}` : ''}
              wrap={wrap}
              items={items}
              loading={altsLoading}
              slots={knobs.options}
              error={altsError}
              original={selText}
              preview={preview}
              onCommit={keep}
              onRegen={regenerate}
            />
          </div>

          {offer && (
            <Offer
              key={offer.from}
              from={offer.from}
              to={offer.to}
              why={offer.why}
              left={offers.length}
              onAccept={acceptOffer}
              onSkip={skipOffer}
            />
          )}

          {knobs.hints && !hinted && text.trim() && (
            <p className="hint">Suggestions appear as you write. Press tab to take one.</p>
          )}

          {knobs.hints && hinted && words.length > 0 && (
            <p className="hint">
              {words.length} {words.length === 1 ? 'word' : 'words'}
              <PaceNote pace={pace} />
            </p>
          )}
        </div>
      </main>

      {!wrap && !range && <Scrollbar stage={stageRef} />}

      {knobs.hints && (panelOpen || (openable && focused && !range)) && (
        <KeyHint open={panelOpen} onKey={pressKey} />
      )}

      {import.meta.env.DEV && (
        <DevPanel
          onText={prefill}
          firstRun={!!firstRun}
          onFirstRun={toggleFirstRun}
          sampleSize={sampleSize}
          onSampleSize={setSampleSize}
          knobs={knobs}
          onKnobs={changeKnobs}
          timing={timing ? describeTiming(timing) : ''}
        />
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
