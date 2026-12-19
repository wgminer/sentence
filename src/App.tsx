import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import {
  carryOver,
  markedText,
  offsetOf,
  applyOption,
  applyText,
  applyWhole,
  diffRegion,
  wordRange,
  spanText,
  toText,
  tokenize,
  wordIndices,
  type Tok,
} from './tokens'
import {
  requestAlternates,
  requestBatch,
  requestCompletion,
  requestReadback,
  requestTighten,
  streamAlternates,
  thesaurus,
  type Alternate,
  type Readback,
} from './api'
import { useKnobs } from './knobs'
import KnobsMenu from './KnobsMenu'
import PadsMenu from './PadsMenu'
import { blankPad, isBlank, loadPads, savePads, type Pads } from './pads'
import Panel from './Panel'
import Flap from './Flap'
import { analyze, clarityOptions, describe, type MarkKind } from './clarity'
import ClarityBar, { type Tight } from './ClarityBar'

type Sel = { anchor: number; focus: number } | null

interface AltState {
  key: string
  items: Alternate[]
  loading: boolean
  error?: string
  /** Showing alternates from a slightly older version of the text while fresh ones load. */
  refreshing?: boolean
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

/** How the open word's list arrived, for the timing readout. */
interface Timing {
  key: string
  word: string
  start: number
  source: string
  thes?: number
  first?: number
  done?: number
  failed?: boolean
}

const fmtMs = (n: number) => (n < 1000 ? `${Math.round(n)}ms` : `${(n / 1000).toFixed(1)}s`)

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
  data: Readback | null
  /** The text this readback describes. */
  forText?: string
}

// A test sentence that exercises the minimal rewrite: swap "old" for "faded"
// and "An" has to become "A"; swap "letter" for "letters" and "is" has to
// become "are". It ends in a period, so the check and fetching ahead run.
const SAMPLE = 'An old letter she never sent is still waiting in the drawer.'
const HINTED = 'sentence:hinted'

const loadHinted = () => {
  try {
    return localStorage.getItem(HINTED) === '1'
  } catch {
    return false
  }
}

const CLARITY = 'sentence:clarity'

const loadClarity = () => {
  try {
    return localStorage.getItem(CLARITY) !== '0'
  } catch {
    return true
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
  const [toks, setToks] = useState<Tok[]>(
    () => padState.pads.find((p) => p.id === padState.current)?.toks ?? [],
  )
  const [sel, setSel] = useState<Sel>(null)
  const [checkOpen, setCheckOpen] = useState(false)
  const [alts, setAlts] = useState<AltState>({ key: '', items: [], loading: false })
  const [preview, setPreview] = useState<number | null>(null)
  const [regen, setRegen] = useState(0)
  const [reading, setReading] = useState<ReadState>({ data: null })
  const [flap, setFlap] = useState<Map<string, string>>(new Map())
  const [focused, setFocused] = useState(false)
  const [atEnd, setAtEnd] = useState(false)
  const [ghost, setGhost] = useState<{ forText: string; text: string } | null>(null)
  const [hinted, setHinted] = useState(loadHinted)
  const [toast, setToast] = useState('')
  const [knobs, setKnobs] = useKnobs()
  // Thesaurus options for the open span, shown above the model's.
  const [thes, setThes] = useState<{ key: string; items: Alternate[] }>({ key: '', items: [] })
  const [timing, setTiming] = useState<Timing | null>(null)
  const [clarity, setClarity] = useState(loadClarity)
  const [tight, setTight] = useState<Tight | null>(null)
  const altsRef = useRef(alts)
  altsRef.current = alts

  const cache = useRef(new Map<string, Alternate[]>())
  const loose = useRef(new Map<string, Alternate[]>())
  const inflight = useRef(new Map<string, Flight>())
  const completions = useRef(new Map<string, string>())
  const lastDir = useRef<1 | -1>(1)
  const previewRef = useRef<number | null>(null)
  const past = useRef<Tok[][]>([])
  const future = useRef<Tok[][]>([])
  const lastTyped = useRef(0)
  const lastRead = useRef('')
  const dragging = useRef(false)
  const areaRef = useRef<HTMLTextAreaElement>(null)
  const pendingCaret = useRef<number | null>(null)

  const text = useMemo(() => toText(toks), [toks])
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
  const report = useMemo(() => analyze(toks), [toks])
  const tightNow = tight && tight.forText === text ? tight : null
  // Plainer wordings for the open span (a cut for an adverb, the plain form of
  // a wordy phrase), shown first in the list.
  const clarityItems = useMemo(
    (): Alternate[] => (clarity && tokA >= 0 ? clarityOptions(toks, report, tokA, tokB) : []),
    [clarity, toks, report, tokA, tokB],
  )
  const modelItems = alts.key === altKey ? alts.items : []
  const thesItems = thes.key === altKey ? thes.items : []
  // Thesaurus words stay on top once shown; model options follow, so arriving
  // options never push the ones under the pointer around.
  const rawItems = useMemo(() => {
    if (!thesItems.length && !clarityItems.length) return modelItems
    const seen = new Set<string>()
    return [...clarityItems, ...thesItems, ...modelItems].filter((a) => {
      const k = a.text.toLowerCase()
      if (seen.has(k)) return false
      seen.add(k)
      return true
    })
  }, [clarityItems, thesItems, modelItems])
  // Check every option against the text as it stands, and only offer the ones
  // that apply cleanly.
  const fitted = useMemo(() => {
    const out: { item: Alternate; next: Tok[] }[] = []
    if (tokA < 0) return out
    for (const item of rawItems) {
      // A plainer wording replaces its whole phrase, whichever word is open.
      const next =
        item.nuance === 'clarity' && item.full ? applyWhole(toks, item.full) : applyOption(toks, tokA, tokB, item)
      if (next) out.push({ item, next })
    }
    return out
  }, [rawItems, toks, tokA, tokB])
  const items = useMemo(() => fitted.map((f) => f.item), [fitted])
  const altsLoading = alts.key !== altKey || alts.loading
  previewRef.current = preview
  const ghostText = ghost && ghost.forText === text && focused && atEnd && !range ? ghost.text : ''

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
    if (flying) {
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
    const body = { text: markedText(t, a, b), span: spanText(t, a, b), tried: [...(t[a].past ?? [])] }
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
    flight.promise = request
      .then((res) => {
        cache.current.set(key, res)
        loose.current.set(lk, res)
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
    const batch = requestBatch({ text: toText(t), targets: ranges, count: knobs.batchCount }, ctrl.signal)
    targets.forEach((i, n) => {
      const key = keyFor(t, i, i)
      const flight: Flight = {
        promise: batch
          .then((res) => {
            const hit = res.find((w) => w.start === ranges[n].start)
            if (hit?.options.length) return hit.options.map((o) => ({ text: o }))
            return requestAlternates(
              { text: markedText(t, i, i), span: spanText(t, i, i), tried: [...(t[i].past ?? [])] },
              ctrl.signal,
            )
          })
          .then((res) => {
            cache.current.set(key, res)
            loose.current.set(looseFor(t, i, i), res)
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
    if (!knobs.hover) return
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
  useEffect(() => savePads(padState), [padState])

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
    if (!altKey) return setTiming(null)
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
      source: flying ? (flying.batch ? 'sentence prefetch in flight' : 'prefetch in flight') : knobs.stream ? 'stream' : 'request',
    })
    // Same words in the same slot from a slightly older text: show those now,
    // and swap in fresh ones when they arrive (unless the writer is mid-try).
    const stale = loose.current.get(looseFor(toks, tokA, tokB))
    setAlts({ key, items: stale ?? [], loading: !stale, refreshing: !!stale })
    if (stale) mark({ first: 0 })
    let live = true
    const ctrl = new AbortController()

    // Thesaurus words, only when nothing is on screen yet.
    if (knobs.thesaurus && !stale && !flying?.partial.length) {
      const left = tokA > 0 ? toks.slice(0, tokA).filter((t) => t.k === 'w').pop()?.t ?? '' : ''
      const right = toks.slice(tokB + 1).find((t) => t.k === 'w')?.t ?? ''
      thesaurus(spanText(toks, tokA, tokB), left, right, ctrl.signal).then((items) => {
        if (!live || !items.length) return
        // Too late to go on top without moving things: the model already answered.
        const now = altsRef.current
        if (now.key === key && now.items.length) return
        setThes({ key, items })
        setTiming((t) => (t && t.key === key ? { ...t, thes: since(), first: t.first ?? since() } : t))
      })
    }

    const go = () => {
      const promise = fetchAlts(toks, tokA, tokB, false)
      const flight = inflight.current.get(key)
      const onPartial = (soFar: Alternate[]) => {
        if (!live || !soFar.length) return
        setTiming((t) => (t && t.key === key && t.first == null ? { ...t, first: since() } : t))
        setAlts((s) => (s.key !== key || (s.refreshing && previewRef.current != null) ? s : { key, items: soFar, loading: true }))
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
          setAlts((s) => {
            if (s.key !== key) return s
            if (s.refreshing && previewRef.current != null) return { ...s, refreshing: false }
            return { key, items: res, loading: false }
          })
        })
        .catch((e) => {
          if (!live || isAbort(e)) return
          mark({ done: since(), failed: true })
          setAlts((s) => {
            if (s.key !== key) return s
            if (s.items.length) return { ...s, loading: false, refreshing: false }
            return { key, items: [], loading: false, error: errText(e) }
          })
        })
      return () => flight?.listeners.delete(onPartial)
    }
    // Already on its way (prefetched)? Attach now. Otherwise wait a beat, so
    // sweeping across words with the arrow keys doesn't fire a request per word.
    let detach: (() => void) | undefined
    const timer = flying ? ((detach = go()), null) : setTimeout(() => (detach = go()), 200)
    return () => {
      live = false
      ctrl.abort()
      detach?.()
      if (timer) clearTimeout(timer)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [altKey, regen])

  // Fetch ahead: the words the writer is likely to open next. While a sentence
  // is still being written this waits, so typing doesn't fire requests.
  useEffect(() => {
    if (!words.length) return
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
  }, [ctx, range?.[0], range?.[1], finished, knobs.batch])

  // Check the text for a mechanical problem once it looks finished.
  useEffect(() => {
    if (!text.trim() || (!finished && !range) || lastRead.current === text) return
    const ctrl = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const data = await requestReadback({ text }, ctrl.signal)
        lastRead.current = text
        setReading({ data, forText: text })
      } catch {
        /* a missed check is fine; the next edit tries again */
      }
    }, 1500)
    return () => {
      clearTimeout(timer)
      ctrl.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text, finished, !!range])

  // Tab completion: when the caret rests at the end of the text, ask for the
  // next few words and show them faintly after it.
  useEffect(() => {
    if (!focused || !atEnd || range || !text.trim() || ghost?.forText === text) return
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
  }, [text, focused, atEnd, !!range])

  // A new problem (or none) starts with the check folded away.
  const issue = reading.data?.issue && reading.forText === text ? reading.data.issue : ''
  useEffect(() => setCheckOpen(false), [issue])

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
    const up = () => (dragging.current = false)
    // React only reports a selection when the mouse comes up. Follow it live,
    // so the highlight tracks a drag across words.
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
  }, [sel, toks, words.length])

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

  /** Read the textarea's selection: a range over words opens them. */
  const readSelection = () => {
    const el = areaRef.current
    if (!el) return
    const { selectionStart: s, selectionEnd: e, value } = el
    setAtEnd(s === e && !value.slice(e).trim())
    const next = s === e ? null : wordsIn(toks, s, e)
    setSel((prev) => (sameSel(prev, next) ? prev : next))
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
      // Show the rest of the list right away while fresh options load for the
      // new wording. Each option still carries its full text, and is checked
      // again against the new text before it's offered.
      const now = spanText(next, nw[s.anchor], nw[s.focus])
      const others = carry.filter((a) => a.text !== now && a.text !== before && a.nuance !== 'previous')
      const list = [{ text: before, full: text, nuance: 'previous' }, ...others]
      loose.current.set(looseFor(next, nw[s.anchor], nw[s.focus]), list)
    }
    setSel(s)
    return { sel: s, n: nw.length }
  }

  // Prefer a small, local repair (see applyText) so word history survives. If
  // the suggested fix is bigger than that, still offer it, applied as a whole.
  const fixNext = useMemo(() => {
    const fixed = reading.data?.fixed
    if (!fixed || reading.forText !== text) return null
    return applyText(toks, fixed) ?? applyWhole(toks, fixed)
  }, [reading, text, toks])

  const applyFix = () => {
    if (!fixNext) return
    caretAfterChange(toks, fixNext)
    update(fixNext, true)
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

  // Trying an option already flipped it into place, so keeping it doesn't
  // flip again. Picking one without trying it first does.
  const commit = (i: number) => {
    const f = fitted[i]
    if (!f) return { sel, n: words.length }
    return applyNext(f.next, items, preview !== i)
  }

  // Picking an option (click or Enter) keeps it and closes the list, with the
  // caret right after the change. The rest of the list is still remembered, so
  // reopening the word offers it again at once.
  const keep = (i: number) => {
    const f = fitted[i]
    if (!f) return
    commit(i)
    caretAfterChange(toks, f.next)
    setSel(null)
  }

  // ---- pads ----------------------------------------------------------------

  /** Show another pad's text, with a fresh undo history and the caret at its end. */
  const showPad = (next: Tok[]) => {
    setSel(null)
    setPreview(null)
    setGhost(null)
    setFlap(new Map())
    past.current = []
    future.current = []
    pendingCaret.current = toText(next).length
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
    const pad = blankPad()
    setPadState((s) => ({ current: pad.id, pads: [pad, ...s.pads] }))
    showPad([])
    setToast('Saved')
  }

  const deletePad = (id: string) => {
    const rest = padState.pads.filter((p) => p.id !== id)
    if (id !== padState.current) return setPadState((s) => ({ ...s, pads: rest }))
    const next = rest.find((p) => !isBlank(p)) ?? blankPad()
    setPadState({ current: next.id, pads: rest.some((p) => p.id === next.id) ? rest : [next, ...rest] })
    showPad(next.toks)
  }

  /** Step to the next newer (-1) or older (+1) pad. */
  const flipPad = (dir: 1 | -1) => {
    const list = padState.pads.filter((p) => !isBlank(p) || p.id === padState.current)
    const at = list.findIndex((p) => p.id === padState.current)
    const target = list[at + dir]
    if (target) openPad(target.id)
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text)
      setToast('Copied')
    } catch {
      setToast('Copy failed')
    }
  }

  // ---- clarity -----------------------------------------------------------

  const toggleClarity = () => {
    const on = !clarity
    setClarity(on)
    try {
      localStorage.setItem(CLARITY, on ? '1' : '0')
    } catch {
      /* storage unavailable */
    }
  }

  /** Open the next marked phrase of a kind, after the open one, wrapping around. */
  const pickMark = (kind: MarkKind) => {
    const list = report.marks.filter((m) => m.kind === kind).sort((x, y) => x.a - y.a)
    const m = list.find((m) => m.a > tokA) ?? list[0]
    const r = m && wordRange(toks, m.a, m.b + 1)
    if (!r) return
    areaRef.current?.focus()
    setPreview(null)
    setSel({ anchor: r[0], focus: r[1] })
  }

  const tightCtrl = useRef<AbortController | null>(null)
  const tighten = async () => {
    const forText = text
    tightCtrl.current?.abort()
    const ctrl = new AbortController()
    tightCtrl.current = ctrl
    setTight({ forText, loading: true })
    try {
      const res = await requestTighten({ text: forText, flags: describe(toks, report) }, ctrl.signal)
      if (!res.text) {
        setTight(null)
        setToast('Already tight')
        return
      }
      const after = analyze(tokenize(res.text))
      setTight({ forText, loading: false, text: res.text, note: res.note, after })
    } catch (e) {
      if (!isAbort(e)) setTight({ forText, loading: false, error: errText(e) })
    }
  }

  const applyTight = () => {
    const next = tightNow?.text ? applyWhole(toks, tightNow.text) : null
    setTight(null)
    if (!next) return
    caretAfterChange(toks, next)
    update(next, true)
    setSel(null)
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
      if (e.key === 'Tab' && ghostText) {
        e.preventDefault()
        acceptGhost()
      } else if (e.key === 'Escape') {
        e.preventDefault()
        if (ghostText) return setGhost(null)
        // Esc with a bare caret opens the word it sits in, or the whole
        // marked phrase it belongs to.
        const pos = wordAt(toks, e.currentTarget.selectionStart)
        if (pos < 0) return
        const m = clarity ? report.marks.find((m) => m.a <= words[pos] && words[pos] <= m.b) : undefined
        const r = m && m.a !== m.b ? wordRange(toks, m.a, m.b + 1) : null
        setSel(r ? { anchor: r[0], focus: r[1] } : { anchor: pos, focus: pos })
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
      // Up and down cycle one loop: the original, then each alternative, then
      // back to the original. Neither key ever dead-ends.
      case 'ArrowDown':
      case 'ArrowUp': {
        e.preventDefault()
        const len = items.length
        if (!len) return
        const step = e.key === 'ArrowDown' ? 1 : -1
        return setPreview((p) => {
          const at = p == null ? len : p // the original sits at index len
          const next = (at + step + len + 1) % (len + 1)
          return next === len ? null : next
        })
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

  const renderWord = (t: Tok, i = -1) => {
    const cls = [near(i) ? 'near' : '', clarity && i >= 0 ? report.cls[i] : ''].filter(Boolean).join(' ') || undefined
    return flap.has(t.id) ? (
      <span key={t.id} className={cls}>
        <Flap text={t.t} from={flap.get(t.id)} />
      </span>
    ) : (
      <span key={t.id} className={cls} data-w={t.k === 'w' ? t.id : undefined}>
        {t.t}
      </span>
    )
  }

  const renderTokens = () => {
    const out: ReactNode[] = []
    let i = 0
    // While trying an option, show exactly what it changes, including any
    // small repair it makes elsewhere in the sentence.
    const pvNext = preview != null ? fitted[preview]?.next : undefined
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
          const added = toText(pvNext.slice(pv.p, pv.endB))
          const removed = toText(toks.slice(pv.p, pv.endA))
          inner.push(
            <span key="pv" className={`pv${added.trim() ? '' : ' cut'}`}>
              <Flap text={added.trim() ? added : removed} from={removed} />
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


  return (
    <div className="app">
      <header className="bar">
        <div className="brand">
          Sentence<span className="dot">.</span>
        </div>
        <nav className="tools">
          {issue && (
            <div className={`check${checkOpen ? ' open' : ''}`}>
              <button
                className="check-icon"
                aria-label={checkOpen ? 'Hide the check' : `Check: ${issue}`}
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
                <p className="issue">
                  {issue}
                  {fixNext && (
                    <button className="fix" onMouseDown={(e) => e.preventDefault()} onClick={applyFix}>
                      Fix it
                    </button>
                  )}
                </p>
              )}
            </div>
          )}
          <button
            className={`ghost${clarity ? ' on' : ''}`}
            aria-pressed={clarity}
            onMouseDown={(e) => e.preventDefault()}
            onClick={toggleClarity}
            title="Mark hard sentences, adverbs, passive voice and wordy phrases"
          >
            Clarity
          </button>
          <KnobsMenu knobs={knobs} onChange={setKnobs} />
          <button className="ghost" onClick={copy} disabled={!text.trim()}>
            Copy
          </button>
          <PadsMenu pads={padState.pads} current={padState.current} onOpen={openPad} onDelete={deletePad} />
          <button className="ghost" onClick={newPad} title="Save this pad and start a new one">
            New
          </button>
        </nav>
      </header>

      <main
        className="stage"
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
          <div className={`surface${range ? ' focusing listing' : ''}${clarity ? ' clarity' : ''}`}>
            <div className="text mirror" aria-hidden>
              {renderTokens()}
              {ghostText && <span className="ghost-text">{ghostText}</span>}
              {'\u200b'}
            </div>
            <textarea
              ref={areaRef}
              className="text area"
              value={text}
              spellCheck={false}
              placeholder="Write a sentence."
              aria-label="Your text"
              onChange={(e) => onType(e.target.value)}
              onSelect={readSelection}
              onKeyDown={onKeyDown}
              onFocus={() => {
                setFocused(true)
                readSelection()
              }}
              onBlur={() => setFocused(false)}
              onMouseDown={(e) => {
                // A plain click on a word inside the open span selects just
                // that word, instead of collapsing to a caret.
                if (range && e.button === 0 && e.detail === 1 && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                  const id = wordAtPoint(e.clientX, e.clientY)
                  const w = id ? words.findIndex((i) => toks[i].id === id) : -1
                  if (w >= range[0] && w <= range[1]) {
                    e.preventDefault()
                    setPreview(null)
                    const s = { anchor: w, focus: w }
                    setSel((prev) => (sameSel(prev, s) ? prev : s))
                    return
                  }
                }
                dragging.current = true
              }}
              onMouseMove={(e) => onHover(e.clientX, e.clientY)}
              onMouseLeave={() => onHover(-1, -1)}
              onMouseUp={() => {
                dragging.current = false
                // Snap a dragged or double-clicked selection onto whole words.
                requestAnimationFrame(() => {
                  const el = areaRef.current
                  if (!el || el.selectionStart === el.selectionEnd) return
                  const s = wordsIn(toks, el.selectionStart, el.selectionEnd)
                  if (!s) return
                  const [a, b] = charRange(toks, s)
                  el.setSelectionRange(a, b)
                  setSel((prev) => (sameSel(prev, s) ? prev : s))
                })
              }}
            />
            <Panel
              open={panelOpen}
              anchorKey={range ? `${range[0]}:${range[1]}` : ''}
              items={items}
              loading={altsLoading && !alts.error}
              pending={alts.key === altKey && alts.loading && rawItems.length > 0}
              error={
                alts.key === altKey
                  ? alts.error ||
                    (!altsLoading && rawItems.length > 0 && items.length === 0
                      ? 'None of these fit the sentence as it stands.'
                      : undefined)
                  : undefined
              }
              original={selText}
              preview={preview}
              onCommit={keep}
              onRegen={regenerate}
            />
          </div>

          {!hinted && text.trim() && (
            <p className="hint">Double-click a word to try others. Tab takes a suggestion.</p>
          )}

          {clarity && text.trim() && (
            <ClarityBar
              report={report}
              tight={tightNow}
              onPick={pickMark}
              onTighten={tighten}
              onUse={applyTight}
              onDismiss={() => setTight(null)}
            />
          )}

        </div>
      </main>


      {knobs.timing && timing && (
        <div className="timing" aria-live="off">
          <span className="timing-word">{timing.word}</span>
          {' '}
          {timing.source}
          {timing.thes != null && ` · thesaurus ${fmtMs(timing.thes)}`}
          {timing.first != null && timing.done !== 0 && ` · first ${fmtMs(timing.first)}`}
          {timing.done != null
            ? ` · ${timing.failed ? 'failed after' : 'all'} ${fmtMs(timing.done)}`
            : ' · waiting'}
        </div>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  )
}
