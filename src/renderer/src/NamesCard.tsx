import { useEffect, useState } from 'react'
import { isContested, isValidLabel } from '../../shared/dpns'
import { formatCredits, formatDash } from '../../shared/money'
import type { NameCheck, NameRequest, ProjectView } from '../../shared/types'
import { Badge, Copy, Empty, Field, Modal, Notice, ProjectSelect, Result, SecretField, type Tone } from './components'
import { Icon } from './icons'
import { ago, call, plural, short, useAction, useTreasury } from './lib'

const STATUS: Record<NameRequest['status'], { text: string, tone: Tone }> = {
  registering: { text: 'Not finished', tone: 'warn' },
  voting: { text: 'Vote in progress', tone: 'info' },
  lost: { text: 'Given to somebody else', tone: 'bad' },
  locked: { text: 'Locked by the vote', tone: 'bad' }
}

export function Names (props: { project: ProjectView }) {
  const view = useTreasury()
  const action = useAction()
  const { id, dpns } = props.project
  const [label, setLabel] = useState<string | null>(null)
  const { run } = action
  const identityId = dpns?.identityId
  const register = <button className='small' disabled={!view.recovery.complete || view.core.lastSync == null} onClick={() => setLabel('')}>Register name</button>

  useEffect(() => {
    if (identityId != null) {
      void run(async () => { await call('name.refresh', { projectId: id }) })
    }
  }, [id, identityId, run])

  return (
    <section className='card'>
      {dpns == null || (dpns.names.length === 0 && dpns.requests.length === 0)
        ? <Empty title='No names yet' action={register}>A name like project.dash points to a public identity of this project on Dash Platform. It is not a payment address.</Empty>
        : (
          <>
            <header className='card-head'><h2>Names of the project</h2><div className='row'><button className='square' aria-label='Refresh names' disabled={action.busy} onClick={() => { void run(async () => { await call('name.refresh', { projectId: id }) }) }}><Icon name='refresh' className={action.busy ? 'spin' : ''} /></button>{register}</div></header>
            <table>
              <tbody>
                {dpns.names.map(name => <tr key={name}><td><span className='row tight'><strong>{name}.dash</strong><Copy value={`${name}.dash`} /></span></td><td className='right'><Badge tone='good'>Registered</Badge></td></tr>)}
                {dpns.requests.map(request => (
                  <tr key={request.label}>
                    <td><strong>{request.label}.dash</strong>{request.status === 'voting' && <small>{plural(request.votes, 'vote')} for this project, {request.lockVotes} to lock the name, {plural(request.contenders, 'contender')}</small>}</td>
                    <td className='right'><span className='row end'><Badge tone={STATUS[request.status].tone}>{STATUS[request.status].text}</Badge>{request.status === 'registering' && <button className='small' onClick={() => setLabel(request.label)}>Continue</button>}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
          )}
      {dpns != null && <p className='muted fine row tight'>Identity <span className='mono' title={dpns.identityId}>{short(dpns.identityId)}</span><Copy value={dpns.identityId} />· {dpns.credits != null ? `${formatCredits(dpns.credits).slice(0, -5)} DASH in credits` : 'credits not loaded'} · checked {ago(dpns.checkedAt)}</p>}
      <Result action={action} />
      {label != null && <RegisterNameModal project={props.project} label={label} onClose={() => setLabel(null)} />}
    </section>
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
  const contested = isValidLabel(name) && isContested(name)
  const available = check != null && check.problem == null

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
    return <Modal title='Name requested' onClose={props.onClose} footer={<button type='button' className='primary' onClick={props.onClose}>Done</button>}><Result action={action} /></Modal>
  }

  return (
    <Modal title='Register a name' name={`Register a name for ${project.name}`} onClose={props.onClose} onSubmit={() => { void (available ? register() : verify()) }} footer={
      <>
        <button type='button' className='ghost' onClick={props.onClose}>Cancel</button>
        {available
          ? <button className='primary' disabled={action.busy || password === ''}>{action.busy ? 'Registering, up to a few minutes…' : 'Register'}</button>
          : <button className='primary' disabled={action.busy || !isValidLabel(name)}>{action.busy ? 'Checking…' : 'Check'}</button>}
      </>
    }>
      <Field label='Name' tone={check?.problem != null ? 'bad' : available ? 'good' : undefined} hint={check?.problem ?? (check != null ? `Available. The network reads it as ${check.normalized}.dash${check.contenders > 0 ? `, ${plural(check.contenders, 'contender')} in the vote` : ''}` : '3 to 63 letters, digits or hyphens')}>
        <span className='with-unit'><input value={label} autoFocus disabled={action.busy} maxLength={68} spellCheck={false} onChange={event => { setLabel(event.target.value); setCheck(null); action.clear() }} /><span>.dash</span></span>
      </Field>
      {contested && <Notice tone='warn'>Contested name: it costs 0.1 DASH more and the masternodes vote on who gets it, about two weeks on mainnet. The fee is not returned. Any digit from 2 to 9 makes a name ordinary.</Notice>}
      {available && (
        <>
          <dl className='facts'><dt>To pay</dt><dd>{check.funding > 0n ? <><strong className='money'>{formatDash(check.funding)} DASH</strong><div className='muted fine'>Plus the network fee. What is left stays as credits of the project</div></> : 'Nothing, the credits of the project are enough'}</dd></dl>
          {check.funding > 0n && <ProjectSelect label='Pay from' balances value={payFrom} onChange={setPayFrom} />}
          <Notice tone={view.network === 'mainnet' ? 'warn' : 'info'}>{view.network === 'mainnet' && 'This spends real DASH. '}The name, the identity and the coins that paid for it are public forever.</Notice>
          <SecretField value={password} onChange={setPassword} spend={check.funding} />
        </>
      )}
      <Result action={action} />
    </Modal>
  )
}
