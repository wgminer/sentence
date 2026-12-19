import { useEffect, useRef, useState } from 'react'
import { ago, isBlank, padTitle, type Pad } from './pads'

interface Props {
  pads: Pad[]
  current: string
  onOpen: (id: string) => void
  onDelete: (id: string) => void
}

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

/** Past pads, folded behind a small count in the top bar. */
export default function PadsMenu({ pads, current, onOpen, onDelete }: Props) {
  const [open, setOpen] = useState(false)
  // Delete takes two clicks: × asks, Delete confirms.
  const [confirming, setConfirming] = useState('')
  const ref = useRef<HTMLDivElement>(null)
  const saved = pads.filter((p) => !isBlank(p) || p.id === current)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) {
        setOpen(false)
        setConfirming('')
      }
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  if (saved.length < 2) return null

  return (
    <div className="pads" ref={ref}>
      <button
        className={`ghost${open ? ' on' : ''}`}
        aria-expanded={open}
        title="Your pads"
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((v) => !v)}
      >
        Pads {saved.length}
      </button>
      {open && (
        <div className="pads-menu" role="menu">
          <ul>
            {saved.map((p) => (
              <li key={p.id} className={`pad${p.id === current ? ' current' : ''}`}>
                <button
                  className="pad-open"
                  role="menuitem"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    onOpen(p.id)
                    setOpen(false)
                  }}
                >
                  <span className="pad-title">{padTitle(p)}</span>
                  <span className="pad-age">{ago(p.updated)}</span>
                </button>
                <button
                  className={`pad-delete${confirming === p.id ? ' confirm' : ''}`}
                  aria-label={confirming === p.id ? 'Confirm delete' : `Delete "${padTitle(p, 24)}"`}
                  title={confirming === p.id ? undefined : 'Delete'}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => {
                    if (confirming !== p.id) return setConfirming(p.id)
                    setConfirming('')
                    onDelete(p.id)
                  }}
                >
                  {confirming === p.id ? 'Delete' : '×'}
                </button>
              </li>
            ))}
          </ul>
          <p className="pads-keys">
            {mac ? '⌘↵' : 'Ctrl+Enter'} new pad · {mac ? '⌥↑ ⌥↓' : 'Alt+↑ Alt+↓'} flip through
          </p>
        </div>
      )}
    </div>
  )
}
