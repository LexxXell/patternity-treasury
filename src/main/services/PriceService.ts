import type { Price } from '../../shared/types'

/** The whole request is the name of the coin: no amount, no address and no key */
const PRICE_URL = 'https://api.coingecko.com/api/v3/simple/price?ids=dash&vs_currencies=usd&include_24hr_change=true'
const TIMEOUT_MS = 10_000

export type PriceSource = () => Promise<Price>

/** Price of DASH in US dollars. Only shown, no payment and no limit depends on it */
export async function coinGeckoPrice (): Promise<Price> {
  const response = await fetch(PRICE_URL, { signal: AbortSignal.timeout(TIMEOUT_MS), credentials: 'omit', referrerPolicy: 'no-referrer' })

  if (!response.ok) {
    throw new Error(`CoinGecko answered with the status ${response.status}`)
  }

  return parsePrice(await response.json(), Date.now())
}

export function parsePrice (answer: unknown, now: number): Price {
  const { usd, usd_24h_change: change } = (answer as { dash?: { usd?: unknown, usd_24h_change?: unknown } } | null)?.dash ?? {}

  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0) {
    throw new Error('CoinGecko returned no price of DASH')
  }

  return { usd, change: typeof change === 'number' && Number.isFinite(change) ? change : null, time: now }
}
