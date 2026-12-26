import { useState } from 'react'
import type { ContactView, LedgerEntry } from '../../../shared/types'
import { AddressChunks, Badge, Card, Copy, Empty, FormModal, Modal, Money, Notice, TransactionList } from '../components'
import { ContactModal } from '../ContactModal'
import { Icon } from '../icons'
import { call, short, useTreasury } from '../lib'
import { TransactionModal } from '../TransactionModal'

const paidTo = (entries: LedgerEntry[], address: string): LedgerEntry[] =>
  entries.filter(entry => entry.direction === 'outgoing' && entry.counterparties.some(side => side.address === address))
const total = (entries: LedgerEntry[], address: string): bigint =>
  entries.flatMap(({ counterparties }) => counterparties).reduce((sum, side) => side.address === address ? sum + (side.amount ?? 0n) : sum, 0n)

export function Contacts (props: { canSend: boolean, onSend: (address: string) => void }) {
  const view = useTreasury()
  const [search, setSearch] = useState('')
  const [selected, setSelected] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const needle = search.trim().toLowerCase()
  const visible = view.contacts.filter(({ name, address, note }) => [name, address, note].some(value => value.toLowerCase().includes(needle)))
  const current = view.contacts.find(({ id }) => id === selected)
  const add = <button disabled={!view.recovery.complete} onClick={() => setCreating(true)}><Icon name='plus' size={15} />New contact</button>

  return (
    <>
      {view.contactsLocked && <Notice tone='info'>Contacts have a key of their own. If you saved some on another computer, they appear after you publish or load changes with the password once.</Notice>}
      {view.contacts.length > 0 && (
        <div className='toolbar'>
          <span className='with-icon'><Icon name='search' size={16} /><input aria-label='Search contacts' placeholder='Search by name, address or note' value={search} onChange={event => setSearch(event.target.value)} /></span>
          {add}
        </div>
      )}
      <Card className='flush'>
        {visible.length === 0
          ? view.contacts.length === 0
            ? <Empty title='No contacts yet' action={add}>Name the addresses you pay to: contractors, an exchange, a service. The name then stands in the history and in the check before a payment. Links to your treasury never show it.</Empty>
            : <Empty title='Nothing found'>Try a part of the name or of the address.</Empty>
          : (
            <table>
              <thead><tr><th>Name</th><th>Address</th><th className='right'>Paid, DASH</th></tr></thead>
              <tbody>
                {visible.map(contact => (
                  <tr key={contact.id} className='clickable' tabIndex={0} onClick={() => setSelected(contact.id)} onKeyDown={event => { if (event.key === 'Enter' && event.target === event.currentTarget) { setSelected(contact.id) } }}>
                    <td><span className='row'><strong>{contact.name}</strong>{contact.conflict && <Badge tone='bad'>Conflict</Badge>}</span>{contact.note !== '' && <small className='clamp'>{contact.note}</small>}</td>
                    <td><span className='row tight'><span className='mono soft' title={contact.address}>{short(contact.address)}</span><Copy value={contact.address} /></span></td>
                    <td className='right'><Money value={total(paidTo(view.transactions, contact.address), contact.address)} pad /></td>
                  </tr>
                ))}
              </tbody>
            </table>
            )}
      </Card>
      {creating && <ContactModal onClose={() => setCreating(false)} />}
      {current != null && <ContactDetails key={current.id} contact={current} {...props} onMoved={setSelected} onClose={() => setSelected(null)} />}
    </>
  )
}

function ContactDetails (props: { contact: ContactView, canSend: boolean, onSend: (address: string) => void, onMoved: (id: string) => void, onClose: () => void }) {
  const view = useTreasury()
  const { contact } = props
  const [dialog, setDialog] = useState<'edit' | 'remove' | null>(null)
  const [selected, setSelected] = useState<LedgerEntry | null>(null)
  const entries = paidTo(view.transactions, contact.address)

  if (dialog === 'edit') {
    return <ContactModal contact={contact} onClose={() => setDialog(null)} onSaved={props.onMoved} />
  }

  if (dialog === 'remove') {
    return (
      <FormModal danger title={`Remove ${contact.name}`} submit='Remove' onClose={() => setDialog(null)} onSubmit={async () => { await call('contact.remove', { id: contact.id }) }}>
        <p className='soft'>Only the name goes away. The payments stay in the history with the bare address.</p>
      </FormModal>
    )
  }

  if (selected != null) {
    return <TransactionModal entry={selected} onClose={() => setSelected(null)} />
  }

  return (
    <Modal title={contact.name} kind='drawer' onClose={props.onClose} footer={
      <>
        <button type='button' className='ghost' disabled={!view.recovery.complete} onClick={() => setDialog('remove')}>Remove</button>
        <button type='button' disabled={!view.recovery.complete} onClick={() => setDialog('edit')}>Edit</button>
        <button type='button' className='primary' disabled={!props.canSend} onClick={() => { props.onClose(); props.onSend(contact.address) }}><Icon name='send' size={16} />Send</button>
      </>
    }>
      <div className='pay contact-address'>
        <AddressChunks value={contact.address} />
        <Copy value={contact.address} label='Copy address' className='small' />
      </div>
      {contact.note !== '' && <p className='soft wrap'>{contact.note}</p>}
      <div className='spread'><strong>Payments</strong>{entries.length > 0 && <span className='muted'><Money value={total(entries, contact.address)} /> DASH in total</span>}</div>
      {entries.length === 0 ? <p className='muted'>You have not paid to this address yet.</p> : <TransactionList compact entries={entries} onSelect={setSelected} />}
    </Modal>
  )
}
