import { type KeyboardEvent, useEffect, useRef, useState } from 'react'
import type { AddressView } from '../../shared/types'
import { AddressOwner, Field, LookalikeNotice, Money, Notice, ProjectGlyph } from './components'
import { Icon } from './icons'
import { call, knownAddress, projectName, RESERVE_NAME, short, useAction, useTreasury } from './lib'

/** An address typed by hand, or picked from the projects and the contacts. Typed letters of a name search in both */
export function RecipientField (props: { value: string, onChange: (value: string) => void, valid: boolean, payingIds: Array<string | null> }) {
  const view = useTreasury()
  const action = useAction()
  const anchor = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState<'all' | 'search' | null>(null)
  const [createdId, setCreatedId] = useState<string | null>(null)
  const { value, onChange, valid, payingIds } = props
  const own = view.addresses.find(({ address }) => address === value.trim())
  const known = knownAddress(view, value.trim())
  const needle = open === 'search' ? value.trim().toLowerCase() : ''
  const matches = ({ name }: { name: string }): boolean => name.toLowerCase().includes(needle)
  const targets = [...view.projects.filter(({ archived }) => !archived).map(({ id, name, totals }) => ({ id: id as string | null, name, balance: totals.balance })), { id: null, name: RESERVE_NAME, balance: view.reserve.balance }].filter(matches)
  const contacts = view.contacts.filter(matches)
  const visible = open != null && targets.length + contacts.length > 0
  const addressesOf = (projectId: string | null): AddressView[] => view.addresses.filter(address => address.projectId === projectId && address.branch === 0 && !address.archived)
  // A transfer to the address of a funding source would look like its money
  const usual = (projectId: string | null): AddressView | undefined => addressesOf(projectId).find(({ id, purpose }) => purpose !== 'DAO Proposal' && !view.fundingSources.some(({ addressId }) => addressId === id))
  const pays = (projectId: string | null): boolean => payingIds.length === 1 && payingIds[0] === projectId
  const others = own != null && own.branch === 0 ? addressesOf(own.projectId) : []

  useEffect(() => {
    if (open == null) {
      return
    }

    const outside = (event: Event): void => {
      if (anchor.current?.contains(event.target as Node) !== true) {
        setOpen(null)
      }
    }
    window.addEventListener('pointerdown', outside)

    return () => window.removeEventListener('pointerdown', outside)
  }, [open])

  // A new address arrives with the next state of the treasury
  useEffect(() => {
    const created = view.addresses.find(({ id }) => id === createdId)

    if (created != null) {
      onChange(created.address)
      setCreatedId(null)
    }
  }, [view.addresses, createdId, onChange])

  const choose = (address: string): void => {
    setOpen(null)
    onChange(address)
    anchor.current?.querySelector('input')?.focus()
  }

  const pick = async (projectId: string | null): Promise<void> => {
    const address = usual(projectId)

    if (address != null) {
      choose(address.address)

      return
    }

    setOpen(null)
    await action.run(async () => { setCreatedId(await call('address.create', { projectId, purpose: 'Operating Funds', label: 'Main', description: '' })) })
  }

  const onKeyDown = (event: KeyboardEvent): void => {
    // Otherwise Escape closes the whole dialog
    if (visible && event.key === 'Escape') {
      event.preventDefault()
      setOpen(null)
      return
    }

    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') {
      return
    }

    event.preventDefault()

    if (!visible) {
      setOpen('all')
      return
    }

    const items = [...anchor.current?.querySelectorAll<HTMLButtonElement>('.recipients button:not(:disabled)') ?? []]
    const position = items.indexOf(document.activeElement as HTMLButtonElement) + (event.key === 'ArrowDown' ? 1 : -1)

    if (position < 0) {
      anchor.current?.querySelector('input')?.focus()
    } else {
      items[Math.min(position, items.length - 1)]?.focus()
    }
  }

  return (
    <>
      <Field label='Recipient' tone={value !== '' && !valid && !visible ? 'bad' : undefined}
        hint={value === '' || (visible && !valid) ? undefined : !valid ? `Not a ${view.network} address yet` : known != null ? <AddressOwner known={known} /> : 'Not in your contacts'}>
        <span className='with-button' ref={anchor} onKeyDown={onKeyDown}>
          <input className={value === '' ? '' : 'mono'} aria-label='Recipient address' value={value} autoFocus spellCheck={false} placeholder='Address, project or contact'
            onChange={event => { setCreatedId(null); setOpen(event.target.value.trim() === '' ? null : 'search'); onChange(event.target.value) }} />
          <button type='button' className='square' aria-label='Choose a recipient' aria-expanded={visible} disabled={action.busy} onClick={() => setOpen(visible ? null : 'all')}><Icon name='down' /></button>
          {visible && (
            <span className='popover recipients'>
              {targets.length > 0 && <span className='popover-head'>Inside the treasury</span>}
              {targets.map(target => (
                <button key={target.id ?? ''} type='button' disabled={pays(target.id) || (usual(target.id) == null && !view.recovery.complete)} onClick={() => { void pick(target.id) }}>
                  <ProjectGlyph id={target.id} size={20} /><span className='grow ellipsis'>{target.name}</span>
                  {pays(target.id) ? <small>Pays now</small> : usual(target.id) == null ? <small>Creates an address</small> : <Money value={target.balance} />}
                </button>
              ))}
              {contacts.length > 0 && <span className='popover-head'>Contacts</span>}
              {contacts.map(contact => (
                <button key={contact.id} type='button' onClick={() => choose(contact.address)}>
                  <Icon name='contact' size={20} /><span className='grow ellipsis'>{contact.name}</span><small className='mono'>{short(contact.address, 6)}</small>
                </button>
              ))}
            </span>
          )}
        </span>
      </Field>
      {own != null && pays(own.projectId) && <Notice tone='warn'>{projectName(view, own.projectId)} pays to itself. Choose another project below, or another recipient.</Notice>}
      {own != null && others.length > 1 && (
        <Field label={`Address of ${projectName(view, own.projectId)}`}>
          <select value={own.address} onChange={event => onChange(event.target.value)}>
            {!others.includes(own) && <option value={own.address}>{own.label} · {short(own.address, 6)}</option>}
            {others.map(item => <option key={item.id} value={item.address}>{item.label} · {short(item.address, 6)}</option>)}
          </select>
        </Field>
      )}
      {valid && <LookalikeNotice address={value.trim()} />}
      {action.error != null && <Notice tone='bad'>{action.error}</Notice>}
    </>
  )
}
