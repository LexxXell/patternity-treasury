import { useState } from 'react'
import { formatCredits, formatDash, parseDash } from '../../../shared/money'
import type { RecordData } from '../../../shared/types'
import { Badge, Card, Copy, Field, FormModal, Notice, PasswordField, PasswordModal, ProjectSelect, Result } from '../components'
import { ago, call, formatTime, projectName, useAction, useTreasury } from '../lib'

type Dialog = 'register' | 'topUp' | 'find' | 'contract' | 'registerContract' | 'synchronize' | null

const LOCK_STATUS = { signed: 'Signed, not sent', broadcast: 'Waiting for the network lock', proved: 'Locked, not credited yet', done: 'Done' }

export function Platform (props: { onUnlock: () => void }) {
  const view = useTreasury()
  const action = useAction()
  const { platform } = view
  const [dialog, setDialog] = useState<Dialog>(null)
  const [resuming, setResuming] = useState<string | null>(null)
  const conflicts = platform.pending.filter(item => item.conflict != null)
  const locks = view.assetLocks.filter(lock => lock.status !== 'done')
  const ready = platform.identityId != null && platform.contractId != null
  const publishable = platform.pending.length - conflicts.length

  return (
    <>
      <Notice tone='info'>Names, labels, notes and proposals are encrypted on this computer before publishing. The number of records, their approximate size and the time of every change stay public.</Notice>
      <Card title='Synchronization' actions={
        <>
          <button disabled={action.busy || !ready} onClick={() => { void action.run(async () => await call('platform.pull', null)) }}>Load from Platform</button>
          {view.platformUnlocked
            ? <button className='primary' disabled={action.busy || !ready || publishable === 0 || !view.recovery.complete} onClick={() => setDialog('synchronize')}>{action.busy ? 'Working…' : 'Synchronize'}</button>
            : <button className='primary' disabled={!ready} onClick={props.onUnlock}>Unlock to synchronize</button>}
        </>
      }>
        <dl>
          <dt>Last published</dt><dd>{ago(platform.lastSync)}</dd>
          <dt>Last loaded</dt><dd>{ago(platform.lastPull)}</dd>
          <dt>Waiting</dt><dd>{platform.pending.length === 0 ? 'Nothing' : `${platform.pending.length} change(s), about ${formatCredits(platform.estimatedFee)} DASH in credits`}</dd>
          {platform.lastResult != null && <><dt>Last result</dt><dd>{platform.lastResult}</dd></>}
        </dl>
        {platform.lastError != null && <Notice tone='bad'>{platform.lastError}</Notice>}
        <Result action={action} />
        {platform.pending.length > 0 && (
          <table>
            <thead><tr><th>Change</th><th>Kind</th><th>Action</th></tr></thead>
            <tbody>{platform.pending.map(item => <tr key={item.id}><td>{item.title}</td><td>{item.kind}</td><td>{item.conflict != null ? <Badge tone='bad'>Conflict</Badge> : item.action}</td></tr>)}</tbody>
          </table>
        )}
      </Card>
      {conflicts.map(item => (
        <Card key={item.id} title={`Conflict: ${item.title}`}>
          <p className='muted'>The record was changed on this computer and in another installation. Choose the version to keep.</p>
          <div className='grid-2'>
            <Version title='This computer' data={item.conflict?.local} other={item.conflict?.remote} onChoose={() => { void action.run(async () => { await call('record.resolve', { id: item.id, choice: 'local' }) }) }} />
            <Version title='Platform' data={item.conflict?.remote} other={item.conflict?.local} onChoose={() => { void action.run(async () => { await call('record.resolve', { id: item.id, choice: 'remote' }) }) }} />
          </div>
        </Card>
      ))}
      {locks.map(lock => (
        <Card key={lock.id} title={`${lock.kind === 'register' ? 'Unfinished identity registration' : 'Unfinished top up'}${lock.projectId != null ? ` of ${projectName(view, lock.projectId)}` : ''}`}>
          <p>{formatDash(lock.amount)} DASH · {LOCK_STATUS[lock.status]} · {formatTime(lock.createdAt)}</p>
          {lock.error != null && <Notice tone='warn'>{lock.error}</Notice>}
          <div className='row'>
            <button className='primary' onClick={() => setResuming(lock.id)}>Continue</button>
            {lock.status === 'signed' && <button className='danger' onClick={() => { void action.run(async () => { await call('platform.discardLock', { id: lock.id }) }) }}>Discard</button>}
          </div>
        </Card>
      ))}
      <div className='grid-2'>
        <Card title='Identity' actions={platform.identityId != null && <button disabled={locks.length > 0} onClick={() => setDialog('topUp')}>Top up credits</button>}>
          {platform.identityId != null
            ? (
              <dl>
                <dt>Identifier</dt><dd className='mono wrap'>{platform.identityId} <Copy value={platform.identityId} /></dd>
                <dt>Index in the wallet</dt><dd>{platform.identityIndex}</dd>
                <dt>Credits</dt><dd>{platform.credits != null ? `${formatCredits(platform.credits)} DASH` : 'Not loaded'}</dd>
              </dl>
              )
            : (
              <div className='stack'>
                <p className='muted'>An identity owns the published metadata and pays for it with credits. It is derived from the same recovery phrase.</p>
                <div className='row'><button onClick={() => setDialog('find')}>Find existing</button><button className='primary' disabled={!view.recovery.complete || locks.length > 0} onClick={() => setDialog('register')}>Create identity</button></div>
              </div>
              )}
        </Card>
        <Card title='Data Contract'>
          {platform.contractId != null
            ? <dl><dt>Identifier</dt><dd className='mono wrap'>{platform.contractId} <Copy value={platform.contractId} /></dd><dt>Schema version</dt><dd>1</dd></dl>
            : (
              <div className='stack'>
                <p className='muted'>No contract is published for {view.network} in this version. Enter an existing one or register it once for all organizations.</p>
                <div className='row'><button onClick={() => setDialog('contract')}>Use existing</button><button disabled={platform.identityId == null} onClick={() => setDialog('registerContract')}>Register…</button></div>
              </div>
              )}
        </Card>
      </div>
      {dialog === 'synchronize' && (
        <FormModal title='Publish changes' submit='Publish' onClose={() => setDialog(null)} onSubmit={async () => { await call('platform.synchronize', null) }}>
          <p>{publishable} change(s) will be published, one transition each. Estimated price {formatCredits(platform.estimatedFee)} DASH, the network charges the exact amount from the credits of the identity ({platform.credits != null ? formatCredits(platform.credits) : 'unknown'} DASH).</p>
          {view.network === 'mainnet' && <Notice tone='warn'>Mainnet: this spends real credits.</Notice>}
        </FormModal>
      )}
      {(dialog === 'register' || dialog === 'topUp') && <FundingModal kind={dialog} onClose={() => setDialog(null)} />}
      {dialog === 'find' && (
        <PasswordModal title='Find an existing identity' submit='Search' text='Derives the identity keys and looks for them on Platform. Nothing is spent.' onClose={() => setDialog(null)}
          onSubmit={async password => {
            const found = await call('platform.discover', { password })

            if (found.length === 0) {
              throw new Error('Platform answered: this recovery phrase has no identity')
            }

            // Later indexes may belong to the names of the projects
            if (!found.some(({ hasTreasury }) => hasTreasury)) {
              await call('platform.selectIdentity', { identityId: found[0].identityId, password })
            }
          }} />
      )}
      {resuming != null && <PasswordModal title='Continue the operation' submit='Continue' text='Uses the same funding transaction, no additional DASH is spent.' onClose={() => setResuming(null)} onSubmit={async password => { await call('platform.resumeLock', { id: resuming, password }) }} />}
      {dialog === 'contract' && <ContractModal onClose={() => setDialog(null)} />}
      {dialog === 'registerContract' && <RegisterContractModal onClose={() => setDialog(null)} />}
    </>
  )
}

function Version (props: { title: string, data?: RecordData, other?: RecordData, onChoose: () => void }) {
  const other = props.other as unknown as Record<string, unknown> | undefined

  return (
    <div className='stack'>
      <strong>{props.title}</strong>
      <dl>{Object.entries(props.data ?? {}).filter(([key, value]) => value !== other?.[key]).map(([key, value]) => <div key={key}><dt>{key}</dt><dd className='wrap'>{String(value)}</dd></div>)}</dl>
      <button onClick={props.onChoose}>Keep this version</button>
    </div>
  )
}

function FundingModal (props: { kind: 'register' | 'topUp', onClose: () => void }) {
  const view = useTreasury()
  const [projectId, setProjectId] = useState<string | null>(null)
  const [amount, setAmount] = useState(props.kind === 'register' ? '0.05' : '0.02')
  const [password, setPassword] = useState('')
  const register = props.kind === 'register'

  return (
    <FormModal title={register ? 'Create identity' : 'Top up credits'} submit={register ? 'Create identity' : 'Top up'} onClose={props.onClose}
      onSubmit={async () => { await call(register ? 'platform.register' : 'platform.topUp', { password, amount: parseDash(amount), source: { projectIds: [projectId], addressIds: [] } }) }}>
      <p>DASH is converted to Platform credits, which pay for publishing. A record costs about 0.0004 DASH. The conversion takes up to a few minutes.</p>
      {view.network === 'mainnet' && <Notice tone='warn'>Mainnet: this spends real DASH.</Notice>}
      <ProjectSelect label='Pay from' value={projectId} onChange={setProjectId} />
      <Field label='Amount, DASH'><input inputMode='decimal' value={amount} onChange={event => setAmount(event.target.value)} /></Field>
      <PasswordField value={password} onChange={setPassword} />
    </FormModal>
  )
}

function ContractModal (props: { onClose: () => void }) {
  const [contractId, setContractId] = useState('')

  return (
    <FormModal title='Use an existing Data Contract' submit='Check and use' onClose={props.onClose} onSubmit={async () => { await call('platform.setContract', { contractId }) }}>
      <p>The contract must exist on this network and have the schema of this application.</p>
      <Field label='Contract identifier'><input className='mono' autoFocus value={contractId} onChange={event => setContractId(event.target.value)} /></Field>
    </FormModal>
  )
}

function RegisterContractModal (props: { onClose: () => void }) {
  const view = useTreasury()
  const [confirmation, setConfirmation] = useState('')

  return (
    <FormModal title='Register the Data Contract' submit='Register' danger onClose={props.onClose} onSubmit={async () => { await call('platform.registerContract', { confirmation }) }}>
      <Notice tone='warn'>One contract serves every organization, so it has to be registered only once per network. It costs about 0.161 DASH in credits and can not be deleted. {view.platformUnlocked ? '' : 'Unlock Platform signing first.'}</Notice>
      <Field label={`Type “${view.network}” to confirm`}><input autoFocus value={confirmation} onChange={event => setConfirmation(event.target.value)} /></Field>
    </FormModal>
  )
}

