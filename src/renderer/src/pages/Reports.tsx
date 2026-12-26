import { useState } from 'react'
import type { Report } from '../../../shared/api'
import { Card, Result, ScopeSelect } from '../components'
import { saveReport } from '../ExportButtons'
import { Icon } from '../icons'
import { useAction } from '../lib'

const GROUPS: Array<{ title: string, reports: Array<[Report, string, string]> }> = [
  {
    title: 'Money',
    reports: [
      ['balances', 'Balances', 'What every project holds, received, sent and paid in fees'],
      ['transactions', 'Transactions', 'The whole history with notes, categories and recipients'],
      ['incoming', 'Incoming payments', 'Everything that came from outside, with its kind of funding'],
      ['expenses', 'Expenses', 'Everything that was paid to somebody else']
    ]
  },
  {
    title: 'Funding',
    reports: [
      ['funding', 'Funding sources', 'Grants, proposals, investors and clients, with what they brought'],
      ['dao', 'Dash DAO payments', 'Payments of the Dash network for proposals']
    ]
  },
  {
    title: 'Structure',
    reports: [
      ['projects', 'Projects', 'Names, websites and descriptions'],
      ['addresses', 'Addresses', 'Labels, purposes and balances']
    ]
  }
]

export function Reports () {
  const action = useAction()
  const [scope, setScope] = useState('all')

  return (
    <>
      <div className='toolbar'>
        <ScopeSelect value={scope} onChange={setScope} all='Whole organization' />
        <span className='muted fine'>CSV files for a spreadsheet. They are not encrypted and hold no keys.</span>
      </div>
      <Result action={action} />
      {GROUPS.map(({ title, reports }) => (
        <Card key={title} title={title}>
          <div>
            {reports.map(([report, name, text]) => (
              <div className='setting' key={report}>
                <div><strong>{name}</strong><p>{text}</p></div>
                <button aria-label={`Save ${name}`} disabled={action.busy} onClick={() => { void saveReport(action, report, scope === 'all' ? {} : { projectId: scope === '' ? null : scope }) }}><Icon name='download' size={15} />CSV</button>
              </div>
            ))}
          </div>
        </Card>
      ))}
    </>
  )
}
