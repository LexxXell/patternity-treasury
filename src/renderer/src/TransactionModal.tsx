import { useState } from 'react'
import { formatDash } from '../../shared/money'
import type { LedgerEntry } from '../../shared/types'
import { CategoryInput, Confirmations, Copy, entryTitle, Field, Modal, Money, Notice, OpenLink, Result, signedAmount } from './components'
import { call, formatTime, projectName, useAction, useTreasury } from './lib'

export function TransactionModal (props: { entry: LedgerEntry, onClose: () => void }) {
  const view = useTreasury()
  const action = useAction()
  const { entry } = props
  const [note, setNote] = useState(entry.note)
  const [category, setCategory] = useState(entry.category)
  const changed = note !== entry.note || category !== entry.category
  const save = async (): Promise<void> => {
    if (await action.run(async () => { await call('txNote.save', { txid: entry.txid, note, category, projectId: null }) })) {
      props.onClose()
    }
  }

  return (
    <Modal title={entryTitle(entry)} name='Transaction' kind='drawer' onClose={props.onClose} onSubmit={() => { void save() }} footer={changed ? <><button type='button' className='ghost' onClick={props.onClose}>Discard</button><button className='primary' disabled={action.busy}>Save note</button></> : undefined}>
      <div className='row'><span className='amount'><Money value={signedAmount(entry)} sign={entry.direction !== 'internal'} className={entry.direction} /><small>DASH</small></span></div>
      <dl className='facts'>
        <dt>Status</dt><dd className='row tight'><Confirmations entry={entry} />{entry.height != null && <span className='muted fine'>block {entry.height}</span>}</dd>
        <dt>Date</dt><dd>{entry.time != null ? formatTime(entry.time) : 'Waiting for the network'}</dd>
        <dt>Project</dt><dd>{entry.projectIds.map(id => projectName(view, id)).join(', ')}</dd>
        <dt>Network fee</dt><dd className='money'>{entry.fee != null ? `${formatDash(entry.fee)} DASH` : <span className='muted'>{entry.direction === 'incoming' ? 'Paid by the sender' : 'Not known'}</span>}</dd>
        <dt>Your addresses</dt><dd>{entry.addresses.map(address => <div key={address} className='mono wrap'>{address}</div>)}</dd>
        <dt>Transaction</dt><dd><span className='mono wrap'>{entry.txid}</span><div className='row' style={{ marginTop: 6 }}><Copy value={entry.txid} label='Copy' /><OpenLink kind='transaction' value={entry.txid}>Open in explorer</OpenLink></div></dd>
      </dl>
      {entry.dust && <Notice tone='info'>Dust: a tiny payment from a stranger, usually sent to see which addresses belong together. It is never spent and not counted in the balance. The limit is in Settings, Security.</Notice>}
      {entry.uncertainty != null && <Notice tone='warn'>{entry.uncertainty}</Notice>}
      <CategoryInput value={category} onChange={setCategory} />
      <Field label='Note' hint='Encrypted, published with the next synchronization'>
        <textarea rows={3} maxLength={2000} value={note} onChange={event => setNote(event.target.value)} />
      </Field>
      <Result action={action} />
    </Modal>
  )
}
