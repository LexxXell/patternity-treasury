import { z } from 'zod'
import type { RecordKind } from '../../shared/types'

const text = z.string()
const reference = z.string().nullable()
const time = z.number()
const accountIndex = z.int().min(0).max(65_535)
const accountKey = z.string().regex(/^[\w-]{87}$/).optional()

/**
 * The shape of a decrypted record. Only what the application relies on: an unknown
 * field of a later version is kept, and texts are not judged again.
 */
export const RECORD_SCHEMAS: Record<RecordKind, z.ZodType> = {
  treasury: z.looseObject({ name: text, description: text, website: text, createdAt: time, accountKey }),
  project: z.looseObject({ name: text, description: text, website: text, accountIndex, archived: z.boolean(), createdAt: time, changeToSource: z.boolean().optional(), accountKey }),
  address: z.looseObject({
    projectId: reference,
    accountIndex,
    branch: z.union([z.literal(0), z.literal(1)]),
    // Every address up to the index is derived
    index: z.int().min(0).max(100_000),
    address: text,
    label: text,
    purpose: text,
    description: text,
    archived: z.boolean(),
    createdAt: time
  }),
  proposal: z.looseObject({ projectId: reference, addressId: reference, type: text.optional(), name: text, proposalHash: text, url: text, description: text, archived: z.boolean(), createdAt: time }),
  txNote: z.looseObject({ txid: text, note: text, category: text, projectId: reference }),
  contact: z.looseObject({ address: text, name: text, note: text, createdAt: time, deleted: z.boolean().optional() })
}
