import type { Report, ReportScope } from '../../shared/api'
import { Menu, Result } from './components'
import { Icon } from './icons'
import { call, useAction, type Action } from './lib'

const REPORTS: Array<[Report, string]> = [
  ['projects', 'Projects'], ['addresses', 'Addresses'], ['balances', 'Balances'], ['transactions', 'Transactions'],
  ['incoming', 'Incoming payments'], ['funding', 'Funding sources'], ['dao', 'Dash DAO payments'], ['expenses', 'Expenses']
]

export async function saveReport (action: Action, report: Report, scope: ReportScope): Promise<void> {
  await action.run(async () => {
    const saved = await call('report.save', { report, scope })

    return saved != null ? `Saved to ${saved.path}` : undefined
  })
}

export function ExportButtons (props: { scope: ReportScope, only?: Report[] }) {
  const action = useAction()

  return (
    <div className='stack close'>
      <div className='row'>{REPORTS.filter(([report]) => props.only?.includes(report) ?? true).map(([report, label]) => <button type='button' key={report} disabled={action.busy} onClick={() => { void saveReport(action, report, props.scope) }}><Icon name='download' size={15} />{label}</button>)}</div>
      <Result action={action} />
    </div>
  )
}

/** The action comes from the page, because the result does not fit into a menu */
export function ExportMenu (props: { scope: ReportScope, action: Action, except?: Report[] }) {
  return (
    <Menu label='Export to CSV' disabled={props.action.busy} trigger={<><Icon name='download' size={15} />Export</>}>
      {REPORTS.filter(([report]) => props.except?.includes(report) !== true).map(([report, label]) => <button type='button' key={report} onClick={() => { void saveReport(props.action, report, props.scope) }}>{label}</button>)}
    </Menu>
  )
}
