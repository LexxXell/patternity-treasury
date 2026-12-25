import { gcm } from '@noble/ciphers/aes.js'
import { hmac } from '@noble/hashes/hmac.js'
import { sha256 } from '@noble/hashes/sha2.js'
import { Buffer } from 'buffer'

/** The part of node:crypto that reading needs. Everything that creates secrets is refused */
const readOnly = (): never => {
  throw new Error('The viewer can only read')
}

export const createCipheriv = readOnly
export const scrypt = readOnly
export const scryptSync = readOnly
export const timingSafeEqual = readOnly
export const randomInt = readOnly
export const randomUUID = (): string => crypto.randomUUID()
export const randomBytes = (size: number): Buffer => Buffer.from(crypto.getRandomValues(new Uint8Array(size)))

function collect (digest: (data: Uint8Array) => Uint8Array) {
  const parts: Uint8Array[] = []
  const chain = {
    update (data: string | Uint8Array) {
      parts.push(typeof data === 'string' ? Buffer.from(data, 'utf8') : data)

      return chain
    },
    digest (encoding?: 'hex') {
      const result = Buffer.from(digest(Uint8Array.from(Buffer.concat(parts))))

      return encoding != null ? result.toString(encoding) : result
    }
  }

  return chain
}

function assertSha256 (name: string): void {
  if (name !== 'sha256') {
    throw new Error(`Hash ${name} is not available in the viewer`)
  }
}

export function createHash (name: string) {
  assertSha256(name)

  return collect(sha256)
}

export function createHmac (name: string, key: Uint8Array) {
  assertSha256(name)

  return collect(data => hmac(sha256, Uint8Array.from(key), data))
}

/** AES-256-GCM. The result appears only after the tag was checked */
export function createDecipheriv (name: string, key: Uint8Array, nonce: Uint8Array) {
  if (name !== 'aes-256-gcm') {
    throw new Error(`Cipher ${name} is not available in the viewer`)
  }

  const parts: Uint8Array[] = []
  let aad = new Uint8Array()
  let tag = new Uint8Array()

  return {
    setAAD (data: Uint8Array) { aad = Uint8Array.from(data) },
    setAuthTag (data: Uint8Array) { tag = Uint8Array.from(data) },
    update (data: Uint8Array) {
      parts.push(data)

      return Buffer.alloc(0)
    },
    final: () => Buffer.from(gcm(Uint8Array.from(key), Uint8Array.from(nonce), aad).decrypt(Uint8Array.from(Buffer.concat([...parts, tag]))))
  }
}
