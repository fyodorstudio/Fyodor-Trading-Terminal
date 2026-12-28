import type { Mt5TerminalConnection } from './bridge-contract'
import type { BridgeConnection } from './bridge-status-context'

export function terminalLabel(terminal: Mt5TerminalConnection, terminals: readonly Mt5TerminalConnection[]) {
  if (!terminals.some(other => other.id !== terminal.id && other.label === terminal.label)) return terminal.label
  const sameLogin = terminal.account_login === null || terminals.some(other => other.id !== terminal.id
    && other.label === terminal.label && other.account_login === terminal.account_login)
  return `${terminal.label} · ${sameLogin ? terminal.id.slice(-6) : `#${terminal.account_login}`}`
}

export function terminalConnection(bridge: BridgeConnection, terminalId: string | null): BridgeConnection {
  const terminal = bridge.terminals.find(item => item.id === terminalId)
  return { ...bridge, terminalId, connected: bridge.reachable && terminal?.connected === true,
    processRunning: terminal?.process_running === true, generation: terminal?.generation ?? 0,
    brokerId: terminal?.account_server ?? null, brokerOffsetSeconds: terminal?.clock_offset_seconds ?? 0,
    terminalLabel: terminal ? terminalLabel(terminal, bridge.terminals) : terminalId ? 'MT5 terminal unavailable' : null,
    accountLogin: terminal?.account_login ?? null, accountCurrency: terminal?.account_currency ?? null }
}

export function isUniqueBroker(terminals: readonly Mt5TerminalConnection[], brokerId: string | null) {
  return brokerId !== null && terminals.filter(terminal => (terminal.account_server ?? terminal.label) === brokerId).length <= 1
}
