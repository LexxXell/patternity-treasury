import { useEffect, useRef, useState } from 'react'
import type { AddressView } from '../../shared/types'
import { Field, Money, Notice, ProjectGlyph } from './components'
import { Icon } from './icons'
import { call, projectName, RESERVE_NAME, short, useAction, useTreasury } from './lib'

/** An address typed by hand, or one of a project picked from the list */
export function RecipientField (props: { value: string, onChange: (value: string) => void, valid: boolean, payingIds: Array<string | null> }) {
  const view = useTreasury()
  const action = useAction()
  const anchor = useRef<HTMLSpanElement>(null)
  const [open, setOpen] = useState(false)
  const [createdId, setCreatedId] = useState<string | null>(null)
  const { value, onChange, valid, payingIds } = props
  const own = view.addresses.find(({ address }) => address === value.trim())
  const targets = [...view.projects.filter(({ archived }) => !archived).map(({ id, name, totals }) => ({ id: id as string | null, name, balance: totals.balance })), { id: null, name: RESERVE_NAME, balance: view.reserve.balance }]
  const addressesOf = (projectId: string | null): AddressView[] => view.addresses.filter(address => address.projectId === projectId && address.branch === 0 && !address.archived)
  // A transfer to the address of a proposal would look like its funding
  const usual = (projectId: string | null): AddressView | undefined => addressesOf(projectId).find(({ id, purpose }) => purpose !== 'DAO Proposal' && !view.proposals.some(({ addressId }) => addressId === id))
  const pays = (projectId: string | null): boolean => payingIds.length === 1 && payingIds[0] === projectId
  const others = own != null && own.branch === 0 ? addressesOf(own.projectId) : []

  useEffect(() => {
    if (!open) {
      return
    }

    const outside = (event: Event): void => {
      if (anchor.current?.contains(event.target as Node) !== true) {
        setOpen(false)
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

  const pick = async (projectId: string | null): Promise<void> => {
    setOpen(false)
    const address = usual(projectId)

    if (address != null) {
      onChange(address.address)

      return
    }

    await action.run(async () => { setCreatedId(await call('address.create', { projectId, purpose: 'Operating Funds', label: 'Main', description: '' })) })
  }

  const hint = value === ''
    ? undefined
    : !valid
        ? `Not a ${view.network} address yet`
        : own != null ? `Your own address: ${own.label}, ${projectName(view, own.projectId)}${pays(own.projectId) ? '. The same project pays, choose another one below' : ''}` : undefined

  return (
    <>
      <Field label='Recipient address' tone={value !== '' && !valid ? 'bad' : undefined} hint={hint}>
        <span className='with-button' ref={anchor} onKeyDown={event => {
          // Otherwise Escape closes the whole dialog
          if (open && event.key === 'Escape') {
            event.preventDefault()
            setOpen(false)
          }
        }}>
          <input className='mono' value={value} autoFocus spellCheck={false} placeholder='Paste an address or choose a project' onChange={event => { setCreatedId(null); onChange(event.target.value) }} />
          <button type='button' className='square' aria-label='Choose a project' aria-expanded={open} disabled={action.busy} onClick={() => setOpen(!open)}><span style={{ display: 'flex', transform: 'rotate(90deg)' }}><Icon name='chevron' /></span></button>
          {open && (
            <span className='popover recipients'>
              {targets.map(target => (
                <button key={target.id ?? ''} type='button' disabled={pays(target.id) || (usual(target.id) == null && !view.recovery.complete)} onClick={() => { void pick(target.id) }}>
                  <ProjectGlyph id={target.id} size={20} /><span className='grow ellipsis'>{target.name}</span>
                  {pays(target.id) ? <small>Pays now</small> : usual(target.id) == null ? <small>Creates an address</small> : <Money value={target.balance} />}
                </button>
              ))}
            </span>
          )}
        </span>
      </Field>
      {own != null && others.length > 1 && (
        <Field label={`Address of ${projectName(view, own.projectId)}`}>
          <select value={own.address} onChange={event => onChange(event.target.value)}>
            {!others.includes(own) && <option value={own.address}>{own.label} · {short(own.address, 6)}</option>}
            {others.map(item => <option key={item.id} value={item.address}>{item.label} · {short(item.address, 6)}</option>)}
          </select>
        </Field>
      )}
      {action.error != null && <Notice tone='bad'>{action.error}</Notice>}
    </>
  )
}
