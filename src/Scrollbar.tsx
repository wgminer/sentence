import { useEffect, useRef } from 'react'
import type { PointerEvent, RefObject } from 'react'

const LINGER = 900
const MIN_THUMB = 20

/** Where you are along a line that runs off the screen. Shows only when the
    writer scrolls or points at it, never when typing moves the line. */
export default function Scrollbar({ stage }: { stage: RefObject<HTMLElement | null> }) {
  const railRef = useRef<HTMLDivElement>(null)
  const thumbRef = useRef<HTMLDivElement>(null)
  const timer = useRef(0)
  /** While dragging, how far into the thumb the pointer took hold. */
  const grip = useRef<number | null>(null)

  const hide = () => {
    clearTimeout(timer.current)
    railRef.current?.classList.remove('on')
  }

  const show = () => {
    railRef.current?.classList.add('on')
    clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      if (grip.current == null && !railRef.current?.matches(':hover')) hide()
    }, LINGER)
  }

  useEffect(() => {
    const el = stage.current
    const rail = railRef.current
    const thumb = thumbRef.current
    if (!el || !rail || !thumb) return

    const place = () => {
      const hidden = el.scrollWidth - el.clientWidth
      rail.hidden = hidden <= 1
      if (rail.hidden) return
      const width = Math.max(MIN_THUMB, (rail.clientWidth * el.clientWidth) / el.scrollWidth)
      thumb.style.width = `${width}px`
      thumb.style.transform = `translateX(${(el.scrollLeft / hidden) * (rail.clientWidth - width)}px)`
    }
    // Listens for the gesture, because typing also fires scroll events.
    const onWheel = (e: WheelEvent) => {
      if (e.deltaX) show()
    }

    place()
    const sizes = new ResizeObserver(place)
    sizes.observe(el)
    if (el.firstElementChild) sizes.observe(el.firstElementChild)
    el.addEventListener('scroll', place, { passive: true })
    el.addEventListener('wheel', onWheel, { passive: true })
    el.addEventListener('touchmove', show, { passive: true })
    el.addEventListener('input', hide)
    return () => {
      clearTimeout(timer.current)
      sizes.disconnect()
      el.removeEventListener('scroll', place)
      el.removeEventListener('wheel', onWheel)
      el.removeEventListener('touchmove', show)
      el.removeEventListener('input', hide)
    }
  }, [stage])

  const drag = (e: PointerEvent) => {
    const el = stage.current
    const rail = railRef.current
    const thumb = thumbRef.current
    if (!el || !rail || !thumb || grip.current == null) return
    const x = e.clientX - rail.getBoundingClientRect().left - grip.current
    el.scrollLeft = (x / (rail.clientWidth - thumb.offsetWidth)) * (el.scrollWidth - el.clientWidth)
  }

  const letGo = () => {
    grip.current = null
    railRef.current?.classList.remove('held')
    show()
  }

  return (
    <div
      ref={railRef}
      className="scrollbar"
      aria-hidden
      hidden
      onMouseDown={(e) => e.preventDefault()} // keeps the caret in the text
      onPointerDown={(e) => {
        const thumb = thumbRef.current
        if (!thumb || e.button !== 0) return
        const box = thumb.getBoundingClientRect()
        const onThumb = e.clientX >= box.left && e.clientX <= box.right
        grip.current = onThumb ? e.clientX - box.left : box.width / 2
        e.currentTarget.setPointerCapture(e.pointerId)
        e.currentTarget.classList.add('held')
        show()
        drag(e)
      }}
      onPointerMove={(e) => {
        show()
        drag(e)
      }}
      onLostPointerCapture={letGo}
      onPointerLeave={show}
      onWheel={(e) => {
        if (!stage.current || !e.deltaX) return
        stage.current.scrollLeft += e.deltaX
        show()
      }}
    >
      <div ref={thumbRef} className="scrollbar-thumb" />
    </div>
  )
}
