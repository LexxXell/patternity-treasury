import { useState } from 'react'
import { formatDash } from '../../shared/money'
import type { Counterparty, LedgerEntry } from '../../shared/types'
import { ContactModal } from './ContactModal'
import { AddressChunks, AddressOwner, CategoryInput, Confirmations, Copy, entryTitle, Field, Modal, Money, Notice, OpenLink, Result, signedAmount } from './components'
import { call, formatTime, knownAddress, projectName, useAction, useTreasury } from './lib'

function Side (props: { side: Counterparty, single: boolean, onSave?: (address: string) => void }) {
  const view = useTreasury()
  const { symbol } = view.asset
  const { address, amount } = props.side
  const known = address != null ? knownAddress(view, address) : null

  return (
    <div className='side-row'>
      <div>
        {address != null ? <AddressChunks value={address} /> : 'Dash Platform or data, without an address'}
        {known != null && <div className='fine'><AddressOwner known={known} /></div>}
        {known == null && address != null && props.onSave != null && <button type='button' className='link fine' onClick={() => props.onSave?.(address)}>Save to contacts</button>}
        {!props.single && amount != null && <div className='muted fine money'>{formatDash(amount)} {symbol}</div>}
      </div>
      {address != null && <Copy value={address} />}
    </div>
  )
}

export function TransactionModal (props: { entry: LedgerEntry, onClose: () => void }) {
  const view = useTreasury()
  const { symbol } = view.asset
  const action = useAction()
  const { entry } = props
  const [saving, setSaving] = useState<string | null>(null)
  const [note, setNote] = useState(entry.note)
  const [category, setCategory] = useState(entry.category)
  const changed = note !== entry.note || category !== entry.category
  const save = async (): Promise<void> => {
    if (await action.run(async () => { await call('txNote.save', { txid: entry.txid, note, category, projectId: null }) })) {
      props.onClose()
    }
  }

  if (saving != null) {
    return <ContactModal address={saving} onClose={() => setSaving(null)} />
  }

  return (
    <Modal title={entryTitle(entry)} name='Transaction' kind='drawer' onClose={props.onClose} onSubmit={() => { void save() }} footer={changed ? <><button type='button' className='ghost' onClick={props.onClose}>Discard</button><button className='primary' disabled={action.busy}>Save note</button></> : undefined}>
      <div className='row'><span className='amount'><Money value={signedAmount(entry)} sign={entry.direction !== 'internal'} className={entry.direction} /><small>{symbol}</small></span></div>
      {entry.counterparties.length > 0 && (
        <section className='stack close'>
          <span className='muted'>{entry.direction === 'incoming' ? 'From' : 'To'}</span>
          <div className='sides'>{entry.counterparties.map((side, index) => <Side key={index} side={side} single={entry.counterparties.length === 1} onSave={entry.direction === 'outgoing' && !view.readOnly && view.recovery.complete ? setSaving : undefined} />)}</div>
          {entry.direction === 'incoming' && <span className='muted fine'>The coins came from here. A payment from an exchange or a service shows its address, not the person.</span>}
        </section>
      )}
      <dl className='facts'>
        <dt>Status</dt><dd className='row tight'><Confirmations entry={entry} />{entry.height != null && <span className='muted fine'>block {entry.height}</span>}</dd>
        <dt>Date</dt><dd>{entry.time != null ? formatTime(entry.time) : 'Not in a block yet'}</dd>
        <dt>Project</dt><dd>{entry.projectIds.map(id => projectName(view, id)).join(', ')}</dd>
        <dt>Network fee</dt><dd className='money'>{entry.fee != null ? `${formatDash(entry.fee)} ${symbol}` : <span className='muted'>{entry.direction === 'incoming' ? 'Paid by the sender' : 'Not known'}</span>}</dd>
        <dt>Your addresses</dt><dd>{entry.addresses.map(address => <div key={address} className='mono wrap'>{address}</div>)}</dd>
        <dt>Transaction</dt><dd><span className='mono wrap'>{entry.txid}</span><div className='row' style={{ marginTop: 6 }}><Copy value={entry.txid} label='Copy' /><OpenLink kind='transaction' value={entry.txid}>Open in explorer</OpenLink></div></dd>
      </dl>
      {entry.dust && <Notice tone='info'>Dust: a tiny payment from a stranger, usually sent to see which addresses belong together. It is never spent and not counted in the balance. The limit is in Settings, Security.</Notice>}
      {entry.uncertainty != null && <Notice tone='warn'>{entry.uncertainty}</Notice>}
      {view.readOnly && (entry.category !== '' || entry.note !== '') && <dl className='facts'>{entry.category !== '' && <><dt>Category</dt><dd>{entry.category}</dd></>}{entry.note !== '' && <><dt>Note</dt><dd className='wrap'>{entry.note}</dd></>}</dl>}
      {!view.readOnly && <><CategoryInput value={category} onChange={setCategory} />
      <Field label='Note' hint='Encrypted, published with the next synchronization'>
        <textarea rows={3} maxLength={2000} value={note} onChange={event => setNote(event.target.value)} />
      </Field></>}
      <Result action={action} />
    </Modal>
  )
}
