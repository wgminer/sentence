import { useEffect, useState } from 'react'
import type { ModelSpec } from '../server/providers'
import type { CallTrace } from '../server/sentence'
import type { Speed } from '../server/speeds'

const KEEP = 20

/** A model to choose. `needs` names the missing key, when there is one. */
export type ModelChoice = ModelSpec & { needs?: string }

interface Setup {
  models: ModelChoice[]
  /** The model the server uses unless told otherwise. */
  standard: string
  speeds: Speed[]
}

/** What each job is for, in the app's own terms. */
export const TASKS: Record<string, string> = {
  open: 'Wait to first option',
  alternates: 'Suggest swaps for one word',
  batch: 'Suggest swaps for many words',
  rewrite: 'Fit sentence to the new word',
  spread: 'Find other sentences to fix',
  readback: 'Check spelling and style',
  complete: 'Suggest the next words',
}

/** What the dev server knows: the models, their speeds, and the latest calls (newest first). */
export function useDevServer() {
  const [calls, setCalls] = useState<CallTrace[]>([])
  const [setup, setSetup] = useState<Setup>({ models: [], standard: '', speeds: [] })
  useEffect(() => {
    const onCall = (c: CallTrace) => setCalls((s) => [c, ...s].slice(0, KEEP))
    const onSpeeds = (speeds: Speed[]) => setSetup((s) => ({ ...s, speeds }))
    import.meta.hot?.on('sentence:call', onCall)
    import.meta.hot?.on('sentence:speeds', onSpeeds)
    import.meta.hot?.on('sentence:setup', setSetup)
    import.meta.hot?.send('sentence:hello')
    return () => {
      import.meta.hot?.off('sentence:call', onCall)
      import.meta.hot?.off('sentence:speeds', onSpeeds)
      import.meta.hot?.off('sentence:setup', setSetup)
    }
  }, [])
  return { calls, ...setup }
}
