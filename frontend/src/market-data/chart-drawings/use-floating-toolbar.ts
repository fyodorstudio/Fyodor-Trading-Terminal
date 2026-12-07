import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react'
import { readFloatingToolbarPosition, saveFloatingToolbarPosition, type FloatingToolbarPosition } from './floating-toolbar-position'

function boundPosition(position: FloatingToolbarPosition, container: DOMRect, toolbar: DOMRect) {
  return {
    x: Math.min(Math.max(0, position.x), Math.max(0, container.width - toolbar.width)),
    y: Math.min(Math.max(0, position.y), Math.max(0, container.height - toolbar.height)),
  }
}

export function useFloatingToolbar(storageKey: string, fallback: FloatingToolbarPosition) {
  const toolbarRef = useRef<HTMLDivElement>(null)
  const [position, setPosition] = useState(() => readFloatingToolbarPosition(storageKey, fallback))
  const stopDrag = useRef<(() => void) | null>(null)

  useEffect(() => {
    const toolbar = toolbarRef.current
    const container = toolbar?.parentElement
    if (!toolbar || !container) return
    const resizeObserver = new ResizeObserver(() => {
      const outer = container.getBoundingClientRect(), inner = toolbar.getBoundingClientRect()
      setPosition(current => {
        const next = boundPosition(current, outer, inner)
        if (next.x === current.x && next.y === current.y) return current
        saveFloatingToolbarPosition(storageKey, next)
        return next
      })
    })
    resizeObserver.observe(container)
    resizeObserver.observe(toolbar)
    return () => { resizeObserver.disconnect(); stopDrag.current?.() }
  }, [storageKey])

  function startDragging(event: ReactPointerEvent<HTMLButtonElement>) {
    const toolbar = toolbarRef.current
    const container = toolbar?.parentElement
    if (!toolbar || !container || event.button !== 0) return
    event.preventDefault()
    stopDrag.current?.()
    const { pointerId, clientX, clientY } = event
    const outer = container.getBoundingClientRect(), inner = toolbar.getBoundingClientRect()
    let next = position
    event.currentTarget.setPointerCapture(pointerId)

    const move = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return
      next = boundPosition({ x: position.x + pointer.clientX - clientX, y: position.y + pointer.clientY - clientY }, outer, inner)
      setPosition(next)
    }
    const stop = () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      saveFloatingToolbarPosition(storageKey, next)
      stopDrag.current = null
    }
    const finish = (pointer: PointerEvent) => { if (pointer.pointerId === pointerId) stop() }
    stopDrag.current = stop
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
  }

  return { toolbarRef, position, startDragging }
}
