import { formatDash } from '../../shared/money'
import { FUNDING_TYPES } from '../../shared/funding'
import type { AddressView, FundingSourceView, LedgerEntry, ProjectView, ScopeTotals } from '../../shared/types'

type Cell = string | number | bigint | null

const date = (time: number | null): string => time != null ? new Date(time).toISOString() : ''

export class ExportService {
  /** A text cell that starts like a formula is quoted, so a spreadsheet does not run it */
  csv (header: string[], rows: Cell[][]): string {
    const cell = (value: Cell): string => {
      if (value == null) {
        return ''
      }

      if (typeof value !== 'string') {
        return String(value)
      }

      const text = /^[=+\-@\t\r]/.test(value) && !/^-?\d+(\.\d+)?$/.test(value) ? `'${value}` : value

      return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text
    }

    return [header, ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n'
  }

  projects (projects: ProjectView[]): string {
    return this.csv(['Project', 'Website', 'Description', 'Archived', 'Addresses'],
      projects.map(project => [project.name, project.website, project.description, project.archived ? 'yes' : 'no', project.addressCount]))
  }

  balances (rows: Array<{ name: string, totals: ScopeTotals }>): string {
    return this.csv(['Project', 'Balance', 'Confirmed', 'Unconfirmed', 'Received', 'Received from DAO', 'Donations', 'Sent', 'Transfers in', 'Transfers out', 'Network fees', 'Dust set aside', 'Grants', 'Investments', 'Client payments'],
      rows.map(({ name, totals }) => [name, ...[totals.balance, totals.confirmed, totals.unconfirmed, totals.received, totals.receivedBy.dao,
        totals.receivedBy.donation, totals.sent, totals.transfersIn, totals.transfersOut, totals.fees, totals.dust, totals.receivedBy.grant, totals.receivedBy.investment, totals.receivedBy.client].map(formatDash)]))
  }

  addresses (addresses: AddressView[], projectName: (id: string | null) => string): string {
    return this.csv(['Project', 'Address', 'Label', 'Purpose', 'Balance', 'Archived'],
      addresses.map(address => [projectName(address.projectId), address.address, address.label, address.purpose, formatDash(address.balance), address.archived ? 'yes' : 'no']))
  }

  fundingSources (sources: FundingSourceView[], projectName: (id: string | null) => string, address: (id: string | null) => string): string {
    return this.csv(['Name', 'Type', 'Project', 'Address', 'Received', 'Proposal hash', 'Link', 'Description', 'Archived'],
      sources.map(source => [source.name, FUNDING_TYPES[source.type], projectName(source.projectId), address(source.addressId), source.received != null ? formatDash(source.received) : null,
        source.proposalHash, source.url, source.description, source.archived ? 'yes' : 'no']))
  }

  /** Related projects are named only in the report of the whole organization */
  transactions (entries: LedgerEntry[], projectName: ((id: string | null) => string) | null): string {
    const header = ['Date', 'Transaction', 'Direction', 'Amount', 'Fee', 'Source', 'Category', 'Note', 'Confirmations', 'Addresses', 'From or to', 'Remark']

    return this.csv(projectName != null ? [...header, 'Projects'] : header, entries.map(entry => [
      date(entry.time), entry.txid, entry.direction, formatDash(entry.amount), entry.fee != null ? formatDash(entry.fee) : null,
      entry.source, entry.category, entry.note, entry.confirmations, entry.addresses.join(' '),
      // Between projects the other side is not external, and a report of one project does not name the others
      entry.direction === 'internal' ? null : entry.counterparties.map(({ address }) => address).filter(address => address != null).join(' '),
      entry.dust ? 'Dust, set aside and not in the balance' : entry.uncertainty,
      ...(projectName != null ? [entry.projectIds.map(projectName).join('; ')] : [])
    ]))
  }
}
