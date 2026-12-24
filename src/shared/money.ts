export const DUFFS_PER_DASH = 100_000_000n
/** 1 DASH is 10^11 Platform credits */
export const CREDITS_PER_DUFF = 1_000n

export function formatUnits (value: bigint, decimals: number): string {
  const negative = value < 0n
  const digits = (negative ? -value : value).toString().padStart(decimals + 1, '0')
  const whole = digits.slice(0, -decimals)
  const fraction = digits.slice(-decimals)

  return `${negative ? '-' : ''}${whole}.${fraction}`
}

/** Exact decimal representation, always with 8 digits */
export function formatDash (duffs: bigint): string {
  return formatUnits(duffs, 8)
}

export function formatCredits (credits: bigint): string {
  return formatUnits(credits, 11)
}

export function parseDash (text: string): bigint {
  const match = /^(\d{1,9})(?:\.(\d{1,8}))?$/.exec(text.trim())

  if (match == null) {
    throw new Error('Amount must be a number with at most 8 decimal places')
  }

  return BigInt(match[1]) * DUFFS_PER_DASH + BigInt((match[2] ?? '').padEnd(8, '0'))
}
