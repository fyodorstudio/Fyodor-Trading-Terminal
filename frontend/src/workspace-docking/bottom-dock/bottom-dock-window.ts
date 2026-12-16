export const bottomDockWindowLabels = {
  technical: 'Technical',
  profile: 'Profile',
  alert: 'Alert',
  wildcards: 'Wildcards',
  ledger: 'Ledger',
  heatmap: 'Heatmap',
  inspector: 'Inspector',
  'entry-trade': 'Live Trade',
  'trade-entry': 'Trade Entry',
  activity: 'Activity',
  replay: 'Paper Trade',
  backtest: 'MS Backtest',
}

export type BottomDockWindow = keyof typeof bottomDockWindowLabels
