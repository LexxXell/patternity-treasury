import { useEffect, useState } from 'react'
import { formatCredits, formatDash, parseDash } from '../../../shared/money'
import type { RecordData } from '../../../shared/types'
import { DiscardButton } from '../DiscardButton'
import { Badge, Card, Copy, Field, FormModal, Notice, PasswordModal, ProjectSelect, Result, SecretField } from '../components'
import { ago, call, formatTime, plural, projectName, readAmount, short, useAction, useTreasury } from '../lib'

type Dialog = 'register' | 'topUp' | 'find' | 'contract' | 'registerContract' | 'synchronize' | null

const KINDS = { treasury: 'Treasury', project: 'Project', address: 'Address', proposal: 'Funding source', txNote: 'Note of a transaction', contact: 'Contact' }
/** Measured on testnet, see docs/ARCHITECTURE.md */
const RECORD_CREDITS = 40_000_000n
const LOCK_STATUS = { signed: 'Signed, not sent', broadcast: 'Waiting for the network lock', proved: 'Locked, not credited yet', done: 'Done', discarded: 'Discarded' }

/** Shows the block with the next step to a user who came from the status in the side bar */
function point (): void {
  const block = document.querySelector('.main .needs')
  block?.scrollIntoView({ block: 'nearest' })

  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
    block?.animate([{ boxShadow: '0 0 0 0 rgba(245, 194, 107, .55)' }, { boxShadow: '0 0 0 12px rgba(245, 194, 107, 0)' }], { duration: 900, iterations: 2, easing: 'ease-out' })
  }
}

export function Platform (props: { pointedAt: number }) {
  const view = useTreasury()
  const action = useAction()
  const { platform } = view
  const [dialog, setDialog] = useState<Dialog>(null)
  const [resuming, setResuming] = useState<string | null>(null)
  const conflicts = platform.pending.filter(item => item.conflict != null)
  const locks = view.assetLocks.filter(lock => lock.status !== 'done' && lock.status !== 'discarded')
  const ready = platform.identityId != null && platform.contractId != null
  // The one block where the user can go on: a conflict first, then the identity that publishing needs
  const next = conflicts.length > 0 ? 'conflict' : platform.pending.length > 0 && platform.identityId == null ? 'identity' : platform.pending.length > 0 || platform.unread > 0 ? 'publish' : null
  const publishable = platform.pending.length - conflicts.length
  const incomplete = platform.unread > 0 && platform.pending.length === 0 && platform.initialized
  const title = platform.pending.length > 0
    ? plural(platform.pending.length, 'unpublished change')
    : incomplete ? 'Records incomplete' : platform.initialized ? 'Everything is published' : 'Nothing is published yet'
  const recovery = platform.pending.length > 0
    ? 'Until they are published, the recovery phrase alone does not bring them back.'
    : incomplete
      ? 'Some records could not be read. Keep your backups until you can load and verify all projects, labels, notes and funding sources.'
      : platform.initialized ? 'The recovery phrase alone brings back all projects, labels, notes and funding sources.' : 'Projects, labels, notes and funding sources are kept only on this computer.'

  useEffect(() => {
    if (props.pointedAt === 0) {
      return
    }

    // A new page is scrolled to its top first
    const frame = requestAnimationFrame(point)

    return () => cancelAnimationFrame(frame)
  }, [props.pointedAt])

  return (
    <>
      <Card className={next === 'publish' ? 'needs' : ''} title={title} actions={
        <>
          <button disabled={action.busy || !ready} onClick={() => { void action.run(async () => await call('platform.pull', null)) }}>{action.busy ? 'Loading…' : 'Load changes'}</button>
          <button className='primary' disabled={action.busy || !ready || publishable === 0 || !view.recovery.complete} onClick={() => setDialog('synchronize')}>Publish</button>
        </>
      }>
        <p className='soft'>{recovery} They are encrypted here before publishing. The number of records, their approximate size and the time of every change stay public.</p>
        {!ready && platform.pending.length > 0 && <Notice tone='info'>{platform.identityId == null ? 'Create an identity below, it is needed for publishing.' : `No Data Contract is known for ${view.network}, publishing is not possible yet.`}</Notice>}
        {platform.pending.length > 0 && (
          <table>
            <tbody>{platform.pending.map(item => <tr key={item.id}><td><strong>{item.title}</strong><small>{KINDS[item.kind]}</small></td><td className='right'>{item.conflict != null ? <Badge tone='bad'>Conflict</Badge> : <Badge>{item.action === 'create' ? 'New' : 'Changed'}</Badge>}</td></tr>)}</tbody>
          </table>
        )}
        {platform.lastError != null && <Notice tone='bad'>{platform.lastError}</Notice>}
        <Result action={action} />
        <p className='muted fine'>{[platform.lastSync != null && `Published ${ago(platform.lastSync)}`, platform.lastPull != null && `Loaded ${ago(platform.lastPull)}`, platform.lastResult].filter(Boolean).join(' · ')}</p>
      </Card>
      {conflicts.map(item => (
        <Card key={item.id} className='needs' title={`Conflict: ${item.title}`}>
          <p className='muted'>The record was changed on this computer and in another installation. Choose the version to keep.{(item.kind === 'project' || item.kind === 'address') && ' What belongs to it is published only after that, and stays with the version you keep: check its addresses and funding sources afterwards.'}</p>
          <div className='grid-2'>
            <Version title='This computer' data={item.conflict?.local} other={item.conflict?.remote} onChoose={() => { void action.run(async () => { await call('record.resolve', { id: item.id, choice: 'local' }) }) }} />
            <Version title='Platform' data={item.conflict?.remote} other={item.conflict?.local} onChoose={() => { void action.run(async () => { await call('record.resolve', { id: item.id, choice: 'remote' }) }) }} />
          </div>
        </Card>
      ))}
      {locks.map(lock => (
        <Card key={lock.id} title={`${lock.kind === 'register' ? 'Unfinished identity registration' : 'Unfinished top up'}${lock.projectId != null ? ` of ${projectName(view, lock.projectId)}` : ''}`}>
          <p className='soft'>{formatDash(lock.amount)} DASH · {LOCK_STATUS[lock.status]} · {formatTime(lock.createdAt)}</p>
          {lock.error != null && <Notice tone='warn'>{lock.error}</Notice>}
          <div className='row'>
            <button className='primary' onClick={() => setResuming(lock.id)}>Continue</button>
            {lock.discardable && <DiscardButton item={lock} action={action} />}
          </div>
        </Card>
      ))}
      <div className='grid-2'>
        <Card className={next === 'identity' ? 'needs' : ''} title='Identity' actions={platform.identityId != null && <button className='small' disabled={locks.length > 0} onClick={() => setDialog('topUp')}>Top up</button>}>
          {platform.identityId != null
            ? (
              <dl className='facts'>
                <dt>Credits</dt><dd>{platform.credits != null ? <><span className='money' title={`${formatCredits(platform.credits)} DASH`}>{formatCredits(platform.credits).slice(0, -5)} DASH</span><div className='muted fine'>Enough for about {String(platform.credits / RECORD_CREDITS)} new records</div></> : 'Not loaded'}</dd>
                <dt>Identifier</dt><dd className='row tight'><span className='mono' title={platform.identityId}>{short(platform.identityId)}</span><Copy value={platform.identityId} /></dd>
                <dt>Index in the wallet</dt><dd>{platform.identityIndex}</dd>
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
            ? <dl className='facts'><dt>Identifier</dt><dd className='row tight'><span className='mono' title={platform.contractId}>{short(platform.contractId)}</span><Copy value={platform.contractId} /></dd><dt>Schema version</dt><dd>1</dd></dl>
            : (
              <div className='stack'>
                <p className='muted'>No contract is published for {view.network} in this version. Enter an existing one or register it once for all organizations.</p>
                <div className='row'><button onClick={() => setDialog('contract')}>Use existing</button><button disabled={platform.identityId == null} onClick={() => setDialog('registerContract')}>Register…</button></div>
              </div>
              )}
        </Card>
      </div>
      {dialog === 'synchronize' && (
        <PublishModal count={publishable} onClose={() => setDialog(null)} />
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

function PublishModal (props: { count: number, onClose: () => void }) {
  const view = useTreasury()
  const { platform, platformUnlocked } = view
  const [password, setPassword] = useState('')

  return (
    <FormModal title={`Publish ${plural(props.count, 'change')}`} submit='Publish' busy='Publishing…' disabled={!platformUnlocked && password === ''} onClose={props.onClose} onSubmit={async () => {
      if (!platformUnlocked) {
        await call('platform.unlock', { password })
      }

      await call('platform.synchronize', null)
    }}>
      <dl className='facts'>
        <dt>Price, about</dt><dd className='money'>{formatCredits(platform.estimatedFee).slice(0, -5)} DASH</dd>
        <dt>Credits now</dt><dd className='money'>{platform.credits != null ? `${formatCredits(platform.credits).slice(0, -5)} DASH` : 'Not loaded'}</dd>
      </dl>
      {view.network === 'mainnet' && <Notice tone='warn'>This spends real credits.</Notice>}
      {platformUnlocked ? <p className='muted fine'>Publishing is unlocked on this computer until you lock it.</p> : <SecretField value={password} onChange={setPassword} autoFocus hint='Unlocks publishing until you lock it or leave the computer. Payments are confirmed every time' />}
    </FormModal>
  )
}

function Version (props: { title: string, data?: RecordData, other?: RecordData, onChoose: () => void }) {
  const other = props.other as unknown as Record<string, unknown> | undefined

  return (
    <div className='stack'>
      <strong>{props.title}</strong>
      <dl className='facts'>{Object.entries(props.data ?? {}).filter(([key, value]) => value !== other?.[key]).map(([key, value]) => <div key={key}><dt>{key}</dt><dd className='wrap'>{String(value)}</dd></div>)}</dl>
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
      <p className='soft'>DASH is converted to Platform credits, which pay for publishing. A record costs about 0.0004 DASH. The conversion takes up to a few minutes.</p>
      {view.network === 'mainnet' && <Notice tone='warn'>Mainnet: this spends real DASH.</Notice>}
      <ProjectSelect label='Pay from' balances value={projectId} onChange={setProjectId} />
      <Field label='Amount, DASH'><input inputMode='decimal' value={amount} onChange={event => setAmount(event.target.value)} /></Field>
      <SecretField value={password} onChange={setPassword} spend={readAmount(amount) ?? 0n} />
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
      <Notice tone='warn'>One contract serves every organization, so it has to be registered only once per network. It costs about 0.161 DASH in credits and can not be deleted. {view.platformUnlocked ? '' : 'Unlock publishing first.'}</Notice>
      <Field label={`Type “${view.network}” to confirm`}><input autoFocus value={confirmation} onChange={event => setConfirmation(event.target.value)} /></Field>
    </FormModal>
  )
}

