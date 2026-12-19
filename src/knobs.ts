import { useEffect, useState } from 'react'

/** Speed settings, kept per browser so they survive a reload. */
export interface Knobs {
  /** Show Datamuse synonyms the moment a word opens. */
  thesaurus: boolean
  /** One model call for every content word when the sentence looks done or you pause. */
  batch: boolean
  /** Options per word in that batch call. */
  batchCount: number
  /** Start fetching when the pointer rests on a word. */
  hover: boolean
  /** Show model options one by one as they are written. */
  stream: boolean
  /** Show how long the list took, bottom left. */
  timing: boolean
}

// The hosted version skips the timing readout and hover requests, which would eat into
// the shared daily budget. Both can still be turned on from the Speed menu.
const local = import.meta.env.DEV

export const DEFAULT_KNOBS: Knobs = {
  thesaurus: true,
  batch: true,
  batchCount: 6,
  hover: local,
  stream: true,
  timing: local,
}

const KEY = 'sentence:knobs'

function read(): Knobs {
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
    try {
      localStorage.setItem(KEY, JSON.stringify(knobs))
    } catch {
      /* storage unavailable */
    }
  }, [knobs])
  return [knobs, (patch) => setKnobs((k) => ({ ...k, ...patch }))]
}
