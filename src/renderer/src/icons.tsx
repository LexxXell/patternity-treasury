/** Outlines of Lucide icons, ISC license, 24 x 24 */
const PATHS = {
  overview: 'M3 3h7v9H3zM14 3h7v5h-7zM14 12h7v9h-7zM3 16h7v5H3z',
  projects: 'M12 2 2 7l10 5 10-5zM2 12l10 5 10-5M2 17l10 5 10-5',
  transactions: 'M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4',
  addresses: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h3v3M21 14v7h-7M17 21v-3',
  wallets: 'M19 7V4H5a2 2 0 0 0 0 4h15v12H5a2 2 0 0 1-2-2V6M20 12h-4a2 2 0 0 0 0 4h4',
  funding: 'M12 3v10M8 9l4 4 4-4M3 14v5a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-5',
  reports: 'M4 21h16M6 17v-6M12 17V4M18 17v-9',
  platform: 'M17.5 19H9a7 7 0 1 1 6.7-9h1.8a4.5 4.5 0 1 1 0 9Z',
  settings: 'M4 6h10M18 6h2M4 12h2M10 12h10M4 18h8M16 18h4M16 4v4M8 10v4M14 16v4',
  send: 'M7 17 17 7M7 7h10v10',
  receive: 'M17 7 7 17M17 17H7V7',
  refresh: 'M21 12a9 9 0 0 1-15.4 6.4L3 16M3 21v-5h5M3 12a9 9 0 0 1 15.4-6.4L21 8M21 3v5h-5',
  plus: 'M12 5v14M5 12h14',
  close: 'M18 6 6 18M6 6l12 12',
  copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
  check: 'm5 12 5 5L20 7',
  chevron: 'm9 6 6 6-6 6',
  down: 'm6 9 6 6 6-6',
  contact: 'M20 21a8 8 0 0 0-16 0M12 13a5 5 0 1 0 0-10 5 5 0 0 0 0 10Z',
  back: 'M19 12H5M12 19l-7-7 7-7',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  external: 'M15 3h6v6M10 14 21 3M18 13v8H3V6h8',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM21 21l-4.3-4.3',
  download: 'M12 3v12M7 10l5 5 5-5M4 21h16',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12ZM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z',
  key: 'M7.5 21a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11ZM11.5 11.5 21 2M15.5 7.5l3.5 3.5 3-3-3.5-3.5',
  file: 'M14 2H5v20h14V7zM14 2v5h5M9 13h6M9 17h6',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 0 1 8 0v4',
  exit: 'M9 21H4V3h5M16 17l5-5-5-5M21 12H9',
  warn: 'M12 3 2 21h20zM12 10v4M12 17.5h.01',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20ZM12 16v-5M12 8h.01'
}

export type IconName = keyof typeof PATHS

export function Icon (props: { name: IconName, size?: number, className?: string }) {
  const { name, size = 17 } = props

  return (
    <svg className={`icon ${props.className ?? ''}`} width={size} height={size} viewBox='0 0 24 24' fill='none' stroke='currentColor' strokeWidth={name === 'more' ? 3 : 1.8} strokeLinecap='round' strokeLinejoin='round' aria-hidden='true'>
      <path d={PATHS[name]} />
    </svg>
  )
}

const TONES = [['#6b5cf0', '#d9d6ff'], ['#176b7c', '#8ff0fa'], ['#2559b8', '#c4dcff'], ['#8a3d8f', '#ffd0fb'], ['#8a5a1e', '#ffe0a8'], ['#1f7355', '#a9f5d3']]

/** A small pattern drawn from the id, so equal names or codes are still told apart at a glance */
export function Glyph (props: { seed: string, size?: number }) {
  const { seed, size = 26 } = props
  let hash = 2166136261

  for (const char of seed) {
    hash = Math.imul(hash ^ char.charCodeAt(0), 16777619) >>> 0
  }

  // The reserve is not a project, so it has no color of its own
  const [background, ink] = seed === 'reserve' ? ['#33305f', '#a5adff'] : TONES[hash % TONES.length]
  // Three columns are drawn and mirrored into five, the middle one is never empty
  const cells = Array.from({ length: 15 }, (_, index) => ((hash >>> (index + 5)) & 1) === 1 || index === 12)

  return (
    <svg className='glyph' width={size} height={size} viewBox='0 0 9 9' aria-hidden='true'>
      <rect width='9' height='9' fill={background} />
      {cells.flatMap((on, index) => {
        const column = Math.floor(index / 5)
        const y = 2 + index % 5

        return on ? [...new Set([2 + column, 6 - column])].map(x => <rect key={`${x}-${y}`} x={x} y={y} width='1.02' height='1.02' fill={ink} />) : []
      })}
    </svg>
  )
}
