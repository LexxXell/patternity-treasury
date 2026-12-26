import { useState, type PointerEvent } from 'react'
import type { LedgerEntry } from '../../shared/types'
import { formatDate, formatTime, shortDash, useTreasury } from './lib'

const HEIGHT = 92
const WIDTH = 600

/** What one transaction did to the balance of the whole organization */
function change (entry: LedgerEntry): bigint {
  const fee = entry.fee ?? 0n

  return entry.direction === 'incoming' || entry.direction === 'mixed' ? entry.amount : entry.direction === 'outgoing' ? -(entry.amount + fee) : -fee
}

/** The balance goes back from the known current one. It changes in steps, so it is drawn in steps */
export function BalanceChart (props: { entries: LedgerEntry[], balance: bigint }) {
  const { symbol } = useTreasury().asset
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

  if (points.length < 2) {
    return null
  }

  const start = points[0].time
  const span = Math.max(now - start, 1)
  const top = points.reduce((highest, { balance }) => balance > highest ? balance : highest, 1n)
  const x = (time: number): number => (time - start) / span * WIDTH
  const y = (balance: bigint): number => HEIGHT - 2 - Number(balance * 10_000n / top) / 10_000 * (HEIGHT - 8)
  const line = points.map(({ time, balance }, index) => index === 0 ? `M0 ${y(balance)}` : `H${x(time)}V${y(balance)}`).join('') + `H${WIDTH}`
  const move = (event: PointerEvent<HTMLDivElement>): void => {
    const { left, width } = event.currentTarget.getBoundingClientRect()
    const time = start + (event.clientX - left) / width * span
    setHovered(Math.max(points.findLastIndex(point => point.time <= time), 0))
  }
  const point = hovered != null ? points[hovered] : null
  const position = point != null ? x(point.time) / WIDTH * 100 : 0

  return (
    <div>
      <div className='chart' role='img' aria-label={`Balance since ${formatDate(start)}, now ${shortDash(props.balance)} ${symbol}. The transactions below have every change`} onPointerMove={move} onPointerLeave={() => setHovered(null)}>
        <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} preserveAspectRatio='none'>
          <defs><linearGradient id='fill' x1='0' y1='0' x2='0' y2='1'><stop offset='0' stopColor='#a5adff' stopOpacity='.26' /><stop offset='1' stopColor='#a5adff' stopOpacity='0' /></linearGradient></defs>
          <path d={`${line}V${HEIGHT}H0Z`} fill='url(#fill)' />
          <path d={line} fill='none' stroke='#a5adff' strokeWidth='2' strokeLinejoin='round' vectorEffect='non-scaling-stroke' />
          {point != null && <path d={`M${x(point.time)} 0V${HEIGHT}`} stroke='#f5f5fa' strokeOpacity='.5' vectorEffect='non-scaling-stroke' />}
        </svg>
        {point != null && <div className={`tip ${position > 50 ? 'left' : ''}`} style={{ left: `${position}%` }}><strong>{shortDash(point.balance)} {symbol}</strong><br /><span className='muted'>{formatTime(point.time)}</span></div>}
      </div>
      <div className='chart-axis'><span>{formatDate(start)}</span><span>Now</span></div>
    </div>
  )
}
