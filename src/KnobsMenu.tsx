import { useEffect, useRef, useState } from 'react'
import type { Knobs } from './knobs'

interface Props {
  knobs: Knobs
  onChange: (patch: Partial<Knobs>) => void
}

const TOGGLES: { key: keyof Knobs; label: string; note: string }[] = [
  { key: 'thesaurus', label: 'Thesaurus first', note: 'Datamuse synonyms while the model works' },
  { key: 'batch', label: 'Sentence prefetch', note: 'one call for every word on a pause' },
  { key: 'hover', label: 'Hover prefetch', note: 'start fetching when you point at a word' },
  { key: 'stream', label: 'Stream options', note: 'show each option as it arrives' },
  { key: 'timing', label: 'Timing', note: 'how long the list took, bottom left' },
]

export default function KnobsMenu({ knobs, onChange }: Props) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close)
    return () => window.removeEventListener('mousedown', close)
  }, [open])

  return (
    <div className="knobs" ref={ref}>
      <button
        className={`ghost${open ? ' on' : ''}`}
        aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setOpen((v) => !v)}
      >
        Speed
      </button>
      {open && (
        <div className="knobs-menu" role="group" aria-label="Speed settings">
          {TOGGLES.map((t) => (
            <label key={t.key} className="knob">
              <input
                type="checkbox"
                checked={!!knobs[t.key]}
                onChange={(e) => onChange({ [t.key]: e.target.checked })}
              />
              <span>
                {t.label}
                <small>{t.note}</small>
              </span>
            </label>
          ))}
          <label className="knob range">
            <span>
              Options per word in prefetch: {knobs.batchCount}
              <input
                type="range"
                min={3}
                max={8}
                value={knobs.batchCount}
                disabled={!knobs.batch}
                onChange={(e) => onChange({ batchCount: Number(e.target.value) })}
              />
            </span>
          </label>
        </div>
      )}
    </div>
  )
}
