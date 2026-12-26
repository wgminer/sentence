import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ago, isBlank, matchesPad, padTitle, sortPads, type Pad, type PadSort } from './pads'
import { SAMPLE_SIZES, samplePads, type SampleSize } from './samplePads'

interface ListProps {
  /** Already in the chosen order. */
  pads: Pad[]
  current: string
  sort: PadSort
  onSort: (sort: PadSort) => void
  onOpen: (id: string) => void
  onDelete: (id: string) => void
}

interface Props extends ListProps {
  onNew: () => void
  /** Development only: show made-up pads instead of the real ones. */
  sampleSize: SampleSize
}

const mac = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform)

const SORTS: { key: PadSort; label: string; title: string }[] = [
  { key: 'updated', label: 'Edited', title: 'Last edited first' },
  { key: 'created', label: 'Created', title: 'Newest first' },
]

/** Every pad in a dropdown in the top bar, with a plus to start another. */
export default function PadsMenu({ onNew, sampleSize, ...list }: Props) {
  const [open, setOpen] = useState(false)
  const [samples, setSamples] = useState<{ pads: Pad[]; current: string }>({ pads: [], current: '' })
  const sampling = sampleSize !== 'Normal'
  useEffect(() => {
    const pads = samplePads(SAMPLE_SIZES[sampleSize])
    setSamples({ pads, current: pads[0]?.id ?? '' })
  }, [sampleSize])
  const ref = useRef<HTMLDivElement>(null)
  // The filter takes focus while the menu is open; this is who had it before.
  const before = useRef<HTMLElement | null>(null)

  const close = () => {
    setOpen(false)
    before.current?.focus()
  }

  useEffect(() => {
    if (!open) return
    const outside = (e: MouseEvent) => {
      const el = e.target as Element
      // The dev panel changes what the menu shows, so using it keeps the menu open.
      if (!ref.current?.contains(el) && !el.closest('.dev-panel')) setOpen(false)
    }
    window.addEventListener('mousedown', outside)
    return () => window.removeEventListener('mousedown', outside)
  }, [open])

  return (
    <div className="pads" ref={ref}>
      <button
        className={`ghost pads-toggle${open ? ' on' : ''}`}
        aria-expanded={open}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          if (open) return close()
          before.current = document.activeElement as HTMLElement | null
          setOpen(true)
        }}
      >
        Drafts
        <svg viewBox="0 0 10 10" width="10" height="10" aria-hidden>
          <path d="M2 3.5 5 6.5 8 3.5" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
        </svg>
      </button>
      <button
        className="ghost ghost-icon"
        aria-label="New draft"
        title={`New draft (${mac ? '⌘↵' : 'Ctrl+Enter'})`}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => {
          setOpen(false)
          onNew()
        }}
      >
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden>
          <path d="M8 3.5v9M3.5 8h9" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
        </svg>
      </button>
      {open && (
        <PadList
          key={sampleSize}
          {...list}
          onOpen={(id) => {
            setOpen(false)
            list.onOpen(id)
          }}
          {...(sampling && {
            pads: sortPads(samples.pads, list.sort),
            current: samples.current,
            onOpen: (id: string) => setSamples((s) => ({ ...s, current: id })),
            onDelete: (id: string) => setSamples((s) => ({ ...s, pads: s.pads.filter((p) => p.id !== id) })),
          })}
          onClose={close}
        />
      )}
    </div>
  )
}

/** The open menu. Mounted fresh each time, so the filter always starts empty. */
function PadList({ pads, current, sort, onSort, onOpen, onDelete, onClose }: ListProps & { onClose: () => void }) {
  const [query, setQuery] = useState('')
  // The highlighted row, moved by the arrow keys and the pointer alike.
  const [active, setActive] = useState(current)
  // Delete takes two clicks: × asks, Delete confirms.
  const [confirming, setConfirming] = useState('')
  const filterRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLUListElement>(null)

  const shown = pads.filter((p) => (!isBlank(p) || p.id === current) && matchesPad(p, query))
  const at = Math.max(0, shown.findIndex((p) => p.id === active))

  // Not on touch screens, where focus would bring up the keyboard.
  useEffect(() => {
    if (window.matchMedia('(hover: hover)').matches) filterRef.current?.focus()
  }, [])

  // Braces matter: scrollIntoView returns a promise in newer browsers, and an
  // effect that hands one back to React crashes the app.
  const reveal = (i: number) => {
    listRef.current?.children[i]?.scrollIntoView({ block: 'nearest' })
  }
  // Bring the open draft into view, here and after a change of order.
  useEffect(() => reveal(at), [sort]) // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const next = Math.max(0, Math.min(shown.length - 1, at + (e.key === 'ArrowDown' ? 1 : -1)))
      if (!shown[next]) return
      setActive(shown[next].id)
      reveal(next)
    } else if (e.key === 'Enter' && e.target === filterRef.current) {
      e.preventDefault()
      if (shown[at]) onOpen(shown[at].id)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      if (confirming) setConfirming('')
      else if (query) setQuery('')
      else onClose()
    }
  }

  return (
    <div className="pads-menu" onKeyDown={onKeyDown}>
      <div className="pads-controls">
        <input
          ref={filterRef}
          className="pads-filter"
          value={query}
          placeholder="Search"
          aria-label="Search drafts"
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => {
            setQuery(e.target.value)
            setActive('') // back to the first match
            setConfirming('')
            listRef.current?.scrollTo(0, 0)
          }}
        />
        <div className="segments" role="group" aria-label="Sort drafts">
          {SORTS.map((s) => (
            <button
              key={s.key}
              aria-pressed={sort === s.key}
              title={s.title}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onSort(s.key)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>
      {shown.length === 0 && <p className="pads-none">No matches</p>}
      <ul ref={listRef}>
        {shown.map((p, i) => (
          <li
            key={p.id}
            className={`pad${p.id === current ? ' current' : ''}${i === at ? ' active' : ''}`}
            onMouseMove={() => setActive(p.id)}
          >
            <button
              className="pad-open"
              aria-current={p.id === current || undefined}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => onOpen(p.id)}
            >
              <span className="pad-title">{padTitle(p)}</span>
              <span className="pad-age">{ago(p[sort])}</span>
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
    </div>
  )
}
