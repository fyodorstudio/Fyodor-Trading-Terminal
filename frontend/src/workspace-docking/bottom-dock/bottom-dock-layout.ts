import { bottomDockWindowLabels } from './bottom-dock-window'

const storageKey = 'fyodor.bottom-dock.layout.v1'

export const bottomDockButtonLabels = { ...bottomDockWindowLabels, settings: 'Settings' }
type BottomDockButton = keyof typeof bottomDockButtonLabels
export type BottomDockLayout = readonly { id: BottomDockButton; visible: boolean }[]
export const defaultBottomDockLayout: BottomDockLayout =
  (Object.keys(bottomDockButtonLabels) as BottomDockButton[]).map(id => ({ id, visible: true }))

export function readBottomDockLayout(): BottomDockLayout {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? 'null')
    if (!Array.isArray(saved)) return defaultBottomDockLayout

    const remaining = new Set(defaultBottomDockLayout.map(button => button.id))
    const layout: BottomDockLayout[number][] = []
    for (const button of saved) {
      if (typeof button?.visible !== 'boolean' || !remaining.delete(button.id)) continue
      layout.push({ id: button.id, visible: button.visible })
    }
    return [...layout, ...defaultBottomDockLayout.filter(button => remaining.has(button.id))]
  } catch {
    return defaultBottomDockLayout
  }
}

export function saveBottomDockLayout(layout: BottomDockLayout) {
  try { window.localStorage.setItem(storageKey, JSON.stringify(layout)) }
  catch { /* Keep the current layout usable when browser storage is unavailable. */ }
}
