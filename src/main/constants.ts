import type { Network } from '../shared/types'

export const DASHSCAN_URLS: Record<Network, string> = {
  mainnet: 'https://dashscan.pshenmic.dev',
  testnet: 'https://testnet.dashscan.pshenmic.dev'
}

export const ADDRESS_CHUNK = 100
export const PAGE_LIMIT = 100
export const MAX_PAGES = 200
export const REQUEST_TIMEOUT_MS = 20_000
export const RETRY_DELAYS_MS = [300, 1_200]

/** Unused addresses that must follow the last used one on every branch, BIP44 */
export const GAP_LIMIT = 20
/** Unused accounts that end the account discovery */
export const ACCOUNT_GAP = 3
/** Account xpubs prepared while the seed is available, so new projects need no seed */
export const XPUB_POOL = 24

/** A source that calls every address used would keep the scan running forever */
export const MAX_NEW_ADDRESSES = 5_000
/** Passes over new accounts with one password, each prepares XPUB_POOL more */
export const MAX_COVER_PASSES = 10

/** After this time a sent payment that the history does not show is called unknown again */
export const SEND_VISIBLE_MS = 15 * 60_000

/** A transaction with this many confirmations is not fetched again */
export const FINAL_CONFIRMATIONS = 100

export const FEE_PER_BYTE = 1n
export const DUST_THRESHOLD = 546n
export const MAX_FEE = 10_000_000n

export const IDENTITY_GAP = 5
export const IDENTITY_SCAN_LIMIT = 500

export const LOCK_TIMEOUT_MS = 10 * 60_000
export const LOCK_POLL_MS = 4_000

/** Encrypted payload limits of the data contract */
export const PAYLOAD_MIN = 48
export const PAYLOAD_MAX = 4096

export const DPNS_CONTRACT_ID = 'GWRSAVFMjXx8HpQFaNJMqBV7MBgMK4br5UESsB4S31Ec'

/** Smallest asset lock in duffs that pays for the transition and leaves a usable balance */
export const MIN_LOCK = 1_000_000n

/** Upper estimates in credits, measured on testnet, see docs/ARCHITECTURE.md */
export const IDENTITY_FEE_CREDITS = 200_000_000n
export const NAME_FEE_CREDITS = 300_000_000n
