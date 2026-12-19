import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Alternate } from './api'

interface Props {
  open: boolean
  /** Changes whenever a different span opens; the list re-anchors only then. */
  anchorKey: string
  /** The words as written, the first row of the wheel. */
  original: string
  items: Alternate[]
  loading: boolean
  /** More options are still coming in below the ones shown. */
  pending?: boolean
  error?: string
  preview: number | null
  onCommit: (i: number) => void
  onRegen: () => void
}

interface Pos {
  left: number
  /** Top of the text line the word sits on. */
  top: number
  /** Height of one text line, which is also the height of one row. */
  line: number
}

// A wheel: one option per line, set in the text's own type, with the active
// row sitting exactly on the word in the text (where the tried option shows,
// so that row is left blank). Up and down slide the whole list; the word never
// moves. Placed once when a span opens, so reflowing text can't drag it.
export default function Panel(p: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<Pos | null>(null)

  useLayoutEffect(() => {
    if (!p.open) return setPos(null)
    const place = () => {
      const el = ref.current
      const span = document.querySelector('.selspan')
      const mirror = span?.closest('.mirror')
      const surface = el?.offsetParent
      if (!el || !span || !mirror || !surface) return
      const first = span.getClientRects()[0]
      if (!first) return
      const line = parseFloat(getComputedStyle(mirror).lineHeight) || first.height
      const box = surface.getBoundingClientRect()
      // Keep the list on screen when the word sits near the right edge.
      const maxLeft = window.innerWidth - 16 - el.offsetWidth - box.left
      setPos({
        left: Math.max(-box.left + 16, Math.min(first.left - box.left, maxLeft)),
        top: first.top + first.height / 2 - line / 2 - box.top,
        line,
      })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [p.open, p.anchorKey])

  // Bring the list into view when it opens near the edge of the window.
  useEffect(() => {
    if (pos) ref.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [pos])

  if (!p.open) return null

  // Row 0 is the original; option i is row i + 1.
  const active = p.preview == null ? 0 : p.preview + 1

  return (
    // Clicks in the list never take focus from the text, so the selection and
    // the keys keep working.
    <div
      ref={ref}
      className="panel"
      aria-label="Word options"
      style={
        pos
          ? { left: pos.left, top: pos.top, transform: `translateY(${-active * pos.line}px)` }
          : { visibility: 'hidden' }
      }
      onMouseDown={(e) => e.preventDefault()}
    >
      <ol className="alts">
        <li className={`alt original${active === 0 ? ' here' : ''}`}>{p.original}</li>
        {p.items.map((a, i) => (
          <li
            key={`${a.text}-${i}`}
            className={`alt${active === i + 1 ? ' here' : ''}${a.text ? '' : ' cut'}`}
            onMouseDown={(e) => {
              e.preventDefault()
              p.onCommit(i)
            }}
          >
            {a.text || 'cut it'}
          </li>
        ))}
        {p.items.length > 0
          ? p.pending && (
              <li className="alt skeleton" aria-hidden>
                <span className="skeleton-bar" style={{ width: '3em' }} />
              </li>
            )
          : p.loading
            ? Array.from({ length: 4 }, (_, i) => (
                <li key={i} className="alt skeleton" aria-hidden style={{ animationDelay: `${i * 80}ms` }}>
                  <span className="skeleton-bar" style={{ width: `${3 + ((i * 37) % 4)}em` }} />
                </li>
              ))
            : p.error && (
                <li className="error">
                  {p.error}{' '}
                  <button className="retry" onClick={p.onRegen}>
                    Try again
                  </button>
                </li>
              )}
      </ol>
    </div>
  )
}
