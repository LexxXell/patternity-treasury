import { describe, expect, test } from 'vitest'
import { clampView, MIN_SPAN, visiblePoints, zoomView } from '../src/renderer/src/chartView'

const DAY = 86_400_000
const START = 1_790_000_000_000
const NOW = START + 100 * DAY

describe('the visible part of the balance chart', () => {
  test('the moment under the cursor stays in its place', () => {
    const view = zoomView({ span: 40 * DAY, end: START + 60 * DAY }, 0.5, 0.25, START, NOW)
    expect(view).toEqual({ span: 20 * DAY, end: START + 45 * DAY })
  })

  test('at the right edge it goes on following the present', () => {
    expect(zoomView(null, 0.5, 1, START, NOW)).toEqual({ span: 50 * DAY, end: null })
  })

  test('close to the right edge it holds on to the present, further away it does not', () => {
    expect(zoomView(null, 0.8, 0.95, START, NOW)?.end).toBeNull()
    expect(zoomView(null, 0.8, 0.5, START, NOW)?.end).toBe(START + 90 * DAY)
  })

  test('zooming out ends with the whole history', () => {
    expect(zoomView({ span: 60 * DAY, end: START + 70 * DAY }, 2, 0.5, START, NOW)).toBeNull()
  })

  test('it never leaves the history and never gets empty', () => {
    expect(clampView(10 * DAY, START - DAY, START, NOW)).toEqual({ span: 10 * DAY, end: START + 10 * DAY })
    expect(clampView(10 * DAY, NOW + DAY, START, NOW)).toEqual({ span: 10 * DAY, end: null })
    expect(zoomView(null, 0, 0.5, START, NOW)?.span).toBe(MIN_SPAN)
  })

  test('the balance before the left edge is kept', () => {
    const points = [1, 2, 3, 4].map(day => ({ time: START + day * DAY, balance: BigInt(day) }))
    expect(visiblePoints(points, START + 2.5 * DAY, START + 3.5 * DAY).map(({ balance }) => balance)).toEqual([2n, 3n])
    expect(visiblePoints(points, START + 5 * DAY, START + 6 * DAY).map(({ balance }) => balance)).toEqual([4n])
  })
})
