import type { Report, ReportScope } from '../../shared/api'
import type { AddressView, CoreTx, LedgerEntry } from '../../shared/types'
import { outpoint } from '../services/LedgerService'
import type { TreasuryContext } from '../TreasuryContext'

/** Builds CSV reports. A report of one project never names the others */
export class ExportController {
  constructor (private readonly context: TreasuryContext) {}

  report = (report: Report, scope: ReportScope): { name: string, csv: string } => {
    const session = this.context.requireSession()
    const view = this.context.view(session)

    if (view.core.lastSync == null && !['projects', 'addresses'].includes(report)) {
      throw new Error('Load the transaction history before exporting it')
    }

    const address = scope.addressId != null ? view.addresses.find(({ id }) => id === scope.addressId) : undefined

    if (scope.addressId != null && address == null) {
      throw new Error('Address not found')
    }

    const projectId = address != null ? address.projectId : scope.projectId
    const whole = projectId === undefined
    const projectName = (id: string | null): string => this.context.projectName(session.workspace, id)
    const inScope = (candidate: AddressView): boolean => address != null ? candidate.id === address.id : whole || candidate.projectId === projectId
    const history: LedgerEntry[] = (whole ? view.transactions : view.projectTransactions[projectId ?? ''] ?? [])
      .filter(entry => address == null || entry.addresses.includes(address.address))
    // Together with own payments that the data source does not show yet, as in the list
    const { txs } = this.context.coins(session.workspace)
    const dust = this.context.dust(session.workspace, this.context.owned(session.workspace))
    const entries = address != null ? history.map(entry => this.forAddress(entry, address.address, txs, dust)) : history
    const { exporter } = this.context
    const transactions = (selected: LedgerEntry[]): string => exporter.transactions(selected, whole ? projectName : null)
    const projects = view.projects.filter(project => whole || project.id === projectId)

    const build: Record<Report, () => string> = {
      projects: () => exporter.projects(projects),
      balances: () => exporter.balances([
        ...(whole ? [{ name: 'Total', totals: view.totals }] : []),
        ...(whole || projectId === null ? [{ name: 'Treasury reserve', totals: view.reserve }] : []),
        ...projects,
        ...view.unassigned.filter(({ id }) => whole || id === projectId).map(({ id, totals }) => ({ name: projectName(id), totals }))
      ]),
      addresses: () => exporter.addresses(view.addresses.filter(inScope), projectName),
      transactions: () => transactions(entries),
      incoming: () => transactions(entries.filter(({ direction, dust }) => direction === 'incoming' && !dust)),
      funding: () => exporter.fundingSources(view.fundingSources.filter(source => address != null ? source.addressId === address.id : whole || source.projectId === projectId), projectName,
        id => view.addresses.find(address => address.id === id)?.address ?? ''),
      dao: () => transactions(entries.filter(({ source, dust }) => source === 'dao' && !dust)),
      expenses: () => transactions(entries.filter(({ direction }) => direction === 'outgoing'))
    }

    const subject = address != null ? address.address : whole ? 'organization' : projectName(projectId)

    return { name: `${subject.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${report}.csv`, csv: build[report]() }
  }

  // The amounts of an entry describe the project, not one address of it
  private forAddress (entry: LedgerEntry, address: string, txs: CoreTx[], dust: Set<string>): LedgerEntry {
    const tx = txs.find(({ txid }) => txid === entry.txid)

    if (tx == null) {
      return entry
    }

    const outputs = tx.outputs.filter(output => output.address === address)
    const counted = outputs.filter(({ index }) => !dust.has(outpoint({ txid: tx.txid, vout: index })))
    // Dust next to a real payment is left out as in the totals, on its own it is what the entry is about
    const gained = (counted.length > 0 ? counted : outputs).reduce((sum, { amount }) => sum + amount, 0n)
    const spent = tx.inputs.filter(input => input.address === address).reduce((sum, { amount }) => sum + (amount ?? 0n), 0n)

    return spent === 0n
      ? { ...entry, addresses: [address], amount: gained }
      : { ...entry, addresses: [address], amount: gained - spent, fee: null, uncertainty: 'Net change of the address, including the network fee and change' }
  }
}
