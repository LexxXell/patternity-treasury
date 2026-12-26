import { generateMnemonic, mnemonicToSeedSync, validateMnemonic } from '@scure/bip39'
import { wordlist } from '@scure/bip39/wordlists/english.js'

/** The recovery phrase. One seed serves every blockchain, their keys are the matter of the adapters */
export class KeyService {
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
}
