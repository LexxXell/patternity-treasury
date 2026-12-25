import { createHmac } from 'node:crypto'
import type { Network, RecordData, RecordKind } from '../../shared/types'
import { PAYLOAD_MAX } from '../constants'
import { RECORD_SCHEMAS } from './recordSchemas'
import { open, seal } from './VaultService'

const PAYLOAD_VERSION = 1
const PAD = 64
/** version, key generation, nonce, tag and the length of the text */
const OVERHEAD = 2 + 12 + 16 + 4
/** Room for the public key that sharing adds to a record later */
const RESERVE = 128
const KINDS: RecordKind[] = ['treasury', 'project', 'address', 'proposal', 'txNote']

/** Everything that identifies the place of a ciphertext on Platform */
export interface PayloadContext {
  network: Network
  contractId: string
  ownerId: string
  treasuryId: string
  recordId: string
  documentType: 'treasury' | 'record'
}

/**
 * Payload layout: version(1) | key generation(1) | nonce(12) | tag(16) | ciphertext.
 * The plaintext is padded to 64 bytes, so the length tells little about the content.
 * The kind of a record is inside of the ciphertext.
 */
export class MetadataCipher {
  /** Before a record is saved: found at the publishing, it would hold back all the others */
  assertFits (kind: RecordKind, data: RecordData): void {
    const { accountKey: _, ...own } = data as RecordData & { accountKey?: string }
    const length = Buffer.byteLength(JSON.stringify({ k: kind, d: own }), 'utf8') + RESERVE

    if (Math.ceil((length + 4) / PAD) * PAD + OVERHEAD - 4 > PAYLOAD_MAX) {
      throw new Error('The texts are too long for Platform, shorten them. It counts bytes, and letters outside of English take two or more')
    }
  }

  encrypt (key: Uint8Array, context: PayloadContext, kind: RecordKind, data: RecordData, generation: number = 1): Uint8Array {
    const body = Buffer.from(JSON.stringify({ k: kind, d: data }), 'utf8')
    const plaintext = Buffer.alloc(Math.ceil((body.length + 4) / PAD) * PAD)
    plaintext.writeUInt32BE(body.length, 0)
    body.copy(plaintext, 4)

    const payload = Buffer.concat([
      Buffer.from([PAYLOAD_VERSION, generation]),
      seal(key, plaintext, this.aad(context, generation))
    ])

    if (payload.length > PAYLOAD_MAX) {
      const { name, label } = data as { name?: string, label?: string }
      throw new Error(`The texts of “${name ?? label ?? 'a note'}” are too long for Platform, shorten them`)
    }

    return Uint8Array.from(payload)
  }

  decrypt (key: Uint8Array, context: PayloadContext, payload: Uint8Array): { kind: RecordKind, data: RecordData } {
    if (payload[0] !== PAYLOAD_VERSION) {
      throw new Error(`Payload version ${payload[0]} is not supported, update the application`)
    }

    if (payload[1] !== 1) {
      throw new Error(`Payload key generation ${payload[1]} is not supported, update the application`)
    }

    let plaintext: Buffer

    try {
      plaintext = open(key, payload.subarray(2), this.aad(context, payload[1]))
    } catch {
      throw new Error('Payload can not be decrypted: it belongs to another key or was moved from another document')
    }

    const length = plaintext.length < 4 ? Infinity : plaintext.readUInt32BE(0)

    if (length > plaintext.length - 4) {
      throw new Error('Payload is malformed')
    }

    const { k: kind, d: data } = JSON.parse(plaintext.subarray(4, 4 + length).toString('utf8')) as { k: RecordKind, d: RecordData }

    if (!KINDS.includes(kind) || data == null || typeof data !== 'object') {
      throw new Error('Payload has an unknown record kind, update the application')
    }

    if (!RECORD_SCHEMAS[kind].safeParse(data).success) {
      throw new Error(`A record of the kind ${kind} has an unexpected content`)
    }

    return { kind, data }
  }

  /**
   * Opaque deterministic id. Two installations that allocate the same address or
   * account produce the same id, so the unique index of the contract rejects the
   * second one instead of silently accepting a reused key.
   */
  recordId (indexKey: Uint8Array, name: string): string {
    return createHmac('sha256', indexKey).update(name, 'utf8').digest('hex')
  }

  private aad (context: PayloadContext, generation: number): string {
    return JSON.stringify(['patternity-treasury-payload', PAYLOAD_VERSION, generation, context.network, context.contractId,
      context.ownerId, context.treasuryId, context.documentType, context.recordId])
  }
}
