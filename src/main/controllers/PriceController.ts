import type { TreasuryContext } from '../TreasuryContext'

const FRESH_MS = 5 * 60_000
/** An older price misleads more than it helps */
const STALE_MS = 60 * 60_000

export class PriceController {
  constructor (private readonly context: TreasuryContext) {}

  /** A convenience: a failure keeps the last price for a while and disturbs nothing */
  refresh = async (): Promise<void> => {
    const { context } = this
    const { settings } = context.requireSession().workspace
    const age = Date.now() - (context.price?.time ?? 0)

    if (!settings.showPrice) {
      context.price = null
      return
    }

    if (age < FRESH_MS) {
      return
    }

    try {
      context.price = await context.priceSource(context.chain.asset)
    } catch {
      if (age > STALE_MS) {
        context.price = null
      }
    }
  }
}
