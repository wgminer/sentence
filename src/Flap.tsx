import { useLayoutEffect, useRef, useState } from 'react'

// A split-flap board for one word. Each letter position flips through a few
// random letters and settles on the new one, left to right. Positions that
// already show the right letter stay still, so "small" to "smaller" only flips
// the tail. Width is held at the final letters the whole time, so the line
// never jumps while it runs.

const LOWER = 'abcdefghijklmnopqrstuvwxyz'
const TICK = 38

const reduced = () =>
  typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches

const randomLike = (c: string) => {
  const r = LOWER[Math.floor(Math.random() * LOWER.length)]
  return c === c.toUpperCase() && c !== c.toLowerCase() ? r.toUpperCase() : r
}

const isLetter = (c: string) => /[\p{L}\p{N}]/u.test(c)

export default function Flap({ text, from }: { text: string; from?: string }) {
  const [shown, setShown] = useState<string[] | null>(null)
  const last = useRef(from ?? text)

  useLayoutEffect(() => {
    const start = last.current
    last.current = text
    if (start === text || reduced()) {
      setShown(null)
      return
    }
    const chars = [...text]
    const old = [...start]
    // Ticks until each position settles. Unchanged positions settle at once.
    let k = 0
    const settle = chars.map((c, i) => (old[i] === c || !isLetter(c) ? 0 : 3 + k++))
    const end = Math.max(0, ...settle)
    if (!end) {
      setShown(null)
      return
    }
    let tick = 0
    const step = () => {
      tick++
      setShown(chars.map((c, i) => (tick >= settle[i] ? c : randomLike(c))))
      if (tick >= end) {
        clearInterval(id)
        setShown(null)
      }
    }
    setShown(chars.map((c, i) => (settle[i] ? old[i] && isLetter(old[i]) ? old[i] : randomLike(c) : c)))
    const id = setInterval(step, TICK)
    return () => clearInterval(id)
  }, [text])

  if (!shown) return <span>{text}</span>
  const target = [...text]
  return (
    <span className="flap">
      {shown.map((c, i) => (
        <span key={i} className="fc">
          <span className="fc-w">{target[i]}</span>
          <span key={c} className={`fc-f${c === target[i] ? '' : ' moving'}`} aria-hidden>
            {c}
          </span>
        </span>
      ))}
    </span>
  )
}
