export type ChainId = 'dash'

/** The coin of a blockchain. Amounts are always integers of its smallest unit */
export interface Asset {
  chain: ChainId
  name: string
  symbol: string
  decimals: number
  coinGeckoId: string
}

export const DASH: Asset = { chain: 'dash', name: 'Dash', symbol: 'DASH', decimals: 8, coinGeckoId: 'dash' }
