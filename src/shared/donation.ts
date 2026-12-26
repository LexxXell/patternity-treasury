import { sameAsset, type Asset } from './assets'
import type { Network, WalletView } from './types'

/**
 * Where voluntary donations go. Only the trusted owner is a part of the application:
 * the address is read from the records this identity published, every time it is needed.
 */
export interface DonationConfig {
  /** Dash Platform identity that owns the documents */
  identityId: string
  /** The treasury of this identity, it has to be public */
  treasuryId: string
  /** The project whose donation address is used, null is the reserve of the treasury */
  projectId: string | null
}

export interface DonationRecipient {
  organization: string
  network: Network
  asset: Asset
  address: string
}

export interface DonationOption {
  recipient: DonationRecipient
  wallet: WalletView
}

/** Compared here, on this computer. Nobody is told which wallets exist */
export function donationOptions (recipients: DonationRecipient[], wallets: WalletView[]): DonationOption[] {
  return wallets.filter(({ canSpend }) => canSpend).flatMap(wallet => {
    const recipient = recipients.find(({ network, asset }) => network === wallet.network && sameAsset(asset, wallet.asset))

    return recipient != null ? [{ recipient, wallet }] : []
  })
}
