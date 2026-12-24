import { useState } from 'react'
import { CATEGORIES } from '../../shared/constants'
import { formatDash } from '../../shared/money'
import type { LedgerEntry } from '../../shared/types'
import { Confirmations, Copy, Field, FormModal, Money, Notice, OpenLink, signedAmount } from './components'
import { call, formatTime, projectName, useTreasury } from './lib'

export function TransactionModal (props: { entry: LedgerEntry, onClose: () => void }) {
  const view = useTreasury()
  const { entry } = props
  const [note, setNote] = useState(entry.note)
  const [category, setCategory] = useState(entry.category)

  return (
    <FormModal title='Transaction' submit='Save note' onClose={props.onClose} onSubmit={async () => { await call('txNote.save', { txid: entry.txid, note, category, projectId: null }) }}>
      <dl>
        <dt>Amount</dt><dd><Money value={signedAmount(entry)} sign /> DASH</dd>
        <dt>Network fee</dt><dd>{entry.fee != null ? `${formatDash(entry.fee)} DASH` : 'Not paid by this wallet, or not known'}</dd>
        <dt>Date</dt><dd>{entry.time != null ? formatTime(entry.time) : 'Pending'}</dd>
        <dt>Status</dt><dd><Confirmations entry={entry} /> {entry.height != null && <span className='muted'>block {entry.height}, {entry.confirmations} confirmations</span>}</dd>
        <dt>Projects</dt><dd>{entry.projectIds.map(id => projectName(view, id)).join(', ')}</dd>
        <dt>Addresses</dt><dd className='mono'>{entry.addresses.map(address => <div key={address}>{address}</div>)}</dd>
        <dt>Transaction</dt><dd className='mono wrap'>{entry.txid}<div className='row'><Copy value={entry.txid} /><OpenLink kind='transaction' value={entry.txid}>Open in explorer</OpenLink></div></dd>
      </dl>
      {entry.uncertainty != null && <Notice tone='warn'>{entry.uncertainty}</Notice>}
      <Field label='Category'>
        <input list='categories' value={category} maxLength={100} onChange={event => setCategory(event.target.value)} />
        <datalist id='categories'>{CATEGORIES.map(item => <option key={item} value={item} />)}</datalist>
      </Field>
      <Field label='Note' hint='Encrypted, published with the next synchronization'>
        <textarea rows={3} maxLength={2000} value={note} onChange={event => setNote(event.target.value)} />
      </Field>
    </FormModal>
  )
}
