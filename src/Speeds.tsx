import type { Speed } from '../server/speeds'
import { TASKS, type ModelChoice } from './devServer'

const secs = (ms: number) => `${(ms / 1000).toFixed(1)}s`
const ORDER = Object.keys(TASKS)

/** How fast each model has been, headlined by the job people wait on most: one word's options. */
export default function Speeds({ speeds, models, current }: { speeds: Speed[]; models: ModelChoice[]; current: string }) {
  if (!speeds.length) return <p className="dev-timing">Speeds collect here as you use the app.</p>
  const ids = [...new Set(speeds.map((s) => s.model))]
  const main = (id: string) => speeds.find((s) => s.model === id && s.task === 'alternates')
  ids.sort((a, b) => (main(a)?.typical ?? Infinity) - (main(b)?.typical ?? Infinity))
  return (
    <div className="calls speeds">
      <p className="speed-row">
        <span />
        <span>Typical</span>
        <span>Slow</span>
      </p>
      {ids.map((id) => {
        const rows = speeds
          .filter((s) => s.model === id)
          .sort((a, b) => ORDER.indexOf(a.task) - ORDER.indexOf(b.task))
        const top = main(id)
        const calls = rows.filter((r) => r.task !== 'open')
        const thinking = calls.reduce((n, r) => n + r.thinking * r.count, 0) / (calls.reduce((n, r) => n + r.count, 0) || 1)
        return (
          <details key={id} open={id === current}>
            <summary className="speed-row">
              <span>{models.find((m) => m.model === id)?.label ?? id}</span>
              <span>{top ? secs(top.typical) : ''}</span>
              <span>{top ? secs(top.slow) : ''}</span>
            </summary>
            {rows.map((r) => (
              <p key={r.task} className="speed-row">
                <span>
                  {TASKS[r.task] ?? r.task} ({r.count})
                </span>
                <span>{secs(r.typical)}</span>
                <span>{secs(r.slow)}</span>
              </p>
            ))}
            <p>
              {top?.cost != null && `$${top.cost.toFixed(2)} per 1,000 words opened · `}
              {Math.round(thinking)} thinking tokens a call
              {calls.some((r) => r.failed) && ` · ${calls.reduce((n, r) => n + r.failed, 0)} failed`}
            </p>
          </details>
        )
      })}
      <p>The top line is options for one word. One call in ten is slower than Slow.</p>
    </div>
  )
}
