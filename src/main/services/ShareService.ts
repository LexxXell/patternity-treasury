import { createHash, randomBytes } from 'node:crypto'
import { hkdf } from '@noble/hashes/hkdf.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { base58, base64urlnopad } from '@scure/base'
import type { Network } from '../../shared/types'
import { PUBLIC_ID_BYTES, SECRET_BYTES } from '../../shared/viewLink'
import type { ShareDocument } from './PlatformService'
import { open, seal } from './VaultService'

const VERSION = 1
const DOMAIN = 'patternity-treasury-share'
const SALT_BYTES = 16
const LOOKUP_BYTES = 16
/** Fixed, so the length of a note tells nothing about its label */
const NOTE_BYTES = 256
const BODY_BYTES = 1 + 32 * 3

/** What a link opens. The owner of the document completes it */
export interface ShareBody {
  contractId: string
  treasuryId: string
  metadataKey: string
}

/** Where a share document lives, a part of every authenticated context */
export interface ShareContext {
  network: Network
  shareContractId: string
  ownerId: string
}

export interface ShareNote {
  secret: Uint8Array
  label: string
  createdAt: number
}

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text)
const hex = (bytes: Uint8Array): string => Buffer.from(bytes).toString('hex')

/** Cryptography of the sharing links, no network and no state */
export class ShareService {
  newSecret (): Uint8Array {
    return Uint8Array.from(randomBytes(SECRET_BYTES))
  }

  /** The two values are independent: the public one tells nothing about the key */
  derive (secret: Uint8Array): { lookupId: Uint8Array, key: Uint8Array } {
    if (secret.length !== SECRET_BYTES) {
      throw new Error('The secret of the link has a wrong length')
    }

    const expand = (purpose: string, length: number): Uint8Array => hkdf(sha256, secret, utf8(`${DOMAIN}/v${VERSION}`), utf8(purpose), length)

    return { lookupId: expand('lookup-id', LOOKUP_BYTES), key: expand('document-key', 32) }
  }

  /** version(1) | treasury contract(32) | treasury id(32) | metadata key(32) */
  encodeBody ({ contractId, treasuryId, metadataKey }: ShareBody): Uint8Array {
    const body = Uint8Array.from(Buffer.concat([Buffer.from([VERSION]), base58.decode(contractId), Buffer.from(treasuryId, 'hex'), Buffer.from(metadataKey, 'hex')]))

    if (body.length !== BODY_BYTES) {
      throw new Error('The treasury can not be shared, its identifiers are malformed')
    }

    return body
  }

  decodeBody (body: Uint8Array): ShareBody {
    if (body[0] !== VERSION) {
      throw new Error('The link was made by a newer version of the application')
    }

    if (body.length !== BODY_BYTES) {
      throw new Error('The access document is malformed')
    }

    const part = (index: number): Uint8Array => Uint8Array.from(body.subarray(1 + index * 32, 1 + (index + 1) * 32))

    return { contractId: base58.encode(part(0)), treasuryId: hex(part(1)), metadataKey: hex(part(2)) }
  }

  /** version(1) | nonce(12) | tag(16) | ciphertext, for the holder of the link */
  sealAccess (secret: Uint8Array, context: ShareContext, body: ShareBody): Uint8Array {
    const { lookupId, key } = this.derive(secret)

    return this.pack(key, Buffer.from(this.encodeBody(body)), this.aad('access', context, hex(lookupId)))
  }

  openAccess (secret: Uint8Array, context: ShareContext, payload: Uint8Array): ShareBody {
    const { lookupId, key } = this.derive(secret)

    return this.decodeBody(this.unpack(key, payload, this.aad('access', context, hex(lookupId))))
  }

  /**
   * The secret and the label of a link, for the owner only. The key comes from the
   * recovery phrase and is not the metadata key, which every viewer has.
   */
  sealNote (key: Uint8Array, context: ShareContext, treasuryId: string, note: ShareNote): Uint8Array {
    const body = Buffer.from(JSON.stringify({ s: base64urlnopad.encode(note.secret), l: note.label, c: note.createdAt }), 'utf8')

    if (body.length > NOTE_BYTES - 2) {
      throw new Error('The name of the link is too long')
    }

    const plaintext = Buffer.alloc(NOTE_BYTES)
    plaintext.writeUInt16BE(body.length, 0)
    body.copy(plaintext, 2)

    return this.pack(key, plaintext, this.aad('owner-note', context, treasuryId, hex(this.derive(note.secret).lookupId)))
  }

  /** null when the note belongs to another treasury of this owner or is damaged */
  openNote (key: Uint8Array, context: ShareContext, treasuryId: string, lookupId: Uint8Array, payload: Uint8Array): ShareNote | null {
    try {
      const plaintext = this.unpack(key, payload, this.aad('owner-note', context, treasuryId, hex(lookupId)))
      const { s, l, c } = JSON.parse(plaintext.subarray(2, 2 + plaintext.readUInt16BE(0)).toString('utf8')) as { s: string, l: string, c: number }

      return { secret: base64urlnopad.decode(s), label: String(l), createdAt: Number(c) }
    } catch {
      return null
    }
  }

  newSalt (): Uint8Array {
    return Uint8Array.from(randomBytes(SALT_BYTES))
  }

  /**
   * The salt makes the id unpredictable until it is published, so nobody can take
   * it before the owner, and gives another id after a collision.
   */
  publicId (context: ShareContext, treasuryId: string, salt: Uint8Array): Uint8Array {
    const input = JSON.stringify([DOMAIN, VERSION, 'public-id', context.network, context.shareContractId, context.ownerId, treasuryId, hex(salt)])

    return Uint8Array.from(createHash('sha256').update(input).digest().subarray(0, PUBLIC_ID_BYTES))
  }

  /**
   * Platform proves who owns the document, this proves that its id was made by this
   * owner for this treasury. A document that somebody put under a foreign id fails.
   */
  openPublic (network: Network, shareContractId: string, document: ShareDocument): ShareBody | null {
    const { publicId, treasuryId, salt, payload } = document.properties
    const expected = this.publicId({ network, shareContractId, ownerId: document.ownerId }, hex(treasuryId), salt)

    if (hex(expected) !== hex(publicId)) {
      throw new Error('The public document does not belong to the owner of this treasury')
    }

    if (payload == null) {
      return null
    }

    const body = this.decodeBody(payload)

    if (body.treasuryId !== hex(treasuryId)) {
      throw new Error('The public document describes another treasury')
    }

    return body
  }

  private pack (key: Uint8Array, plaintext: Uint8Array, aad: string): Uint8Array {
    return Uint8Array.from(Buffer.concat([Buffer.from([VERSION]), seal(key, plaintext, aad)]))
  }

  private unpack (key: Uint8Array, payload: Uint8Array, aad: string): Buffer {
    if (payload[0] !== VERSION) {
      throw new Error('The link was made by a newer version of the application')
    }

    try {
      return open(key, Buffer.from(payload.subarray(1)), aad)
    } catch {
      throw new Error('The access document can not be opened with this link')
    }
  }

  private aad (kind: string, context: ShareContext, ...place: string[]): string {
    return JSON.stringify([DOMAIN, VERSION, kind, context.network, context.shareContractId, context.ownerId, ...place])
  }
}
