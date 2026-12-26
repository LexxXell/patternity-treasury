import type { DonationConfig } from './donation'
import type { Network } from './types'

/** Static page that opens view links. It gets nothing: the access stays after "#", which a browser never sends */
export const VIEWER_URL = 'https://tv.patternity.dev/'

export const PIN_ATTEMPTS = 3
/** 1 DASH. What the PIN may spend before the master password is asked again */
export const DEFAULT_PIN_LIMIT = 100_000_000n

/** 0.0001 DASH. Senders of dust pay for every output, so real dust is close to the 546 duffs of the network */
export const DEFAULT_DUST_LIMIT = 10_000n
export const MAX_DUST_LIMIT = 10_000_000n

export const COIN_TYPE: Record<Network, number> = { mainnet: 5, testnet: 1 }

export const DERIVATION_SCHEME = 1
export const NDK_CONFIG_VERSION = 1
export const CONTRACT_SCHEMA_VERSION = 1

/** BIP44 account of funds that belong to no project */
export const RESERVE_ACCOUNT = 0

export const PURPOSES = ['Donations', 'Grant', 'Investment', 'Client Payments', 'DAO Proposal', 'Operating Funds', 'Other'] as const

export const CATEGORIES = ['Donation', 'Grant', 'Investment', 'Client payment', 'DAO funding', 'Operating expense', 'Payroll', 'Infrastructure', 'Other'] as const

/**
 * Contracts published by Patternity. A contract is found by this registry first,
 * then by the id stored in a recovery descriptor or typed by the user.
 */
export const CONTRACT_REGISTRY: Record<Network, string | null> = {
  mainnet: null,
  testnet: '9K8UFDaARiFn61Fn4mdy8LhJdTvqvWBMcESXJgbvLCv'
}

/** Contract of the sharing links. Without one the network has only self-contained links */
export const SHARE_CONTRACT_REGISTRY: Record<Network, string | null> = {
  mainnet: null,
  testnet: '5RotA633J3pP5bHZF5jccrA5v2Hc7syLaWpNT94Nv3s7'
}

/**
 * The treasury of Patternity that receives voluntary donations, see docs/DONATIONS.md.
 * Without it the application says that donations are not available. Mainnet will have a
 * treasury with another recovery phrase.
 */
export const DONATION_REGISTRY: Record<Network, DonationConfig | null> = {
  mainnet: null,
  testnet: {
    identityId: '8hfTY3AvJiHV9Qc553egQQpadreWRJEBsrrwzaRZx1jJ',
    treasuryId: 'c5ba3b915e989286ec97aff17faef3205c4e2f5e285e1278d11630ba91c66464',
    projectId: null
  }
}

export const MAX_CONTACT_NOTE = 500

export const MAX_LINK_LABEL = 40
/** HTML and CSS of the picture together, enough for a logo inside */
export const MAX_DESIGN_LENGTH = 200_000
export const MAX_PICTURE_BYTES = 10_000_000
