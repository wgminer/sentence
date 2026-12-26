import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import type { Alternate } from './api'

/** The preview index of the cut row, which stays put while options stream in above it. */
export const CUT = -1

interface Props {
  open: boolean
  /** Changes whenever a different span opens; the list re-anchors only then. */
  anchorKey: string
  /** The text wraps, so the list has to fit the window instead of scrolling to it. */
  wrap: boolean
  /** The words as written, the first row of the wheel. */
  original: string
  items: Alternate[]
  loading: boolean
  /** Replacements in a full list; bars hold the ones still to come. */
  slots: number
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
      const left = first.left - box.left
      const maxLeft = window.innerWidth - 16 - el.offsetWidth - box.left
      setPos({
        left: p.wrap ? Math.max(16 - box.left, Math.min(left, maxLeft)) : left,
        top: first.top + first.height / 2 - line / 2 - box.top,
        line,
      })
    }
    place()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [p.open, p.anchorKey, p.wrap])

  // Bring the word and its list into view when it opens near or past the edge.
  useEffect(() => {
    if (pos) ref.current?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
  }, [pos])

  if (!p.open) return null

  // Row 0 is the original, option i is row i + 1, and the cut is always last.
  const bars = p.loading ? Math.max(0, p.slots - p.items.length) : 0
  const cutRow = p.items.length + bars + 1
  const active = p.preview == null ? 0 : p.preview === CUT ? cutRow : p.preview + 1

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
            className={`alt${active === i + 1 ? ' here' : ''}`}
            onMouseDown={(e) => {
              e.preventDefault()
              p.onCommit(i)
            }}
          >
            {a.text}
          </li>
        ))}
        {Array.from({ length: bars }, (_, i) => (
          <li key={`bar${i}`} className="alt skeleton" aria-hidden style={{ animationDelay: `${i * 80}ms` }}>
            <span className="skeleton-bar" style={{ width: `${3 + ((i * 37) % 4)}em` }} />
          </li>
        ))}
        <li
          className={`alt cut${active === cutRow ? ' here' : ''}`}
          onMouseDown={(e) => {
            e.preventDefault()
            p.onCommit(CUT)
          }}
        >
          cut it
        </li>
        {p.error && !p.items.length && (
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
