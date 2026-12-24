import { useState } from 'react'
import { Card, Field, FormModal, Notice, PasswordField, Result } from './components'
import { call, useAction, useTreasury } from './lib'

/** Shown until it is known what Platform holds for the restored phrase */
export function RecoveryPanel () {
  const view = useTreasury()
  const action = useAction()
  const [password, setPassword] = useState('')
  const [contractId, setContractId] = useState(view.platform.contractId ?? '')
  const [found, setFound] = useState<Array<{ identityId: string, index: number, hasTreasury: boolean }>>([])
  const [confirming, setConfirming] = useState(false)
  const [name, setName] = useState('')

  const discover = async (): Promise<void> => {
    await action.run(async () => {
      if (contractId !== '' && contractId !== view.platform.contractId) {
        await call('platform.setContract', { contractId })
      }

      setFound(await call('platform.discover', { password }))
      await call('core.refresh', null)
    })
  }

  return (
    <Card title='Finish the recovery'>
      <div className='stack'>
        <Notice tone='warn'>{view.recovery.message}. Projects and addresses can not be changed until the published metadata is found.</Notice>
        <form className='stack' onSubmit={event => { event.preventDefault(); void discover() }}>
          <PasswordField value={password} onChange={setPassword} hint='Needed to derive the identity keys that are searched on Platform' />
          <Field label='Data Contract' hint={view.platform.contractId == null ? 'This version knows no contract for this network. Take the id from the recovery descriptor' : 'Known to this version of the application'}>
            <input className='mono' value={contractId} onChange={event => setContractId(event.target.value.trim())} />
          </Field>
          {found.length > 0 && found.map(candidate => (
            <div className='row' key={candidate.identityId}>
              <span className='mono'>#{candidate.index} {candidate.identityId}</span> {candidate.hasTreasury ? 'has a treasury' : 'no treasury'}
              <button type='button' onClick={() => { void action.run(async () => { await call('platform.selectIdentity', { identityId: candidate.identityId, password }) }) }}>Use</button>
            </div>
          ))}
          <Result action={action} />
          <div className='row end'>
            <button type='button' className='ghost' onClick={() => setConfirming(true)}>Start with empty metadata…</button>
            <button className='primary' disabled={action.busy || password === ''}>{action.busy ? 'Searching…' : 'Find on Platform'}</button>
          </div>
        </form>
      </div>
      {confirming && (
        <FormModal title='Start with empty metadata' submit='Start empty' danger onClose={() => setConfirming(false)} onSubmit={async () => { await call('platform.startEmpty', { name }) }}>
          <p>Do this only when the treasury was never published. Funds are found from the chain in any case, but project names, labels and proposals of an existing treasury may come into conflict later.</p>
          <Field label='Treasury name'><input value={name} maxLength={100} autoFocus onChange={event => setName(event.target.value)} /></Field>
        </FormModal>
      )}
    </Card>
  )
}
