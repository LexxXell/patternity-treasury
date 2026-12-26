export type ChainId = 'dash'

/** A coin or a token of a blockchain. Amounts are always integers of its smallest unit */
export interface Asset {
  chain: ChainId
  /** Contract of a token, null for the coin of the blockchain itself */
  token: string | null
  name: string
  symbol: string
  decimals: number
  coinGeckoId: string
}

export const DASH: Asset = { chain: 'dash', token: null, name: 'Dash', symbol: 'DASH', decimals: 8, coinGeckoId: 'dash' }

/** Names and symbols prove nothing: anybody can issue a token called DASH */
export const sameAsset = (a: Asset, b: Asset): boolean => a.chain === b.chain && a.token === b.token
