import { useState } from 'react'
import { FUNDING_TYPES, type FundingType } from '../../../shared/funding'
import { ScopeSelect } from '../components'
import { FundingModal, FundingTable } from '../FundingSources'
import { Icon } from '../icons'
import { useTreasury } from '../lib'

export function Funding () {
  const view = useTreasury()
  const [scope, setScope] = useState('all')
  const [type, setType] = useState<FundingType | ''>('')
  const [archived, setArchived] = useState(false)
  const [creating, setCreating] = useState(false)
  const listed = view.fundingSources.filter(source => archived || !source.archived)
  const sources = listed.filter(source => (scope === 'all' || (source.projectId ?? '') === scope) && (type === '' || source.type === type))

  return (
    <>
      <div className='toolbar'>
        <ScopeSelect value={scope} onChange={setScope} />
        <select aria-label='Type' value={type} onChange={event => setType(event.target.value as FundingType | '')}>
          <option value=''>All types</option>{Object.entries(FUNDING_TYPES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
        {view.fundingSources.some(source => source.archived) && <label className='check'><input type='checkbox' checked={archived} onChange={event => setArchived(event.target.checked)} />Archived</label>}
        <span className='grow' />
        {!view.readOnly && <button disabled={!view.recovery.complete} onClick={() => setCreating(true)}><Icon name='plus' size={15} />New source</button>}
      </div>
      <FundingTable withProject sources={sources} empty={listed.length > 0 ? 'No source matches these filters.' : undefined} />
      {creating && <FundingModal projectId={scope === 'all' || scope === '' ? null : scope} onClose={() => setCreating(false)} />}
    </>
  )
}
