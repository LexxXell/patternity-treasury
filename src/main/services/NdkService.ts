import { deriveSeed, descriptorFingerprint, type NdkDescriptor } from '@lexxxell/named-deterministic-keys'
import { hkdfSha256 } from '@lexxxell/named-deterministic-keys/profiles'
import type { Network } from '../../shared/types'

/**
 * The subject never contains a project or organization name: renaming anything
 * must not change a key.
 */
const SUBJECT = 'app:patternity-treasury'

export type NdkPurpose = 'metadata-encryption' | 'record-index' | 'backup-encryption' | 'share-management' | 'contact-encryption'

/** Descriptors are public, their exact bytes are part of the derivation */
export function ndkDescriptor (purpose: NdkPurpose, network: Network, generation: number = 1): NdkDescriptor {
  return {
    ndk: 1,
    subject: SUBJECT,
    purpose,
    profile: generation === 1 ? `dash:${network}` : `dash:${network}:${generation}`,
    type: 'hkdf-sha256'
  }
}

export class NdkService {
  /** The BIP39 seed is the NDK master secret as is, NDK-1 Appendix A.1 */
  deriveKey (seed: Uint8Array, purpose: NdkPurpose, network: Network, generation?: number): Uint8Array {
    const ndkSeed = deriveSeed(seed, ndkDescriptor(purpose, network, generation))

    try {
      return hkdfSha256(ndkSeed)
    } finally {
      ndkSeed.fill(0)
    }
  }

  fingerprint (purpose: NdkPurpose, network: Network): string {
    return descriptorFingerprint(ndkDescriptor(purpose, network))
  }
}
