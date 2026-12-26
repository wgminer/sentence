import type { CallTrace } from '../server/sentence'
import { TASKS } from './devServer'

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`

export default function CallLog({ calls }: { calls: CallTrace[] }) {
  if (!calls.length) return <p className="dev-timing">Finish a sentence, or select a word and press ↑ or ↓, to see the calls it makes.</p>
  return (
    <div className="calls">
      {calls.map((c) => (
        <details key={c.id}>
          <summary>
            <span>{TASKS[c.task] ?? c.task}</span>
            <span className="call-time">{c.error ? 'failed' : secs(c.total)}</span>
          </summary>
          <p>
            {c.version || c.model} · {c.streamed && `first output ${secs(c.first)} · `}
            {c.usage.in ?? '?'} tokens in · {c.usage.out ?? '?'} out
            {!!c.usage.reasoning && ` · ${c.usage.reasoning} thinking`}
          </p>
          {c.error && <p>{c.error}</p>}
          <h4>Instructions</h4>
          <pre>{c.system}</pre>
          <h4>Sent</h4>
          <pre>{c.user}</pre>
          <h4>Reply</h4>
          <pre>{c.reply || 'Nothing'}</pre>
        </details>
      ))}
    </div>
  )
}
