/** The visible part of the chart. Without an end it follows the present */
export interface ChartView {
  span: number
  end: number | null
}

export interface ChartPoint {
  time: number
  balance: bigint
}

export const MIN_SPAN = 10 * 60_000
/** Closer than this part of the view to the present means the present */
const SNAP = 0.03

/** Keeps the part inside of the history, null is the whole of it */
export function clampView (span: number, end: number, start: number, now: number): ChartView | null {
  if (span >= now - start) {
    return null
  }

  const kept = Math.max(span, Math.min(MIN_SPAN, now - start))
  const last = Math.min(Math.max(end, start + kept), now)

  return { span: kept, end: now - last <= kept * SNAP ? null : last }
}

/** The moment under the cursor stays under it. The place goes from 0 to 1 */
export function zoomView (view: ChartView | null, factor: number, place: number, start: number, now: number): ChartView | null {
  const { span, end } = view ?? { span: now - start, end: null }
  const from = (end ?? now) - span
  const next = Math.max(span * factor, Math.min(MIN_SPAN, now - start))

  return clampView(next, from + span * place - next * place + next, start, now)
}

/** The balance at the left edge and every change up to the right one */
export function visiblePoints (points: ChartPoint[], from: number, to: number): ChartPoint[] {
  return points.slice(Math.max(points.findLastIndex(({ time }) => time <= from), 0)).filter(({ time }) => time <= to)
}
