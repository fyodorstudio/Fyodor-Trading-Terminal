import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { createUtcClockCorrection, UtcClockCorrectionContext } from '../../appearance/time-display/utc-clock-correction'
import { bridgeTerminal, selectBridgeTerminal } from './bridge-client'
import type { Mt5Terminal } from './bridge-contract'
import { BridgeConnectionContext, BridgeTelemetryContext } from './bridge-status-context'
import { useBridgeStatus } from './use-bridge-status'

const noTerminals: Mt5Terminal[] = []

export function BridgeStatusProvider({ children }: { children: ReactNode }) {
  const bridge = useBridgeStatus()
  const [selection, setSelection] = useState(bridgeTerminal)
  const selectTerminal = useCallback((id: string) => {
    selectBridgeTerminal(id)
    setSelection(id)
  }, [])
  const [correction] = useState(createUtcClockCorrection)
  useEffect(() => correction.update(bridge.clockOffsetMs), [correction, bridge.clockOffsetMs])
  const terminals = bridge.health?.mt5_terminals ?? noTerminals
  const terminalId = selection ?? bridge.health?.mt5_terminal_id ?? null
  const terminal = terminals.find(item => item.id === terminalId)
  const mt5 = terminal ?? (!bridge.health?.mt5_terminals ? bridge.health?.mt5 : null)
  const reachable = bridge.reachable, connected = reachable && mt5?.connected === true
  const processRunning = mt5?.process_running === true
  const generation = mt5?.generation ?? 0, brokerId = mt5?.account_server ?? null
  const terminalLabel = terminal?.label ?? brokerId, accountLogin = mt5?.account_login ?? null
  const accountCurrency = mt5?.account_currency ?? null
  const brokerOffsetSeconds = mt5?.clock_offset_seconds ??
    (bridge.health?.mt5_terminals ? 0 : bridge.health?.calendar.server_utc_offset_seconds ?? 0)
  const connection = useMemo(() => ({ reachable, connected, processRunning, generation, brokerId, brokerOffsetSeconds,
    terminalId, terminalLabel, terminals, selectTerminal, accountLogin, accountCurrency }),
  [reachable, connected, processRunning, generation, brokerId, brokerOffsetSeconds,
    terminalId, terminalLabel, terminals, selectTerminal, accountLogin, accountCurrency])
  return <UtcClockCorrectionContext.Provider value={correction}>
    <BridgeConnectionContext.Provider value={connection}>
      <BridgeTelemetryContext.Provider value={bridge}>{children}</BridgeTelemetryContext.Provider>
    </BridgeConnectionContext.Provider>
  </UtcClockCorrectionContext.Provider>
}
