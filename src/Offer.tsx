import { useEffect, useMemo, useRef } from 'react'
import { carryOver, tokenize } from './tokens'

interface Props {
  from: string
  to: string
  why: string
  /** Offers left, this one included. */
  left: number
  onAccept: () => void
  onSkip: () => void
}

/** Another sentence, rewritten to fit a change the writer just made. New words stand out. */
export default function Offer(p: Props) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [])

  const toks = useMemo(() => {
    const old = tokenize(p.from)
    const ids = new Set(old.map((t) => t.id))
    return carryOver(old, tokenize(p.to)).map((t) => ({ ...t, fresh: t.k === 'w' && !ids.has(t.id) }))
  }, [p.from, p.to])

  return (
    <div className="offer-spot">
      {/* Clicks never take the caret out of the text. */}
      <div ref={ref} className="offer" role="group" aria-label="Suggested change" onMouseDown={(e) => e.preventDefault()}>
        <p className="offer-text">
          {toks.map((t) => (
            <span key={t.id} className={t.fresh ? 'fresh' : undefined}>
              {t.t}
            </span>
          ))}
        </p>
        <div className="offer-foot">
          <span className="offer-why">{p.why}</span>
          {p.left > 1 && <span>{p.left - 1} more</span>}
          <button onClick={p.onSkip}>
            Skip <kbd>esc</kbd>
          </button>
          <button className="offer-use" onClick={p.onAccept}>
            Use it <kbd>tab</kbd>
          </button>
        </div>
      </div>
    </div>
  )
}
