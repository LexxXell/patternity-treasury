import { unknownProject } from '../../shared/accounts'
import { createContext, useCallback, useContext, useState } from 'react'
import type { Bridge, Channel, Input, Output } from '../../shared/api'
import { formatDash, parseDash } from '../../shared/money'
import { findLookalike } from '../../shared/lookalike'
import type { Price, TreasuryView } from '../../shared/types'

declare global {
  interface Window { treasury: Bridge }
}

export async function call<K extends Channel> (channel: K, input: Input<K>): Promise<Output<K>> {
  const reply = await window.treasury.invoke(channel, input)

  if (!reply.ok) {
    throw new Error(reply.error)
  }

  return reply.value
}

export interface Action {
  busy: boolean
  error: string | null
  done: string | null
  run: (work: () => Promise<string | undefined | void>) => Promise<boolean>
  clear: () => void
}

/** State of one user operation: running, failed or finished with a message */
export function useAction (): Action {
  const [state, setState] = useState<{ busy: boolean, error: string | null, done: string | null }>({ busy: false, error: null, done: null })

  const run = useCallback(async (work: () => Promise<string | undefined | void>) => {
    setState({ busy: true, error: null, done: null })

    try {
      setState({ busy: false, error: null, done: (await work()) ?? null })

      return true
    } catch (error) {
      setState({ busy: false, error: (error as Error).message, done: null })

      return false
    }
  }, [])

  return { ...state, run, clear: () => setState({ busy: false, error: null, done: null }) }
}

export const TreasuryState = createContext<TreasuryView | null>(null)

export function useTreasury (): TreasuryView {
  const view = useContext(TreasuryState)

  if (view == null) {
    throw new Error('Treasury is closed')
  }

  return view
}

/** Thousands apart and no empty digits, at least two decimals. Exact, nothing is rounded */
export function splitDash (value: bigint): { whole: string, fraction: string, zeros: string } {
  const [whole, digits] = formatDash(value < 0n ? -value : value).split('.')
  const fraction = digits.replace(/0+$/, '').padEnd(2, '0')

  return { whole: whole.replace(/\B(?=(\d{3})+$)/g, '\u202f'), fraction, zeros: digits.slice(fraction.length) }
}

export function shortDash (value: bigint): string {
  const { whole, fraction } = splitDash(value)

  return `${value < 0n ? '−' : ''}${whole}.${fraction}`
}

const USD = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' })

/** Only for the eye, so the precision of a number is enough */
export const inUsd = (value: bigint, price: Price): string => USD.format(Number(value) / 1e8 * price.usd)

export const RESERVE_NAME = 'Treasury reserve'

export function projectName (view: TreasuryView, id: string | null): string {
  return id == null ? RESERVE_NAME : view.projects.find(project => project.id === id)?.name ?? unknownProject(id)
}

const ADDRESS = { mainnet: /^[X7][1-9A-HJ-NP-Za-km-z]{25,34}$/, testnet: /^[y89][1-9A-HJ-NP-Za-km-z]{25,34}$/ }

/** Only the shape, the main process verifies the checksum */
export const isAddress = (view: TreasuryView, value: string): boolean => ADDRESS[view.network].test(value)

export type KnownAddress = { kind: 'own', projectId: string | null, name: string, label: string } | { kind: 'contact', name: string }

/** The name that stands for an address: the own project, or a contact */
export function knownAddress (view: TreasuryView, address: string): KnownAddress | null {
  const own = view.addresses.find(item => item.address === address)

  if (own != null) {
    return { kind: 'own', projectId: own.projectId, name: projectName(view, own.projectId), label: own.label }
  }

  const contact = view.contacts.find(item => item.address === address)

  return contact != null ? { kind: 'contact', name: contact.name } : null
}

/** An address that this one could be mistaken for */
export function lookalikeOf (view: TreasuryView, address: string): { address: string, name: string } | null {
  return findLookalike(address, [
    ...view.contacts.map(({ address, name }) => ({ address, name })),
    ...view.addresses.map(({ address, projectId, label }) => ({ address, name: `${projectName(view, projectId)}, ${label}` })),
    ...view.sends.map(({ recipient }) => ({ address: recipient, name: 'a recipient you paid before' }))
  ]) ?? null
}

// The interface is in English, so the dates are too, whatever the system speaks
const DATE_TIME = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
const DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
const CLOCK = new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' })

export const formatTime = (time: number | null): string => time == null ? '—' : DATE_TIME.format(time)
export const formatDate = (time: number): string => DATE.format(time)
export const formatClock = (time: number): string => CLOCK.format(time)

export function formatDay (time: number | null): string {
  if (time == null) {
    return 'Waiting for the network'
  }

  const day = formatDate(time)

  return day === formatDate(Date.now()) ? 'Today' : day === formatDate(Date.now() - 86_400_000) ? 'Yesterday' : day
}

export function ago (time: number | null): string {
  if (time == null) {
    return 'never'
  }

  const minutes = Math.floor((Date.now() - time) / 60_000)

  return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : formatTime(time)
}

export const plural = (count: number, one: string, many: string = `${one}s`): string => `${count} ${count === 1 ? one : many}`

export const short = (value: string, size: number = 8): string => value.length <= size * 2 + 1 ? value : `${value.slice(0, size)}…${value.slice(-size)}`

/** Only for the hint while typing, the main process checks everything again */
export function readAmount (text: string): bigint | null {
  try {
    return parseDash(text.replace(',', '.'))
  } catch {
    return null
  }
}
