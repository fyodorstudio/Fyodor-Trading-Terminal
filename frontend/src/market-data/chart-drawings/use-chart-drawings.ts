import { useCallback, useMemo, useState } from 'react'
import type { ChartTimeframe } from '../contracts/ChartTimeframe'
import type { ChartDrawingPoint, ChartDrawingRecord } from './chart-drawing-record'
import { readChartDrawings, saveChartDrawings } from './chart-drawing-storage'
import { isSupplyDemandTool, type DrawingToolId } from './drawing-tool'

const noDrawings: ChartDrawingRecord[] = []
export const drawingInstrumentKey = (symbol: string, source?: string) => JSON.stringify([source, symbol])

export function useChartDrawings(symbol: string, timeframe: ChartTimeframe, source?: string) {
  const [allDrawings, setAllDrawings] = useState<ChartDrawingRecord[]>(readChartDrawings)
  const drawingsBySymbol = useMemo(() => {
    const groups = new Map<string, ChartDrawingRecord[]>()
    for (const drawing of allDrawings) {
      const key = drawingInstrumentKey(drawing.symbol, drawing.source)
      const group = groups.get(key)
      if (group) group.push(drawing)
      else groups.set(key, [drawing])
    }
    return groups
  }, [allDrawings])
  const drawings = drawingsBySymbol.get(drawingInstrumentKey(symbol, source)) ?? noDrawings

  const assignLegacyDrawings = useCallback((target: string, instrument?: string) => {
    setAllDrawings(current => {
      if (!current.some(drawing => !drawing.source && (!instrument || drawing.symbol === instrument))) return current
      const next = current.map(drawing => !drawing.source && (!instrument || drawing.symbol === instrument)
        ? { ...drawing, source: target } : drawing)
      saveChartDrawings(next)
      return next
    })
  }, [])

  const addDrawing = useCallback(
    (tool: DrawingToolId, points: ChartDrawingPoint[]) => {
      const nextDrawing: ChartDrawingRecord = {
        id: globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random()}`,
        symbol,
        source,
        timeframe,
        tool,
        points,
        createdAt: Date.now(),
      }
      setAllDrawings((current) => {
        const retained = isSupplyDemandTool(tool)
          ? current.filter(drawing => drawing.symbol !== symbol || drawing.source !== source || drawing.tool !== tool)
          : current
        const next = [...retained, nextDrawing]
        saveChartDrawings(next)
        return next
      })
      return nextDrawing.id
    },
    [symbol, timeframe, source],
  )

  const updateDrawingPoint = useCallback((drawingId: string, pointIndex: number, point: ChartDrawingPoint, persist: boolean) => {
    setAllDrawings((current) => {
      const next = current.map((drawing) => {
        if (drawing.id !== drawingId || !drawing.points[pointIndex]) return drawing
        const points = [...drawing.points]
        points[pointIndex] = point

        if ((drawing.tool === 'long-position' || drawing.tool === 'short-position') && points.length >= 3) {
          if (pointIndex === 1) points[2] = { ...points[2], time: point.time }
          if (pointIndex === 2) points[1] = { ...points[1], time: point.time }
        }

        return { ...drawing, points }
      })
      if (persist) saveChartDrawings(next)
      return next
    })
  }, [])

  const updatePositionWidth = useCallback((drawingId: string, time: ChartDrawingPoint['time'], persist: boolean) => {
    setAllDrawings((current) => {
      const next = current.map((drawing) => {
        if (
          drawing.id !== drawingId ||
          (drawing.tool !== 'long-position' && drawing.tool !== 'short-position') ||
          drawing.points.length < 3
        ) return drawing
        const points = [...drawing.points]
        points[1] = { ...points[1], time }
        points[2] = { ...points[2], time }
        return { ...drawing, points }
      })
      if (persist) saveChartDrawings(next)
      return next
    })
  }, [])

  const updateDrawingPoints = useCallback((drawingId: string, points: ChartDrawingPoint[], persist: boolean) => {
    setAllDrawings((current) => {
      const next = current.map((drawing) => {
        if (drawing.id !== drawingId) return drawing
        return { ...drawing, points }
      })
      if (persist) saveChartDrawings(next)
      return next
    })
  }, [])

  const updateDrawingText = useCallback((drawingId: string, text: string) => {
    setAllDrawings((current) => {
      const next = current.map((drawing) => {
        if (drawing.id !== drawingId) return drawing
        return { ...drawing, text }
      })
      saveChartDrawings(next)
      return next
    })
  }, [])

  const deleteDrawing = useCallback((drawingId: string) => {
    setAllDrawings((current) => {
      const next = current.filter((drawing) => drawing.id !== drawingId)
      saveChartDrawings(next)
      return next
    })
  }, [])

  const clearPairDrawings = useCallback(() => {
    setAllDrawings((current) => {
      const next = current.filter((drawing) => drawing.symbol !== symbol || drawing.source !== source)
      saveChartDrawings(next)
      return next
    })
  }, [symbol, source])

  return {
    drawings,
    drawingsBySymbol,
    pairDrawingCount: drawings.length,
    assignLegacyDrawings,
    addDrawing,
    updateDrawingPoint,
    updateDrawingPoints,
    updateDrawingText,
    updatePositionWidth,
    deleteDrawing,
    clearPairDrawings,
  }
}
