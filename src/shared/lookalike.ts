/**
 * An address made to be mistaken for a known one. People compare the ends, so somebody
 * generates an address with the same ends and pays a trifle from it, to be copied from the
 * history. By chance two addresses agree this far once in hundreds of millions.
 */
export function findLookalike<T extends { address: string }> (address: string, known: T[]): T | undefined {
  if (known.some(item => item.address === address)) {
    return undefined
  }

  return known.find(item => item.address.slice(0, 4) === address.slice(0, 4) && item.address.slice(-3) === address.slice(-3))
}
