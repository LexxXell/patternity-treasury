import { describe, expect, test } from 'vitest'
import { PriceController } from '../src/main/controllers/PriceController'
import { parsePrice } from '../src/main/services/PriceService'
import { registeredApp } from './fakes'

describe('Price of DASH', () => {
  test('takes only a sensible answer', () => {
    expect(parsePrice({ dash: { usd: 30.36, usd_24h_change: 1.38 } }, 'dash', 5)).toEqual({ usd: 30.36, change: 1.38, time: 5 })
    expect(parsePrice({ dash: { usd: 30.36, usd_24h_change: null } }, 'dash', 5).change).toBeNull()

    for (const answer of [null, {}, { dash: {} }, { dash: { usd: '30' } }, { dash: { usd: -1 } }, { dash: { usd: 0 } }, 'error']) {
      expect(() => parsePrice(answer, 'dash', 5)).toThrow(/no price/)
    }
  })

  test('is asked for rarely, never when it is turned off, and never fails a refresh', async () => {
    const { app } = await registeredApp()
    const prices = new PriceController(app.context)
    let asked = 0
    let price: number | null = 30
    app.context.priceSource = async () => {
      asked++

      if (price == null) {
        throw new Error('offline')
      }

      return { usd: price, change: null, time: Date.now() }
    }
    await prices.refresh()
    await prices.refresh()
    expect([asked, app.view.price?.usd]).toEqual([1, 30])

    price = null
    Object.assign(app.context.price as object, { time: Date.now() - 10 * 60_000 })
    await prices.refresh()
    expect([asked, app.view.price?.usd]).toEqual([2, 30])
    Object.assign(app.context.price as object, { time: Date.now() - 2 * 60 * 60_000 })
    await prices.refresh()
    expect([asked, app.view.price]).toEqual([3, null])

    await app.treasury.updateSettings({ ...app.view.settings, showPrice: false })
    await prices.refresh()
    expect([asked, app.view.price]).toEqual([3, null])
  })
})
