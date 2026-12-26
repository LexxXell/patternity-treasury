import { useState } from 'react'
import { MAX_CONTACT_NOTE } from '../../shared/constants'
import type { ContactView } from '../../shared/types'
import { Field, FormModal, LookalikeNotice, Notice } from './components'
import { call, isAddress, knownAddress, useTreasury } from './lib'

export function ContactModal (props: { contact?: ContactView, address?: string, onClose: () => void, onSaved?: (id: string) => void }) {
  const view = useTreasury()
  const { contact } = props
  const [name, setName] = useState(contact?.name ?? '')
  const [address, setAddress] = useState(contact?.address ?? props.address ?? '')
  const [note, setNote] = useState(contact?.note ?? '')
  const value = address.trim()
  const valid = isAddress(view, value)
  const own = knownAddress(view, value)?.kind === 'own'
  const moved = contact != null && valid && value !== contact.address

  return (
    <FormModal title={contact != null ? 'Edit contact' : 'New contact'} submit={contact != null ? 'Save' : 'Add contact'} disabled={name.trim() === '' || !valid || own} onClose={props.onClose}
      onSubmit={async () => {
        const id = await call('contact.save', { id: contact?.id ?? null, name, address: value, note })
        props.onSaved?.(id)
      }}>
      <Field label='Name'><input value={name} maxLength={100} placeholder='Design studio' autoFocus onChange={event => setName(event.target.value)} /></Field>
      <Field label='Address' tone={(value !== '' && !valid) || own ? 'bad' : undefined} hint={own ? 'This address is your own, it is already named after its project' : value !== '' && !valid ? `Not a ${view.network} address yet` : 'Take it from the recipient, not from the history of transactions'}>
        <input className='mono' value={address} spellCheck={false} onChange={event => setAddress(event.target.value)} />
      </Field>
      {valid && !moved && contact == null && <LookalikeNotice address={value} />}
      {moved && <Notice tone='warn'>The address changes. Ask {contact.name} about it in another way than the message with the new address: replaced payment details are a common fraud.</Notice>}
      <Field label='Note'><textarea rows={2} maxLength={MAX_CONTACT_NOTE} value={note} onChange={event => setNote(event.target.value)} /></Field>
      <p className='muted fine'>Encrypted with a key of its own. Those who open the treasury by a link see the address, not the name.</p>
    </FormModal>
  )
}
