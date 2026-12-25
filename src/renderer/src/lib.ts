import { createContext, useCallback, useContext, useState } from 'react'
import type { Bridge, Channel, Input, Output } from '../../shared/api'
import { formatDash, parseDash } from '../../shared/money'
import type { TreasuryView } from '../../shared/types'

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

export const RESERVE_NAME = 'Treasury reserve'

export function projectName (view: TreasuryView, id: string | null): string {
  return id == null ? RESERVE_NAME : view.projects.find(project => project.id === id)?.name ?? 'Unknown project'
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
