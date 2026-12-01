import { AU, CA, CH, EU, GB, JP, NZ, US } from 'country-flag-icons/react/3x2'
import type { MajorCurrency } from '../economic-calendar/forex/currencies'

export const currencyProfiles = {
  USD: { Flag: US, title: 'USD — The King with a Dual Personality.',
    description: 'The most powerful figure in the kingdom, USD enjoys both prosperity and catastrophe. When the American economy thrives and the Fed raises interest rates, he attracts wealth through his strength. When the world descends into chaos, everyone seeks his protection and liquidity. His weakness emerges when global confidence returns and investors discover better opportunities elsewhere. He is particularly sensitive to inflation, employment, Treasury yields and Fed expectations.' },
  EUR: { Flag: EU, title: 'EUR — The Complicated Aristocrat.',
    description: "Elegant, influential and ambitious, but burdened by a household whose members rarely agree on everything. EUR thrives when European growth accelerates, energy prices remain manageable and the ECB adopts a hawkish stance. Political fragmentation, sovereign debt concerns and economic stagnation are his Achilles' heel. As USD's greatest rival in global currency markets, he often benefits from the king's weakness, even when his own circumstances haven't improved much." },
  GBP: { Flag: GB, title: 'GBP — The Temperamental Nobleman.',
    description: "Proud, charismatic and occasionally unpredictable, GBP possesses a reputation for dramatic mood swings. He loves strong British economic data, hawkish Bank of England policies and international capital inflows. However, inflation, fiscal instability and political uncertainty can quickly undermine his confidence. He often shares EUR's general direction but expresses his emotions with considerably more volatility." },
  JPY: { Flag: JP, title: 'JPY — The Patient Samurai.',
    description: 'Quiet and disciplined, JPY is frequently underestimated during peaceful times. Investors often borrow from him cheaply to pursue more exciting opportunities elsewhere. But when fear spreads and carry trades unwind, the samurai can reclaim his strength with astonishing speed. His greatest weaknesses are low relative interest rates and expensive energy imports, while BoJ tightening and narrowing global yield differentials can awaken his dormant power.' },
  CHF: { Flag: CH, title: 'CHF — The Silent Banker.',
    description: 'Conservative, discreet and obsessed with preserving wealth, CHF rarely seeks excitement. Instead, excitement elsewhere brings people to his doorstep. Wars, financial instability and political uncertainty can strengthen his appeal. His greatest complication is the Swiss National Bank, which may intervene when his strength becomes excessive. Unlike JPY, his safe-haven reputation is closely associated with institutional stability and wealth preservation.' },
  AUD: { Flag: AU, title: 'AUD — The Adventurous Explorer.',
    description: "An optimistic, risk-loving adventurer whose fortune is closely tied to commodities, Chinese demand and global economic growth. AUD becomes enthusiastic when factories expand, iron ore prices rise and investors embrace risk. However, Chinese economic weakness and global recessions can crush his enthusiasm. His relationship with JPY is particularly revealing: their rivalry often reflects the market's struggle between greed and fear." },
  CAD: { Flag: CA, title: 'CAD — The Oil Merchant.',
    description: 'Practical, industrious and deeply connected to his powerful American neighbor, CAD loves thriving energy markets and strong North American economic activity. Rising oil prices and hawkish Bank of Canada policies generally strengthen his position. However, falling commodity prices, domestic economic weakness and slowing US demand can hurt him. Even expensive oil cannot always save him when global panic drives investors toward USD.' },
  NZD: { Flag: NZ, title: 'NZD — The Spirited Farmer.',
    description: 'Smaller than his companions but surprisingly energetic, NZD depends on agricultural exports, dairy prices, Chinese demand and international investor confidence. He loves high relative interest rates and a prosperous global economy, often joining AUD on his adventures. However, his smaller and less liquid market makes him particularly vulnerable to sudden shifts in sentiment. When investors unwind risky positions, he can fall remarkably quickly.' },
} satisfies Record<MajorCurrency, { Flag: typeof US; title: string; description: string }>

export const profileCurrencies = Object.keys(currencyProfiles) as MajorCurrency[]

export const profileComparisons = [
  { pair: ['AUD', 'JPY'], description: 'Optimism versus caution' },
  { pair: ['EUR', 'USD'], description: 'The aristocrat challenging the king' },
  { pair: ['AUD', 'NZD'], description: 'A rivalry between two adventurers with similar personalities but different economic fortunes' },
  { pair: ['USD', 'CHF'], description: 'A contest between two safe havens' },
] as const satisfies readonly { pair: readonly [MajorCurrency, MajorCurrency]; description: string }[]
