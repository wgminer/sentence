import { useRef } from 'react'
import type { Pace } from './pace'

/** Follows the word count during a long run of typing, and fades out after it. */
export default function PaceNote({ pace }: { pace: Pace | null }) {
  // Keep the last numbers in place while they fade.
  const last = useRef(pace)
  if (pace) last.current = pace
  const { current: p } = last
  return (
    <span className={`pace${pace ? ' on' : ''}`} aria-hidden={!pace}>
      {p && ` · ${p.wpm} wpm · ${p.streak} in a row`}
    </span>
  )
}
