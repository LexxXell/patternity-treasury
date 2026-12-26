import type { LocalRecord, RecordKind, RemoteVersion } from '../../shared/types'
import { unassignedAccount } from '../../shared/accounts'
import { paddedLength } from './MetadataCipher'
import { canonical } from './PlatformService'

export type RemoteRecord = RemoteVersion & { id: string }

export interface MergeResult {
  records: LocalRecord[]
  added: number
  updated: number
  conflicts: number
  /** Synchronized earlier, but not returned by Platform now */
  missing: number
}

const ORDER: RecordKind[] = ['treasury', 'project', 'address', 'proposal', 'txNote', 'contact']

// Measured on testnet, see docs/ARCHITECTURE.md. Only an estimate: the network charges the real price
const CREATE_BASE = 25_500_000n
const UPDATE_BASE = 0n
const CREDITS_PER_BYTE = 29_000n

/** Pure rules of the synchronization, local changes are never lost silently */
export class SyncService {
  merge (local: LocalRecord[], remote: RemoteRecord[], now: number): MergeResult {
    const records = new Map(local.map(record => [record.id, record]))
    const result = { added: 0, updated: 0, conflicts: 0, missing: 0 }
    const seen = new Set(remote.map(record => record.id))

    for (const version of remote) {
      const { id, kind, data, documentId, revision } = version
      const current = records.get(id)
      const synchronized: LocalRecord = { id, kind, data, documentId, revision, dirty: false, conflict: null, updatedAt: now }

      if (current == null) {
        records.set(id, synchronized)
        result.added++
        continue
      }

      // A node behind the network, the local state is newer
      if (current.revision != null && revision < current.revision) {
        continue
      }

      // Also covers a write whose response was lost
      if (canonical(current.data) === canonical(data)) {
        records.set(id, { ...synchronized, updatedAt: current.updatedAt })
        continue
      }

      if (!current.dirty) {
        records.set(id, synchronized)
        result.updated++
        continue
      }

      if (current.documentId === documentId && current.revision === revision) {
        records.set(id, { ...current, conflict: null })
        continue
      }

      records.set(id, { ...current, conflict: { kind, data, documentId, revision } })
      result.conflicts++
    }

    result.missing = local.filter(record => record.documentId != null && !seen.has(record.id)).length

    return { ...result, records: [...records.values()] }
  }

  resolve (record: LocalRecord, choice: 'local' | 'remote', now: number): LocalRecord {
    if (record.conflict == null) {
      throw new Error('The record has no conflict')
    }

    const { data, kind, documentId, revision } = record.conflict

    return choice === 'local'
      ? { ...record, documentId, revision, conflict: null, dirty: true, updatedAt: now }
      : { ...record, kind, data, documentId, revision, conflict: null, dirty: false, updatedAt: now } as LocalRecord
  }

  /** Parents first, so an interrupted synchronization leaves no dangling reference */
  pending (records: LocalRecord[]): LocalRecord[] {
    return records.filter(record => record.dirty)
      .sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.updatedAt - b.updatedAt)
  }

  /** A record waits while what it belongs to is in conflict or was not loaded: other installations could not place it */
  ready (pending: LocalRecord[], records: LocalRecord[]): LocalRecord[] {
    const blocked = (record: LocalRecord): boolean =>
      record.conflict != null || this.parents(record, records).some(parent => parent == null || blocked(parent))

    return pending.filter(record => !blocked(record))
  }

  lacksParent (record: LocalRecord, records: LocalRecord[]): boolean {
    return this.parents(record, records).some(parent => parent == null || this.lacksParent(parent, records))
  }

  /** Only a project or an address of a lower level counts, so a malformed record can not make a circle */
  private parents ({ kind, data }: LocalRecord, records: LocalRecord[]): Array<LocalRecord | undefined> {
    const { projectId, addressId } = data as { projectId?: string | null, addressId?: string | null }
    const project = kind !== 'project' && kind !== 'treasury' && projectId != null && unassignedAccount(projectId) == null ? [{ kind: 'project', id: projectId }] : []
    const address = kind === 'proposal' && addressId != null ? [{ kind: 'address', id: addressId }] : []

    return [...project, ...address].map(parent => records.find(record => record.id === parent.id && record.kind === parent.kind))
  }

  estimateFee (record: LocalRecord): bigint {
    const size = BigInt(paddedLength(record.kind, Buffer.byteLength(JSON.stringify({ k: record.kind, d: record.data }))) + 30)

    return (record.documentId == null ? CREATE_BASE : UPDATE_BASE) + size * CREDITS_PER_BYTE
  }
}
