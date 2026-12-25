import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'
import { base64urlnopad } from '@scure/base'
import { HDKey } from '@scure/bip32'
import { utils as coreUtils } from 'dash-core-sdk'
import { Base58Check } from 'dash-core-sdk/src/base58check.js'
import { KeyPairController } from 'dash-platform-sdk/src/keyPair/index.js'
import { COIN_TYPE } from '../../shared/constants'
import type { Branch, Network } from '../../shared/types'

const HD_VERSIONS = {
  mainnet: { private: 0x0488ade4, public: 0x0488b21e },
  testnet: { private: 0x04358394, public: 0x043587cf }
}

const ADDRESS_VERSIONS = {
  mainnet: { p2pkh: 76, p2sh: 16 },
  testnet: { p2pkh: 140, p2sh: 19 }
}

export class KeyService {
  // Derivation only, no connection is opened
  private readonly keyPair = new KeyPairController()
  private readonly branches = new Map<string, HDKey>()
  private readonly addresses = new Map<string, string>()

  generateMnemonic (words: 12 | 24): string {
    return generateMnemonic(wordlist, words === 24 ? 256 : 128)
  }

  /** A leading "-" skips the checksum, the words themselves are always checked */
  normalizeMnemonic (mnemonic: string): string {
    const text = mnemonic.normalize('NFKD').trim().toLowerCase()
    const skipChecksum = text.startsWith('-')
    const words = (skipChecksum ? text.slice(1).trim() : text).split(/\s+/)

    if (![12, 15, 18, 21, 24].includes(words.length)) {
      throw new Error(`Recovery phrase must have 12, 15, 18, 21 or 24 words, this one has ${words.length}`)
    }

    // Only the position: a word of the phrase must not get into a message
    const unknown = words.findIndex(word => !wordlist.includes(word))

    if (unknown >= 0) {
      throw new Error(`Word ${unknown + 1} is not in the BIP39 word list`)
    }

    const normalized = words.join(' ')

    if (!skipChecksum && !validateMnemonic(normalized, wordlist)) {
      throw new Error('Recovery phrase is not valid: check the words and their order')
    }

    return normalized
  }

  mnemonicToSeed (mnemonic: string, passphrase: string): Uint8Array {
    return mnemonicToSeedSync(mnemonic, passphrase)
  }

  /** BIP32 fingerprint of the master key, identifies the wallet without revealing it */
  fingerprint (seed: Uint8Array, network: Network): string {
    return this.root(seed, network).fingerprint.toString(16).padStart(8, '0')
  }

  accountPath (network: Network, account: number): string {
    return `m/44'/${COIN_TYPE[network]}'/${account}'`
  }

  addressPath (network: Network, account: number, branch: Branch, index: number): string {
    return `${this.accountPath(network, account)}/${branch}/${index}`
  }

  accountXpub (seed: Uint8Array, network: Network, account: number): string {
    return this.root(seed, network).derive(this.accountPath(network, account)).publicExtendedKey
  }

  /** The same in base64url: compressed public key(33) | chain code(32) */
  accountKey (xpub: string, network: Network): string {
    const { publicKey, chainCode } = this.accountPublicKey(xpub, network)

    return base64urlnopad.encode(Uint8Array.from([...publicKey, ...chainCode]))
  }

  accountXpubOf (accountKey: string, network: Network): string {
    const bytes = base64urlnopad.decode(accountKey)

    return this.publicXpub(bytes.slice(0, 33), bytes.slice(33), network)
  }

  /** Depth 3 is the account level of BIP44, the serialization has no other use of it */
  publicXpub (publicKey: Uint8Array, chainCode: Uint8Array, network: Network): string {
    return new HDKey({ versions: HD_VERSIONS[network], publicKey, chainCode, depth: 3 }).publicExtendedKey
  }

  /** What an extended public key consists of, without its fixed parts */
  accountPublicKey (xpub: string, network: Network): { publicKey: Uint8Array, chainCode: Uint8Array } {
    const { publicKey, chainCode } = HDKey.fromExtendedKey(xpub, HD_VERSIONS[network])

    if (publicKey == null || chainCode == null) {
      throw new Error('The account has no public key')
    }

    return { publicKey, chainCode }
  }

  /** Public derivation, no secret is involved */
  deriveAddress (xpub: string, network: Network, branch: Branch, index: number): string {
    const cacheKey = `${xpub}/${branch}`
    const cached = this.addresses.get(`${cacheKey}/${index}`)

    if (cached != null) {
      return cached
    }

    let node = this.branches.get(cacheKey)

    if (node == null) {
      node = HDKey.fromExtendedKey(xpub, HD_VERSIONS[network]).deriveChild(branch)
      this.branches.set(cacheKey, node)
    }

    const { publicKey } = node.deriveChild(index)

    if (publicKey == null) {
      throw new Error(`Could not derive address ${branch}/${index}`)
    }

    const address = this.keyPair.p2pkhAddress(publicKey, network)
    this.addresses.set(`${cacheKey}/${index}`, address)

    return address
  }

  privateKey (seed: Uint8Array, network: Network, path: string): Uint8Array {
    const { privateKey } = this.root(seed, network).derive(path)

    if (privateKey == null) {
      throw new Error(`Could not derive key at ${path}`)
    }

    return privateKey
  }

  /** DIP-13 authentication keys, shared with the other Dash Platform wallets */
  identityKey (seed: Uint8Array, network: Network, identityIndex: number, keyIndex: number): Uint8Array {
    return this.privateKey(seed, network, `m/9'/${COIN_TYPE[network]}'/5'/0'/0'/${identityIndex}'/${keyIndex}'`)
  }

  /** DIP-13 funding keys: usage 1 registers an identity, usage 2 tops it up */
  fundingPath (network: Network, usage: 1 | 2, index: number): string {
    return `m/9'/${COIN_TYPE[network]}'/5'/${usage}'/${index}`
  }

  publicKeyAddress (publicKey: Uint8Array, network: Network): string {
    return this.keyPair.p2pkhAddress(publicKey, network)
  }

  classifyAddress (address: string, network: Network): 'p2pkh' | 'p2sh' {
    let decoded: Uint8Array

    try {
      decoded = Base58Check.decode(address)
    } catch {
      throw new Error('Recipient is not a valid Dash address')
    }

    const versions = ADDRESS_VERSIONS[network]

    if (decoded.length === 21 && decoded[0] === versions.p2pkh) {
      return 'p2pkh'
    }

    if (decoded.length === 21 && decoded[0] === versions.p2sh) {
      return 'p2sh'
    }

    throw new Error(`Recipient is not a ${network} address`)
  }

  publicKeyHash (address: string): Uint8Array {
    return coreUtils.addressToPublicKeyHash(address)
  }

  private root (seed: Uint8Array, network: Network): HDKey {
    return HDKey.fromMasterSeed(seed, HD_VERSIONS[network])
  }
}
