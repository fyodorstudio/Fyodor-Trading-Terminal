import { createContext, useContext } from 'react'
import type { Mt5TerminalConnection } from './bridge-contract'
import type { BridgeStatusState } from './use-bridge-status'

export type BridgeConnection = {
  reachable: boolean
  connected: boolean
  processRunning: boolean
  generation: number
  brokerId: string | null
  brokerOffsetSeconds: number
  accountLogin: number | null
  accountCurrency: string | null
  terminalId: string | null
  terminalLabel: string | null
  calendarSourceId?: string | null
  terminals: readonly Mt5TerminalConnection[]
  selectTerminal: (id: string) => void
}
const waiting: BridgeConnection = { reachable: false, connected: false, processRunning: false,
  generation: 0, brokerId: null, brokerOffsetSeconds: 0, accountLogin: null, accountCurrency: null,
  terminalId: null, terminalLabel: null, terminals: [], selectTerminal: () => {} }
export const BridgeConnectionContext = createContext(waiting)
export const BridgeTelemetryContext = createContext<BridgeStatusState | null>(null)
export const useBridgeConnection = () => useContext(BridgeConnectionContext)
export const useBridgeTelemetry = () => useContext(BridgeTelemetryContext)
