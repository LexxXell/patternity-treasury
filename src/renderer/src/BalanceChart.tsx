import { useEffect, useRef, useState, type PointerEvent } from 'react'
import type { LedgerEntry } from '../../shared/types'
import { clampView, visiblePoints, zoomView, type ChartView } from './chartView'
import { formatDate, formatTime, shortDash, useTreasury } from './lib'

const HEIGHT = 92
const WIDTH = 600
const DAY_MS = 86_400_000
const PERIODS = [['24h', 1], ['7d', 7], ['30d', 30], ['1y', 365]] as const

/** What one transaction did to the balance of the whole organization */
function change (entry: LedgerEntry): bigint {
  const fee = entry.fee ?? 0n

  return entry.direction === 'incoming' || entry.direction === 'mixed' ? entry.amount : entry.direction === 'outgoing' ? -(entry.amount + fee) : -fee
}

/** The balance goes back from the known current one. It changes in steps, so it is drawn in steps */
export function BalanceChart (props: { entries: LedgerEntry[], balance: bigint }) {
  const { symbol } = useTreasury().asset
  const chart = useRef<HTMLDivElement>(null)
  const drag = useRef<{ x: number, from: number } | null>(null)
  const [view, setView] = useState<ChartView | null>(null)
  const [hovered, setHovered] = useState<number | null>(null)
  const now = Date.now()
  let after = props.balance
  const points = props.entries.map(entry => {
    const point = { time: entry.time ?? now, balance: after }
    after -= change(entry)

    return point
  }).reverse()
    // A block is one moment: the order inside it is unknown and could show a debt that never was
    .filter((point, index, all) => all[index + 1]?.time !== point.time)
  const drawn = points.length >= 2
  const start = points[0]?.time ?? now

  useEffect(() => {
    const element = chart.current

    // React listens to the wheel passively, so it could not keep the window from zooming
    const zoom = (event: WheelEvent): void => {
      if (!event.ctrlKey && !event.metaKey) {
        return
      }

      event.preventDefault()
      const { left, width } = (event.currentTarget as HTMLDivElement).getBoundingClientRect()
      const lines = event.deltaMode === WheelEvent.DOM_DELTA_LINE ? 33 : 1
      const factor = Math.exp(Math.min(Math.max(event.deltaY * lines, -200), 200) * 0.0025)
      setHovered(null)
      setView(current => zoomView(current, factor, (event.clientX - left) / width, start, Date.now()))
    }

    element?.addEventListener('wheel', zoom, { passive: false })

    return () => element?.removeEventListener('wheel', zoom)
  }, [start, drawn])

  if (!drawn) {
    return null
  }

  const whole = Math.max(now - start, 1)
  const span = view?.span ?? whole
  const to = view?.end ?? now
  const from = to - span
  const visible = visiblePoints(points, from, to)
  const balances = visible.map(({ balance }) => balance)
  const highest = balances.reduce((a, b) => a > b ? a : b)
  const lowest = balances.reduce((a, b) => a < b ? a : b)
  // The whole history stands on zero. A part of it uses the full height, its limits are written beside it
  const base = view == null ? 0n : lowest
  const range = highest - base
  const x = (time: number): number => Math.max((time - from) / span, 0) * WIDTH
  // Room for the limits, so they never cover the line
  const [above, below] = view == null ? [6, 2] : [16, 16]
  const y = (balance: bigint): number => range === 0n ? HEIGHT / 2 : HEIGHT - below - Number((balance - base) * 10_000n / range) / 10_000 * (HEIGHT - above - below)
  const line = visible.map(({ time, balance }, index) => index === 0 ? `M0 ${y(balance)}` : `H${x(time)}V${y(balance)}`).join('') + `H${WIDTH}`
  const edge = (time: number): string => span < 2 * DAY_MS ? formatTime(time) : formatDate(time)
  const point = hovered != null ? visible.findLast(({ time }) => time <= hovered) ?? visible[0] : null
  const position = point != null ? x(point.time) / WIDTH * 100 : 0
  const [earlier, later] = [from > start, view?.end != null]
  const periods = PERIODS.filter(([, days]) => days * DAY_MS < whole)

  const press = (event: PointerEvent<HTMLDivElement>): void => {
    if (view != null && event.button === 0) {
      drag.current = { x: event.clientX, from }
      event.currentTarget.setPointerCapture(event.pointerId)
    }
  }

  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const { left, width } = event.currentTarget.getBoundingClientRect()

    if (drag.current != null) {
      setHovered(null)
      setView(clampView(span, drag.current.from - (event.clientX - drag.current.x) / width * span + span, start, now))
    } else {
      setHovered(from + (event.clientX - left) / width * span)
    }
  }

  const release = (): void => { drag.current = null }

  return (
    <div>
      <div ref={chart} className={`chart ${view != null ? 'zoomed' : ''} ${earlier ? 'earlier' : ''} ${later ? 'later' : ''}`} role='img' aria-label={`Balance since ${formatDate(from)}, now ${shortDash(props.balance)} ${symbol}. The transactions below have every change`}
        onPointerDown={press} onPointerMove={move} onPointerUp={release} onPointerCancel={release} onPointerLeave={() => setHovered(null)} onDoubleClick={() => setView(null)}>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio='none'>
          <defs><linearGradient id='fill' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stopColor='#a5adff' stopOpacity='.26' /><stop offset='1' stopColor='#a5adff' stopOpacity='0' /></linearGradient></defs>
          <path d={`${line}V${HEIGHT}H0Z`} fill='url(#fill)' />
          <path d={line} fill='none' stroke='#a5adff' strokeWidth='2' strokeLinejoin='round' vectorEffect='non-scaling-stroke' />
          {point != null && <path d={`M${x(point.time)} 0V${HEIGHT}`} stroke='#f5f5fa' strokeOpacity='.5' vectorEffect='non-scaling-stroke' />}
        </svg>
        {!later && <i className='chart-now' style={{ top: `${y(visible[visible.length - 1].balance) / HEIGHT * 100}%` }} />}
        {view != null && range > 0n && <div className='chart-limits'><span>{shortDash(highest)}</span><span>{shortDash(lowest)}</span></div>}
        {point != null && <div className={`tip ${position > 50 ? 'left' : ''}`} style={{ left: `${position}%` }}><strong>{shortDash(point.balance)} {symbol}</strong><br /><span className='muted'>{formatTime(point.time)}</span></div>}
      </div>
      {/* Which part of the whole history is shown */}
      <div className='chart-part' aria-hidden='true'><i style={{ left: `${(from - start) / whole * 100}%`, width: `${span / whole * 100}%` }} /></div>
      <div className='chart-axis'>
        <span>{edge(from)}</span>
        {(periods.length > 0 || view != null) && (
          <div className='chart-periods' role='group' aria-label='Period of the chart' title='Ctrl and the wheel zoom the chart, dragging moves it'>
            {periods.map(([name, days]) => <button key={name} type='button' aria-pressed={view?.end === null && view.span === days * DAY_MS} onClick={() => setView({ span: days * DAY_MS, end: null })}>{name}</button>)}
            <button type='button' aria-pressed={view == null} onClick={() => setView(null)}>All</button>
          </div>
        )}
        <span>{view?.end == null ? 'Now' : edge(to)}</span>
      </div>
    </div>
  )
}
