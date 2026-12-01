import { AU, CA, CH, EU, GB, JP, NZ, US } from 'country-flag-icons/react/3x2'
import type { MajorCurrency } from '../economic-calendar/forex/currencies'

export const currencyProfiles = [
  { currency: 'USD', Flag: US, name: 'The King with a Dual Personality',
    description: 'The King can gain when strong US data lifts Treasury yields and Fed expectations, or when global stress sends investors looking for dollar liquidity. Watch inflation, jobs, and yields. When confidence returns, capital can rotate elsewhere even if the US economy is still doing well.' },
  { currency: 'EUR', Flag: EU, name: 'The Complicated Aristocrat',
    description: 'The Aristocrat likes stronger euro-area growth, manageable energy costs, and a firm ECB. Political fragmentation and sovereign debt stress can weigh on him. A rise in EUR/USD can also come from broad dollar weakness while Europe’s own outlook stays the same.' },
  { currency: 'GBP', Flag: GB, name: 'The Temperamental Nobleman',
    description: 'The Nobleman reacts sharply to UK data, Bank of England expectations, and fiscal surprises. Strong growth or higher expected rates can help him. Higher inflation can have a different effect when markets see it as a squeeze on households or a risk to public finances.' },
  { currency: 'JPY', Flag: JP, name: 'The Patient Samurai',
    description: 'The Samurai can stay quiet while traders borrow yen to fund higher-yielding positions, then rally quickly when those trades unwind. Watch Bank of Japan expectations and relative yields. If the yen is weak in a defensive market, check whether yield gaps are still widening.' },
  { currency: 'CHF', Flag: CH, name: 'The Silent Banker',
    description: 'The Banker attracts demand when investors prioritize preserving wealth. Swiss National Bank policy can complicate that role, particularly when a strong franc makes imported goods cheaper and puts downward pressure on inflation. Against USD, both sides can attract haven flows.' },
  { currency: 'AUD', Flag: AU, name: 'The Adventurous Explorer',
    description: 'The Explorer follows Chinese demand, iron ore, and the appetite for global growth. Weakness in China or broader risk aversion can weigh on him. When AUD/JPY moves, check both sides of the pair. The yen can drive the move on its own.' },
  { currency: 'CAD', Flag: CA, name: 'The Oil Merchant',
    description: 'The Merchant watches oil, North American demand, and Bank of Canada expectations. A stronger oil market can help, but USD/CAD can still rise if broad demand for dollars outweighs the oil move.' },
  { currency: 'NZD', Flag: NZ, name: 'The Spirited Farmer',
    description: 'The Farmer follows dairy exports, Chinese demand, and relative interest rates. He often travels with AUD and can move sharply when investors unwind risk. In AUD/NZD, look for differences in rates and domestic data when the two currencies share the same global backdrop.' },
] satisfies { currency: MajorCurrency; Flag: typeof US; name: string; description: string }[]
