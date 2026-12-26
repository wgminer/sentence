import { useCalls, type LoggedCall } from './calls'
import { TASKS } from './devServer'

// "open" is a wait the dev server measures, not a model call.
const JOBS = Object.entries(TASKS).filter(([task]) => task !== 'open')

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`

/** The model, timing and size of one call, as label and value pairs. */
const facts = (c: LoggedCall): [string, string][] => [
  ['Model', c.version && c.version !== c.model ? `${c.label} (${c.version})` : c.label],
  ['Thinking', c.usage.reasoning ? `${c.thinking}, ${c.usage.reasoning} tokens` : c.thinking],
  ['Took', c.streamed ? `${secs(c.total)}, first output at ${secs(c.first)}` : secs(c.total)],
  ['Finished', new Date(c.at).toLocaleTimeString()],
  ['Tokens', `${c.usage.in ?? '?'} in, ${c.usage.out ?? '?'} out`],
  ...(c.cost != null ? [['Cost', `$${c.cost.toFixed(5)}`] as [string, string]] : []),
]

/** What this is and what the model is doing. Stays open while you write, so the calls show up live. */
export default function About({ onClose }: { onClose: () => void }) {
  const { latest, byTask } = useCalls()
  return (
    <aside
      id="about"
      className="about"
      aria-label="About"
      // Leave the caret and any open word where they are. Prompts can still be selected and copied.
      onMouseDown={(e) => {
        if (!(e.target as HTMLElement).closest('pre')) e.preventDefault()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') onClose()
      }}
    >
      <h2>
        Sentence<span className="dot">.</span>
      </h2>
      <p>
        An LLM-assisted editing tool. It helps with your writing while the prose and thinking stay yours. Drafts are
        saved locally in this browser.
      </p>
      <p>Select a word and press ↑ or ↓ to try others.</p>
      <h3>How it works</h3>
      <p>
        {/* The page learns which model it is from the first reply. */}
        As you type, {latest?.label ?? 'an LLM'} is used to generate suggestions, alternatives, and corrections.
      </p>
      <h3>Latest LLM calls</h3>
      <div className="calls">
        {JOBS.map(([task, name]) => {
          const call = byTask[task]
          if (!call)
            return (
              <div key={task} className="idle">
                {name}
              </div>
            )
          return (
            <details key={task}>
              <summary>
                <span>{name}</span>
                <span className="call-time">{secs(call.total)}</span>
              </summary>
              <dl>
                {facts(call).map(([label, value]) => (
                  <div key={label}>
                    <dt>{label}</dt>
                    <dd>{value}</dd>
                  </div>
                ))}
              </dl>
              <h4>Prompt</h4>
              <pre>{call.system}</pre>
              <h4>Input</h4>
              <pre>{call.user}</pre>
              <h4>Reply</h4>
              <pre>{call.reply}</pre>
            </details>
          )
        })}
      </div>
      <p className="credit">
        Made by{' '}
        <a href="https://williamminer.com" target="_blank" rel="noreferrer">
          Will Miner
        </a>
      </p>
    </aside>
  )
}
