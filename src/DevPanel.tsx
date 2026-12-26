import { useState } from 'react'
import CallLog from './CallLog'
import Speeds from './Speeds'
import { useDevServer } from './devServer'
import type { Knobs, Layer } from './knobs'
import { PREFILLS } from './prefills'
import { SAMPLE_SIZES, type SampleSize } from './samplePads'

interface Props {
  onText: (text: string) => void
  /** Showing what a new visitor sees. */
  firstRun: boolean
  onFirstRun: () => void
  sampleSize: SampleSize
  onSampleSize: (size: SampleSize) => void
  knobs: Knobs
  onKnobs: (patch: Partial<Knobs>) => void
  /** How the last opened word's options arrived. */
  timing: string
}

const OPEN = 'sentence:dev-open'

const PROVIDERS = { google: 'Google', openai: 'OpenAI', anthropic: 'Anthropic' }

const OPTION_COUNTS = [3, 4, 5, 6, 7, 8]

const TOGGLES: { key: 'batch' | 'hover' | 'stream'; label: string; note: string }[] = [
  { key: 'batch', label: 'Load ahead', note: 'Fetch options for many words when you pause' },
  { key: 'hover', label: 'Load on hover', note: 'Start fetching when you point at a word' },
  { key: 'stream', label: 'Stream', note: 'Show each option as it arrives' },
]

const LAYERS: { key: Layer; label: string; note: string }[] = [
  { key: 'dim', label: 'Dimming', note: 'Fade the other words while one is open' },
  { key: 'motion', label: 'Animation', note: 'Flip letters, slide lists, pulse rewrites' },
  { key: 'lists', label: 'Word options', note: 'Press up or down on a selected word to open a list' },
  { key: 'complete', label: 'Next words', note: 'Suggest how the text continues' },
  { key: 'ripple', label: 'Rewrites', note: 'Fit other text to a word you pick' },
  { key: 'check', label: 'Check', note: 'Find mistakes and loose wording in finished text' },
  { key: 'hints', label: 'Hints', note: 'Show the word count and key guide' },
]

const allLayers = (on: boolean) => Object.fromEntries(LAYERS.map((l) => [l.key, on])) as Pick<Knobs, Layer>

/**
 * Every tool for building the app, in one place. App.tsx renders this in
 * development only, so the public site has no trace of it.
 */
export default function DevPanel({ onText, firstRun, onFirstRun, sampleSize, onSampleSize, knobs, onKnobs, timing }: Props) {
  const [open, setOpen] = useState(() => localStorage.getItem(OPEN) !== '0')
  const toggle = (on: boolean) => {
    setOpen(on)
    localStorage.setItem(OPEN, on ? '1' : '0')
  }

  const { calls, models, standard, speeds } = useDevServer()
  const model = models.find((m) => m.model === knobs.model)?.model ?? standard
  const chosen = models.find((m) => m.model === model)

  const anyLayer = LAYERS.some((l) => knobs[l.key])

  if (!open)
    return (
      <button className="dev-open" onMouseDown={(e) => e.preventDefault()} onClick={() => toggle(true)}>
        Dev
      </button>
    )

  return (
    <aside
      className="dev-panel"
      aria-label="Dev tools"
      // Leave the caret and any open word where they are.
      // Prompts can still be selected and copied.
      onMouseDown={(e) => {
        if (!(e.target as HTMLElement).closest('pre, select')) e.preventDefault()
      }}
    >
      <header>
        <h2>Dev tools</h2>
        <button className="dev-close" aria-label="Close dev tools" onClick={() => toggle(false)}>
          ×
        </button>
      </header>

      <section className="dev-row">
        <h3>First visit</h3>
        <button className="dev-all" onClick={onFirstRun}>
          {firstRun ? 'Back to my drafts' : 'Show'}
        </button>
      </section>

      <section>
        <div className="dev-row">
          <h3>Interface</h3>
          <button className="dev-all" onClick={() => onKnobs(allLayers(!anyLayer))}>
            {anyLayer ? 'Turn all off' : 'Turn all on'}
          </button>
        </div>
        {LAYERS.map((l) => (
          <label key={l.key} className="knob">
            <input type="checkbox" checked={knobs[l.key]} onChange={(e) => onKnobs({ [l.key]: e.target.checked })} />
            <span>
              {l.label}
              <small>{l.note}</small>
            </span>
          </label>
        ))}
      </section>

      <section>
        <h3>Sample text</h3>
        <div className="dev-texts">
          {PREFILLS.map((g) => (
            <div key={g.group}>
              <h4>{g.group}</h4>
              {g.items.map((p) => (
                <button key={p.name} onClick={() => onText(p.text)}>
                  {p.name}
                </button>
              ))}
            </div>
          ))}
        </div>
      </section>

      <section>
        <div className="dev-row">
          <h3>Model</h3>
          <select
            aria-label="Model"
            value={model}
            // Picking the server's own model goes back to following it.
            onChange={(e) => onKnobs({ model: e.target.value === standard ? '' : e.target.value })}
          >
            {!chosen && <option value={model}>{model || 'Connecting'}</option>}
            {Object.entries(PROVIDERS).map(([id, name]) => (
              <optgroup key={id} label={name}>
                {models
                  .filter((m) => m.provider === id)
                  .map((m) => (
                    <option key={m.model} value={m.model} disabled={!!m.needs}>
                      {m.label}
                      {m.needs && ' (needs a key)'}
                    </option>
                  ))}
              </optgroup>
            ))}
          </select>
        </div>
        {chosen && (
          <p className="dev-timing">
            Thinking {chosen.effort ?? 'on default'} · ${chosen.price?.[0].toFixed(2)} in, ${chosen.price?.[1].toFixed(2)} out per million tokens
          </p>
        )}
      </section>

      <section>
        <h3>Speed</h3>
        <Speeds speeds={speeds} models={models} current={model} />
      </section>

      <section className="dev-row">
        <h3>Drafts in menu</h3>
        <div className="segments" role="group" aria-label="Drafts in menu">
          {(Object.keys(SAMPLE_SIZES) as SampleSize[]).map((k) => (
            <button key={k} aria-pressed={sampleSize === k} onClick={() => onSampleSize(k)}>
              {k}
            </button>
          ))}
        </div>
      </section>

      <section className="dev-row">
        <h3>Options per word</h3>
        <div className="segments" role="group" aria-label="Options per word">
          {OPTION_COUNTS.map((n) => (
            <button key={n} aria-pressed={knobs.options === n} onClick={() => onKnobs({ options: n })}>
              {n}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3>Option loading</h3>
        {TOGGLES.map((t) => (
          <label key={t.key} className="knob">
            <input type="checkbox" checked={knobs[t.key]} onChange={(e) => onKnobs({ [t.key]: e.target.checked })} />
            <span>
              {t.label}
              <small>{t.note}</small>
            </span>
          </label>
        ))}
      </section>

      <section>
        <h3>Model calls</h3>
        <CallLog calls={calls} />
      </section>

      <section>
        <h3>Last word opened</h3>
        <p className="dev-timing">{timing || 'Open a word to see how long its options take.'}</p>
      </section>
    </aside>
  )
}
