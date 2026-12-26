import { sha256 } from '@noble/hashes/sha2.js'
import { base58, base64urlnopad } from '@scure/base'
import type { Network } from './types'

/** Public key and chain code of one BIP44 account. Derives its addresses and can not sign */
export interface ViewAccount {
  account: number
  publicKey: Uint8Array
  chainCode: Uint8Array
}

/** Everything that reads a published treasury. Whoever has it sees all projects, forever */
export interface ViewAccess {
  network: Network
  identityId: string
  contractId: string
  treasuryId: string
  metadataKey: string
  accounts: ViewAccount[]
}

const VERSION = 1
const NETWORKS: Network[] = ['mainnet', 'testnet']
const HEAD = 2 + 32 * 4
const ACCOUNT = 2 + 33 + 32
const CHECK = 4

const toHex = (bytes: Uint8Array): string => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
const fromHex = (hex: string): Uint8Array => Uint8Array.from(hex.match(/../g) ?? [], byte => Number.parseInt(byte, 16))

function join (parts: Uint8Array[]): Uint8Array {
  const result = new Uint8Array(parts.reduce((length, part) => length + part.length, 0))
  let offset = 0

  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }

  return result
}

/** version | network | identity | contract | treasury | metadata key | accounts | checksum, as base64url */
export function encodeViewAccess (access: ViewAccess): string {
  const body = join([
    Uint8Array.of(VERSION, NETWORKS.indexOf(access.network)),
    base58.decode(access.identityId), base58.decode(access.contractId), fromHex(access.treasuryId), fromHex(access.metadataKey),
    ...access.accounts.map(({ account, publicKey, chainCode }) => join([Uint8Array.of(account >> 8, account & 255), publicKey, chainCode]))
  ])

  if (body.length !== HEAD + access.accounts.length * ACCOUNT) {
    throw new Error('The treasury can not be described by a view link')
  }

  return base64urlnopad.encode(join([body, sha256(body).slice(0, CHECK)]))
}

/** Accepts the whole link or only the part after "#" */
export function decodeViewAccess (link: string): ViewAccess {
  let bytes: Uint8Array

  try {
    bytes = base64urlnopad.decode(link.trim().replace(/^.*#/s, ''))
  } catch {
    throw new Error('This is not a complete view link, copy it again')
  }

  const body = bytes.slice(0, -CHECK)
  const accounts = (body.length - HEAD) / ACCOUNT

  if (body.length < HEAD || toHex(sha256(body).slice(0, CHECK)) !== toHex(bytes.slice(-CHECK))) {
    throw new Error('This is not a complete view link, copy it again')
  }

  if (body[0] !== VERSION || NETWORKS[body[1]] == null || !Number.isInteger(accounts)) {
    throw new Error('The view link was made by another version of the application')
  }

  const part = (index: number): Uint8Array => body.slice(2 + index * 32, 2 + (index + 1) * 32)

  return {
    network: NETWORKS[body[1]],
    identityId: base58.encode(part(0)),
    contractId: base58.encode(part(1)),
    treasuryId: toHex(part(2)),
    metadataKey: toHex(part(3)),
    accounts: Array.from({ length: accounts }, (_, index) => {
      const entry = body.slice(HEAD + index * ACCOUNT, HEAD + (index + 1) * ACCOUNT)

      return { account: entry[0] * 256 + entry[1], publicKey: entry.slice(2, 35), chainCode: entry.slice(35) }
    })
  }
}

export const SECRET_BYTES = 16
export const PUBLIC_ID_BYTES = 8

export type ViewLink =
  { kind: 'legacy', access: ViewAccess } |
  { kind: 'private', secret: Uint8Array } |
  { kind: 'public', publicId: Uint8Array }

export const encodePrivateLink = (secret: Uint8Array): string => `p/${base64urlnopad.encode(secret)}`
export const encodePublicLink = (publicId: Uint8Array): string => `u/${base64urlnopad.encode(publicId)}`

/** Accepts the whole link or only the part after "#". Base64url never has a "/", so the forms can not be mixed up */
export function parseViewLink (link: string): ViewLink {
  const code = link.trim().replace(/^.*#/s, '')
  const [, kind, value] = /^([a-z])\/(.*)$/s.exec(code) ?? []

  if (kind == null) {
    return { kind: 'legacy', access: decodeViewAccess(code) }
  }

  let bytes: Uint8Array

  try {
    bytes = base64urlnopad.decode(value)
  } catch {
    throw new Error('This is not a complete view link, copy it again')
  }

  if (kind === 'p' && bytes.length === SECRET_BYTES) {
    return { kind: 'private', secret: bytes }
  }

  if (kind === 'u' && bytes.length === PUBLIC_ID_BYTES) {
    return { kind: 'public', publicId: bytes }
  }

  throw new Error('This is not a complete view link, copy it again')
}

/** Projects without a known public key. Their money is unknown, not zero */
export function uncoveredProjects (known: (account: number) => boolean, projects: Array<{ name: string, accountIndex: number }>, readOnly: boolean = true): string | null {
  const missing = projects.filter(({ accountIndex }) => !known(accountIndex)).map(({ name }) => name)

  if (missing.length === 0) {
    return null
  }

  return `The money of these projects is not shown or counted: ${missing.join(', ')}. ` +
    (readOnly ? 'The owner has to publish them again with a current version of the application.' : 'Unlock signing in Settings, Dash Platform once, then refresh.')
}
