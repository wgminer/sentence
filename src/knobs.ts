import { useEffect, useState } from 'react'

/** How word options load and which parts of the interface are on. Adjustable in development only, and kept per browser. */
export interface Knobs {
  /** Which model answers. Empty means the one the server is set to. */
  model: string
  /** One model call for every content word when the sentence looks done or you pause. */
  batch: boolean
  /** Replacements offered for each word, however they're fetched. */
  options: number
  /** Start fetching when the pointer rests on a word. */
  hover: boolean
  /** Show model options one by one as they are written. */
  stream: boolean
  /** Fade the rest of the text while a word is open. */
  dim: boolean
  /** Letters flip, lists slide, sentences pulse. */
  motion: boolean
  /** Up or down on a selected word opens a list of options. */
  lists: boolean
  /** Suggest the next few words at the end of the text. */
  complete: boolean
  /** Rewrite the sentence around a picked word, then offer changes to others. */
  ripple: boolean
  /** Find mistakes and loose wording in finished text. */
  check: boolean
  /** The word count, the first-run tip and the key guide. */
  hints: boolean
}

/** The parts of the interface that can be switched off, down to a bare text box. */
export type Layer = 'dim' | 'motion' | 'lists' | 'complete' | 'ripple' | 'check' | 'hints'

// The hosted version skips hover requests, which would eat into
// the shared daily budget. It has no menu to change these, so it always uses the defaults.
const local = import.meta.env.DEV

export const DEFAULT_KNOBS: Knobs = {
  model: '',
  batch: true,
  options: 6,
  hover: local,
  stream: true,
  dim: true,
  motion: true,
  lists: true,
  complete: true,
  ripple: true,
  check: true,
  hints: true,
}

const KEY = 'sentence:knobs'

function read(): Knobs {
  if (!local) return DEFAULT_KNOBS // ignore choices saved back when the menu was public
  try {
    const raw = localStorage.getItem(KEY)
    return raw ? { ...DEFAULT_KNOBS, ...(JSON.parse(raw) as Partial<Knobs>) } : DEFAULT_KNOBS
  } catch {
    return DEFAULT_KNOBS
  }
}

export function useKnobs(): [Knobs, (patch: Partial<Knobs>) => void] {
  const [knobs, setKnobs] = useState(read)
  useEffect(() => {
    if (!local) return
    try {
      localStorage.setItem(KEY, JSON.stringify(knobs))
    } catch {
      /* storage unavailable */
    }
  }, [knobs])
  return [knobs, (patch) => setKnobs((k) => ({ ...k, ...patch }))]
}
