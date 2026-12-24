import type { Report, ReportScope } from '../../shared/api'
import { Result } from './components'
import { call, useAction } from './lib'

const REPORTS: Array<[Report, string]> = [
  ['projects', 'Projects'], ['addresses', 'Addresses'], ['balances', 'Balances'], ['transactions', 'Transactions'],
  ['incoming', 'Incoming payments'], ['dao', 'DAO proposal payments'], ['expenses', 'Expenses']
]

export function ExportButtons (props: { scope: ReportScope, only?: Report[] }) {
  const action = useAction()
  const save = async (report: Report): Promise<void> => {
    await action.run(async () => {
      const saved = await call('report.save', { report, scope: props.scope })

      return saved != null ? `Saved to ${saved.path}` : undefined
    })
  }

  return (
    <div className='stack'>
      <div className='row'>{REPORTS.filter(([report]) => props.only?.includes(report) ?? true).map(([report, label]) => <button key={report} disabled={action.busy} onClick={() => { void save(report) }}>{label}</button>)}</div>
      <Result action={action} />
    </div>
  )
}
