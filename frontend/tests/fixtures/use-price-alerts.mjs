import { usePriceAlertStore } from '../../src/price-alerts/usePriceAlerts'
import { usePriceAlertMonitor } from '../../src/price-alerts/usePriceAlertMonitor'

export function usePriceAlerts(brokerId, quotes, live, generation = 0, chart, terminalId, allowLegacy = true) {
  const controller = usePriceAlertStore(brokerId, quotes, live, terminalId, allowLegacy)
  const status = usePriceAlertMonitor(controller.monitoring, controller.brokerAlerts, { brokerId, quotes, live, generation, chart, terminalId, allowLegacy })
  return { ...controller, ...status }
}
