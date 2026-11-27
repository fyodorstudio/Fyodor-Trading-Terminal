import type { ChartDrawingPoint } from './chart-drawing-record'
import type { ChartDrawingScreenPoint } from './chart-drawing-screen-point'

export const defaultChannelOffset = 22

// Two baseline endpoints and an opposite-edge anchor at the first endpoint's time.
export function parallelChannelCorners(points: ChartDrawingScreenPoint[]) {
  const [first, second, anchor] = points
  if (!first || !second) return []
  const offset = anchor ? anchor.y - first.y : defaultChannelOffset
  return [first, second, { ...first, y: first.y + offset }, { ...second, y: second.y + offset }]
}

export function editParallelChannel(
  points: ChartDrawingPoint[],
  cornerIndex: number,
  time: ChartDrawingPoint['time'],
  deltaPrice: number,
): ChartDrawingPoint[] {
  const [first, second, anchor] = points
  if (!first || !second || !anchor) return points
  // Both edges share the time at each end. Vertical movement adjusts only
  // the selected edge, using the same offset at both ends to keep it parallel.
  const firstTime = cornerIndex % 2 === 0 ? time : first.time
  const secondTime = cornerIndex % 2 === 1 ? time : second.time
  const baselineDelta = cornerIndex < 2 ? deltaPrice : 0
  const oppositeDelta = cornerIndex >= 2 ? deltaPrice : 0
  return [{ time: firstTime, price: first.price + baselineDelta },
    { time: secondTime, price: second.price + baselineDelta },
    { time: firstTime, price: anchor.price + oppositeDelta }]
}
