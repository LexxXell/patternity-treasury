import { createContext, useCallback, useContext, useState } from 'react'
import type { Bridge, Channel, Input, Output } from '../../shared/api'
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

export const RESERVE_NAME = 'Treasury reserve'

export function projectName (view: TreasuryView, id: string | null): string {
  return id == null ? RESERVE_NAME : view.projects.find(project => project.id === id)?.name ?? 'Unknown project'
}

export function formatTime (time: number | null): string {
  return time == null ? '—' : new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function ago (time: number | null): string {
  if (time == null) {
    return 'never'
  }

  const minutes = Math.floor((Date.now() - time) / 60_000)

  return minutes < 1 ? 'just now' : minutes < 60 ? `${minutes} min ago` : formatTime(time)
}

export const short = (value: string, size: number = 8): string => value.length <= size * 2 + 1 ? value : `${value.slice(0, size)}…${value.slice(-size)}`
