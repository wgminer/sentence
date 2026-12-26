import { useEffect, useRef, useState } from 'react'

/** A pause longer than this ends the run. */
export const PAUSE = 3000
/** Words typed before the pace shows. */
const START = 20
/** The pace then changes only once per this many words, so it isn't always ticking. */
const STEP = 10

export interface Run {
  began: number
  last: number
  chars: number
  words: number
}

export interface Pace {
  wpm: number
  streak: number
}

const countWords = (s: string) => s.match(/\S+/g)?.length ?? 0

/** The run after an edit, starting a new one if the writer had paused. */
export function extend(run: Run | null, prev: string, next: string, now: number): Run {
  const r = run && now - run.last <= PAUSE ? run : { began: now, last: now, chars: 0, words: 0 }
  const grew = next.length - prev.length
  // Pasted or dictated text arrives in chunks. It isn't typing, so it doesn't count.
  if (grew > 1) return { ...r, last: now }
  return { ...r, last: now, chars: r.chars + grew, words: r.words + countWords(next) - countWords(prev) }
}

/** What to show for a run: the last pace until the next step is reached. */
export function paceOf(run: Run, shown: Pace | null): Pace | null {
  const streak = Math.floor(run.words / STEP) * STEP
  if (streak < START || (shown && streak <= shown.streak)) return shown
  const minutes = (run.last - run.began) / 60000
  // Five characters to a word, the usual measure of typing speed.
  return minutes > 0 ? { wpm: Math.round(run.chars / 5 / minutes), streak } : shown
}

/** Speed and streak while the writer types without stopping. */
export function usePace() {
  const [pace, setPace] = useState<Pace | null>(null)
  const run = useRef<Run | null>(null)
  const timer = useRef<number | undefined>(undefined)

  const stop = () => {
    window.clearTimeout(timer.current)
    run.current = null
    setPace(null)
  }

  const typed = (prev: string, next: string) => {
    const now = extend(run.current, prev, next, Date.now())
    run.current = now
    setPace((shown) => paceOf(now, shown))
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(stop, PAUSE)
  }

  useEffect(() => () => window.clearTimeout(timer.current), [])

  return { pace, typed, stop }
}
