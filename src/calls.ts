import { useSyncExternalStore } from 'react'
import type { PublicCall } from '../server/sentence'

/** A call, and when its reply arrived. */
export type LoggedCall = PublicCall & { at: number }

interface Calls {
  latest?: LoggedCall
  /** The most recent call for each job. */
  byTask: Record<string, LoggedCall>
}

// Kept outside React so calls are collected while the About panel is closed.
// They live in this tab only and go when it closes.
let calls: Calls = { byTask: {} }
const listeners = new Set<() => void>()

export function logCall(call?: PublicCall) {
  if (!call) return
  const logged = { ...call, at: Date.now() }
  calls = { latest: logged, byTask: { ...calls.byTask, [call.task]: logged } }
  listeners.forEach((fn) => fn())
}

const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** The model calls this visitor's writing made. */
export const useCalls = () =>
  useSyncExternalStore(
    subscribe,
    () => calls,
    () => calls,
  )
