export type FloatingToolbarPosition = { x: number; y: number }

export function readFloatingToolbarPosition(storageKey: string, fallbackPosition: FloatingToolbarPosition): FloatingToolbarPosition {
  try {
    const parsed = JSON.parse(window.localStorage.getItem(storageKey) ?? '{}') as Partial<FloatingToolbarPosition>
    return typeof parsed?.x === 'number' && typeof parsed?.y === 'number' && Number.isFinite(parsed.x) && Number.isFinite(parsed.y)
      ? { x: Math.max(0, parsed.x), y: Math.max(0, parsed.y) }
      : fallbackPosition
  } catch {
    return fallbackPosition
  }
}

export function saveFloatingToolbarPosition(storageKey: string, position: FloatingToolbarPosition) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(position))
  } catch {
    // The toolbar remains movable for this session when storage is unavailable.
  }
}
