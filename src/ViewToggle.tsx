/** How the text is laid out: a wrapped column, or one line that scrolls sideways. */
export type View = 'wrap' | 'line'

const VIEWS: { id: View; label: string; icon: string }[] = [
  { id: 'wrap', label: 'Wrapped', icon: 'M2.5 4h11M2.5 8h8.75a2 2 0 0 1 0 4H8M2.5 12h2.5M9.75 10.25 8 12l1.75 1.75' },
  { id: 'line', label: 'One line', icon: 'M2 8h12' },
]

const KEY = 'sentence:view'

export function loadView(): View {
  try {
    const saved = VIEWS.find((v) => v.id === localStorage.getItem(KEY))
    // The choice used to be a word wrap switch, saved under its own key.
    return saved?.id ?? (localStorage.getItem('sentence:wrap') === '0' ? 'line' : 'wrap')
  } catch {
    return 'wrap'
  }
}

export function saveView(view: View) {
  try {
    localStorage.setItem(KEY, view)
  } catch {
    /* storage unavailable */
  }
}

export default function ViewToggle({ view, onView }: { view: View; onView: (v: View) => void }) {
  return (
    <div className="segments views" role="group" aria-label="Layout">
      {VIEWS.map((v) => (
        <button
          key={v.id}
          aria-label={v.label}
          aria-pressed={v.id === view}
          title={v.label}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onView(v.id)}
        >
          <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.25" aria-hidden>
            <path d={v.icon} />
          </svg>
        </button>
      ))}
    </div>
  )
}
