const KEYS = {
  up: { label: 'Up arrow', key: 'ArrowUp', d: 'M8 13V3M4 7l4-4 4 4' },
  down: { label: 'Down arrow', key: 'ArrowDown', d: 'M8 3v10M4 9l4 4 4-4' },
  right: { label: 'Right arrow', key: 'ArrowRight', d: 'M3 8h10M9 4l4 4-4 4' },
  enter: { label: 'Return', key: 'Enter', d: 'M13 3v6H3M6.5 5.5L3 9l3.5 3.5' },
  esc: { label: 'Escape', key: 'Escape', d: '' },
}

interface Props {
  open: boolean
  /** Do what pressing this key would. */
  onKey: (key: string) => void
}

function Key({ name, onKey }: { name: keyof typeof KEYS; onKey: Props['onKey'] }) {
  const { label, key, d } = KEYS[name]
  return (
    <button
      className="key"
      aria-label={label}
      tabIndex={-1}
      // Clicks never take the selection or focus out of the text.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => onKey(key)}
    >
      {d ? (
        <svg
          viewBox="0 0 16 16"
          width="12"
          height="12"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden
        >
          <path d={d} />
        </svg>
      ) : (
        name
      )}
    </button>
  )
}

/** The keys that work on selected text, or once a word is open. */
export default function KeyHint({ open, onKey }: Props) {
  if (!open)
    return (
      <div className="key-hint">
        <span>
          <Key name="up" onKey={onKey} />
          <Key name="down" onKey={onKey} />
          Show options
        </span>
      </div>
    )
  return (
    <div className="key-hint">
      <span>
        <Key name="up" onKey={onKey} />
        <Key name="down" onKey={onKey} />
        Scroll options
      </span>
      <span>
        <Key name="enter" onKey={onKey} />
        Keep change
      </span>
      <span>
        <Key name="right" onKey={onKey} />
        Next word
      </span>
      <span>
        <Key name="esc" onKey={onKey} />
        Exit
      </span>
    </div>
  )
}
