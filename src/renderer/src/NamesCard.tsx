import { useEffect, useState } from 'react'
import { isContested, isValidLabel } from '../../shared/dpns'
import { formatCredits, formatDash } from '../../shared/money'
import type { NameCheck, NameRequest, ProjectView } from '../../shared/types'
import { Badge, Card, Copy, Field, Modal, Notice, PasswordField, ProjectSelect, Result } from './components'
import { ago, call, useAction, useTreasury } from './lib'

const STATUS: Record<NameRequest['status'], { text: string, tone: 'info' | 'warn' | 'bad' }> = {
  registering: { text: 'Not finished', tone: 'warn' },
  voting: { text: 'Vote in progress', tone: 'info' },
  lost: { text: 'Given to somebody else', tone: 'bad' },
  locked: { text: 'Locked by the vote', tone: 'bad' }
}

export function NamesCard (props: { project: ProjectView }) {
  const view = useTreasury()
  const action = useAction()
  const { id, dpns } = props.project
  const [label, setLabel] = useState<string | null>(null)
  const { run } = action
  const identityId = dpns?.identityId

  useEffect(() => {
    if (identityId != null) {
      void run(async () => { await call('name.refresh', { projectId: id }) })
    }
  }, [id, identityId, run])

  return (
    <Card title='DPNS names' actions={
      <>
        {dpns != null && <button disabled={action.busy} onClick={() => { void run(async () => { await call('name.refresh', { projectId: id }) }) }}>Refresh</button>}
        <button disabled={!view.recovery.complete || view.core.lastSync == null} onClick={() => setLabel('')}>Register name</button>
      </>
    }>
      {dpns == null || (dpns.names.length === 0 && dpns.requests.length === 0)
        ? <p className='muted'>No names. A name like project.dash points to a public identity of this project on Dash Platform, not to a payment address.</p>
        : (
          <table>
            <tbody>
              {dpns.names.map(name => <tr key={name}><td><strong>{name}.dash</strong></td><td><Badge tone='good'>Registered</Badge></td><td className='right'><Copy value={`${name}.dash`} /></td></tr>)}
              {dpns.requests.map(request => (
                <tr key={request.label}>
                  <td><strong>{request.label}.dash</strong></td>
                  <td><Badge tone={STATUS[request.status].tone}>{STATUS[request.status].text}</Badge>{request.status === 'voting' && <span className='muted'> {request.votes} vote(s) for the project, {request.lockVotes} to lock, {request.contenders} contender(s)</span>}</td>
                  <td className='right'>{request.status === 'registering' && <button className='small' onClick={() => setLabel(request.label)}>Continue</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          )}
      {dpns != null && <p className='muted'>Identity <span className='mono'>{dpns.identityId}</span> <Copy value={dpns.identityId} /> · credits {dpns.credits != null ? `${formatCredits(dpns.credits)} DASH` : 'not loaded'} · checked {ago(dpns.checkedAt)}</p>}
      <Result action={action} />
      {label != null && <RegisterNameModal project={props.project} label={label} onClose={() => setLabel(null)} />}
    </Card>
  )
}

function RegisterNameModal (props: { project: ProjectView, label: string, onClose: () => void }) {
  const view = useTreasury()
  const { project } = props
  const action = useAction()
  const [label, setLabel] = useState(props.label)
  const [check, setCheck] = useState<NameCheck | null>(null)
  const [payFrom, setPayFrom] = useState<string | null>(null)
  const [password, setPassword] = useState('')
  const [finished, setFinished] = useState(false)
  const name = label.trim().toLowerCase().replace(/\.dash$/, '')

  const verify = async (): Promise<void> => {
    await action.run(async () => {
      const result = await call('name.check', { projectId: project.id, label: name })
      // Coins of the project first, so its name is not tied to the common reserve
      setPayFrom(project.totals.balance > result.funding ? project.id : null)
      setCheck(result)
    })
  }

  const register = async (): Promise<void> => {
    const done = await action.run(async () => {
      const message = await call('name.register', { projectId: project.id, label: name, password, source: { projectIds: [payFrom], addressIds: [] } })
      void call('core.refresh', null).catch(() => {})

      return message
    })
    setFinished(done)
  }

  if (finished) {
    return <Modal title='Register a name' onClose={props.onClose}><Result action={action} /><div className='row end'><button className='primary' onClick={props.onClose}>Close</button></div></Modal>
  }

  return (
    <Modal title={`Register a name for ${project.name}`} onClose={props.onClose}>
      <form className='stack' onSubmit={event => { event.preventDefault(); void (check == null || check.problem != null ? verify() : register()) }}>
        <Field label='Name' hint='3 to 63 letters, digits or hyphens, without .dash'>
          <input value={label} autoFocus disabled={action.busy} maxLength={68} onChange={event => { setLabel(event.target.value); setCheck(null); action.clear() }} />
        </Field>
        {isValidLabel(name) && isContested(name) && (
          <Notice tone='warn'>A short name without the digits 2 to 9 is contested: it costs 0.1 DASH more and the masternodes vote on who gets it, about two weeks on mainnet. Others may ask for it as well. The fee is not returned.</Notice>
        )}
        {check?.problem != null && <Notice tone='bad'>{check.problem}</Notice>}
        {check != null && check.problem == null && (
          <>
            <dl>
              <dt>Name</dt><dd><strong>{check.label}.dash</strong> <Badge tone='good'>Available</Badge></dd>
              <dt>For the network</dt><dd className='mono'>{check.normalized}.dash</dd>
              {check.contenders > 0 && <><dt>In the vote now</dt><dd>{check.contenders} contender(s)</dd></>}
              <dt>To pay</dt><dd>{check.funding > 0n ? `${formatDash(check.funding)} DASH plus the network fee, the unused part stays as credits of the project` : 'Nothing, the credits of the project are enough'}</dd>
            </dl>
            <Notice tone='info'>Public forever: the name, the identity of the project and the coins that paid for it.</Notice>
            {view.network === 'mainnet' && <Notice tone='warn'>Mainnet: this spends real DASH.</Notice>}
            {check.funding > 0n && <ProjectSelect label='Pay from' value={payFrom} onChange={setPayFrom} />}
            <PasswordField value={password} onChange={setPassword} />
          </>
        )}
        <Result action={action} />
        <div className='row end'>
          <button type='button' className='ghost' onClick={props.onClose}>Cancel</button>
          {check == null || check.problem != null
            ? <button className='primary' disabled={action.busy || !isValidLabel(name)}>{action.busy ? 'Checking…' : 'Check'}</button>
            : <button className='primary' disabled={action.busy || password === ''}>{action.busy ? 'Registering, up to a few minutes…' : 'Register'}</button>}
        </div>
      </form>
    </Modal>
  )
}
