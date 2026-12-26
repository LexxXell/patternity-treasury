import type { Asset } from '../../shared/assets'
import type { Price } from '../../shared/types'

/** The whole request is the name of the coin: no amount, no address and no key */
const priceUrl = (id: string): string => `https://api.coingecko.com/api/v3/simple/price?ids=${id}&vs_currencies=usd&include_24hr_change=true`
const TIMEOUT_MS = 10_000

export type PriceSource = (asset: Asset) => Promise<Price>

/** Price of a coin in US dollars. Only shown, no payment and no limit depends on it */
export async function coinGeckoPrice ({ coinGeckoId }: Asset): Promise<Price> {
  const response = await fetch(priceUrl(coinGeckoId), { signal: AbortSignal.timeout(TIMEOUT_MS), credentials: 'omit', referrerPolicy: 'no-referrer' })

  if (!response.ok) {
    throw new Error(`CoinGecko answered with the status ${response.status}`)
  }

  return parsePrice(await response.json(), coinGeckoId, Date.now())
}

export function parsePrice (answer: unknown, id: string, now: number): Price {
  const { usd, usd_24h_change: change } = (answer as Record<string, { usd?: unknown, usd_24h_change?: unknown } | undefined> | null)?.[id] ?? {}

  if (typeof usd !== 'number' || !Number.isFinite(usd) || usd <= 0) {
    throw new Error('CoinGecko returned no price')
  }

  return { usd, change: typeof change === 'number' && Number.isFinite(change) ? change : null, time: now }
}
