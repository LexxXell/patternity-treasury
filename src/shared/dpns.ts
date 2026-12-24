/** Paid once for a contested name on protocol 15, funds the vote of the masternodes */
export const CONTEST_FEE_CREDITS = 10_000_000_000n

/** Letters that look alike are the same for the network: o is 0, i and l are 1 */
export function normalizeLabel (label: string): string {
  return label.toLowerCase().replace(/o/g, '0').replace(/[il]/g, '1')
}

export function isValidLabel (label: string): boolean {
  return /^[a-zA-Z0-9][a-zA-Z0-9-]{1,61}[a-zA-Z0-9]$/.test(label)
}

/** Short names without the digits 2 to 9 are given by a vote */
export function isContested (label: string): boolean {
  return /^[a-z01-]{3,19}$/.test(normalizeLabel(label))
}
