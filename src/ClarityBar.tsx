import type { MarkKind, Report } from './clarity'

export interface Tight {
  forText: string
  loading: boolean
  text?: string
  note?: string
  error?: string
  /** Grade and word count of the suggestion, for the before and after. */
  after?: { words: number; grade: number }
}

interface Props {
  report: Report
  tight: Tight | null
  onPick: (kind: MarkKind) => void
  onTighten: () => void
  onUse: () => void
  onDismiss: () => void
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

const KINDS: { kind: MarkKind; label: (n: number) => string; title: string }[] = [
  { kind: 'adverb', label: (n) => plural(n, 'adverb'), title: 'Adverbs and qualifiers. A stronger verb, or a cut, is often better.' },
  { kind: 'passive', label: (n) => plural(n, 'passive'), title: 'Passive voice. Say who does what.' },
  { kind: 'complex', label: (n) => plural(n, 'simpler word'), title: 'Wordy phrases with a plainer form. Open one to see it.' },
]

// The readout under the text: grade, length, what's marked, and Tighten.
export default function ClarityBar({ report, tight, onPick, onTighten, onUse, onDismiss }: Props) {
  const { grade, words, counts, sentences } = report
  const hard = counts.hard + counts.vhard
  const readable =
    sentences.length > 1
      ? hard > 0
        ? `${hard} of ${sentences.length} sentences hard to read`
        : ''
      : counts.vhard
        ? 'Very hard to read'
        : counts.hard
          ? 'Hard to read'
          : ''

  return (
    <div className="clarity-bar">
      <div className="readout">
        <span className={`grade${grade >= 10 ? ' high' : ''}`} title="Reading grade level. Aim for 9 or lower.">
          Grade {grade}
        </span>
        <span>{plural(words, 'word')}</span>
        {readable && (
          <span className="tag">
            <i className={`swatch ${counts.vhard ? 'vhard' : 'hard'}`} />
            {readable}
          </span>
        )}
        {KINDS.filter((k) => counts[k.kind] > 0).map((k) => (
          <button
            key={k.kind}
            className="tag"
            title={k.title}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => onPick(k.kind)}
          >
            <i className={`swatch ${k.kind}`} />
            {k.label(counts[k.kind])}
          </button>
        ))}
        {words >= 4 && (
          <button
            className="tighten"
            disabled={tight?.loading}
            onMouseDown={(e) => e.preventDefault()}
            onClick={onTighten}
            title="Ask for a clearer, shorter version"
          >
            {tight?.loading ? (
              <span className="with-pulse">
                <span className="pulse on" />
                Tightening
              </span>
            ) : (
              'Tighten'
            )}
          </button>
        )}
      </div>

      {tight?.error && <p className="error">{tight.error}</p>}

      {tight?.text && tight.after && (
        <div className="tight">
          <p className="tight-text">{tight.text}</p>
          <p className="tight-meta">
            {tight.note && <span>{tight.note}</span>}
            <span>
              {words} → {tight.after.words} words
            </span>
            {tight.after.grade !== grade && (
              <span>
                grade {grade} → {tight.after.grade}
              </span>
            )}
            <button className="use" onMouseDown={(e) => e.preventDefault()} onClick={onUse}>
              Use it
            </button>
            <button className="dismiss" onMouseDown={(e) => e.preventDefault()} onClick={onDismiss}>
              Not now
            </button>
          </p>
        </div>
      )}
    </div>
  )
}
