import { useState } from 'react'
import { Badge, Card, Field, FormModal, Notice, PasswordField, Result } from './components'
import { Icon } from './icons'
import { call, useAction, useTreasury } from './lib'

/** Shown until it is known what Platform holds for the restored phrase */
export function RecoveryPanel (props: { searching: boolean }) {
  const view = useTreasury()
  const action = useAction()
  const [password, setPassword] = useState('')
  const [contractId, setContractId] = useState(view.platform.contractId ?? '')
  const [found, setFound] = useState<Array<{ identityId: string, index: number, hasTreasury: boolean }>>([])
  const [confirming, setConfirming] = useState(false)
  const [name, setName] = useState('')

  if (props.searching) {
    return <Card title={<span className='row'><Icon name='refresh' className='spin' />Looking for your projects on Platform</span>}><p className='soft'>The keys are restored. Identities, records and balances are loaded now, usually in less than a minute.</p></Card>
  }

  const discover = async (): Promise<void> => {
    await action.run(async () => {
      if (contractId !== '' && contractId !== view.platform.contractId) {
        await call('platform.setContract', { contractId })
      }

      setFound(await call('platform.discover', { password }))
      await call('core.refresh', null)
    })
  }
  const contract = (
    <Field label='Data Contract' hint={view.platform.contractId == null ? 'This version knows no contract for this network. Take the id from the recovery descriptor' : 'Known to this version, change it only if you published your own'}>
      <input className='mono' value={contractId} onChange={event => setContractId(event.target.value.trim())} />
    </Field>
  )

  return (
    <Card title='Finish the recovery'>
      <form className='stack' onSubmit={event => { event.preventDefault(); void discover() }}>
        <Notice tone='warn'>{view.recovery.message}. Until then projects and addresses can not be changed. Funds are found from the chain in any case.</Notice>
        <PasswordField value={password} onChange={setPassword} hint='Derives the keys that are looked for on Platform' />
        {view.platform.contractId == null ? contract : <details><summary>Data Contract</summary>{contract}</details>}
        {found.map(candidate => (
          <div className='spread' key={candidate.identityId}>
            <span className='row'><span className='mono wrap'>{candidate.identityId}</span><Badge tone={candidate.hasTreasury ? 'good' : undefined}>{candidate.hasTreasury ? 'Has a treasury' : 'No treasury'}</Badge></span>
            <button type='button' className='small' disabled={action.busy} onClick={() => { void action.run(async () => { await call('platform.selectIdentity', { identityId: candidate.identityId, password }) }) }}>Use</button>
          </div>
        ))}
        <Result action={action} />
        <div className='row end'>
          <button type='button' className='ghost' onClick={() => setConfirming(true)}>It was never published…</button>
          <button className='primary' disabled={action.busy || password === ''}>{action.busy ? 'Searching…' : 'Find on Platform'}</button>
        </div>
      </form>
      {confirming && (
        <FormModal title='Start with empty records' submit='Start empty' danger disabled={name.trim() === ''} onClose={() => setConfirming(false)} onSubmit={async () => { await call('platform.startEmpty', { name }) }}>
          <p className='soft'>Do this only when the treasury was never published. Funds are found in any case, but names, labels and proposals of an existing treasury may come into conflict later.</p>
          <Field label='Treasury name'><input value={name} maxLength={100} autoFocus onChange={event => setName(event.target.value)} /></Field>
        </FormModal>
      )}
    </Card>
  )
}
