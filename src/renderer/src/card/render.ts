import jsQR from 'jsqr'
import QRCode from 'qrcode'
import mono from '@fontsource-variable/jetbrains-mono/files/jetbrains-mono-latin-wght-normal.woff2?inline'
import onestCyrillic from '@fontsource-variable/onest/files/onest-cyrillic-wght-normal.woff2?inline'
import onestLatin from '@fontsource-variable/onest/files/onest-latin-wght-normal.woff2?inline'
import type { CardDesign } from '../../../shared/types'
import mark from '../mark.svg?raw'
import css from './default.css?raw'
import html from './default.html?raw'

export const CARD_WIDTH = 1080
export const CARD_HEIGHT = 1350

export const DEFAULT_DESIGN: CardDesign = { html, css }

/** What {{name}} in the HTML is replaced with */
export interface CardValues {
  treasury: string
  kind: string
  link: string
  network: string
}

export interface Card {
  png: Blob
  /** The same for the preview, the page may show only data addresses */
  url: string
  /** The code was read back from the finished picture */
  readable: boolean
}

const FONTS = [
  `@font-face { font-family: Onest; font-weight: 100 900; src: url(${onestCyrillic}); unicode-range: U+0301, U+0400-045F, U+0490-0491, U+04B0-04B1, U+2116; }`,
  `@font-face { font-family: Onest; font-weight: 100 900; src: url(${onestLatin}); unicode-range: U+0000-00FF, U+0131, U+0152-0153, U+2000-206F, U+20AC, U+2122, U+2212; }`,
  `@font-face { font-family: 'JetBrains Mono'; font-weight: 100 800; src: url(${mono}); }`
].join('\n')

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escape = (text: string): string => text.replace(/[&<>"']/g, character => ENTITIES[character])
const dataUrl = (type: string, text: string): string => `data:${type};charset=utf-8,${encodeURIComponent(text)}`

/**
 * The design becomes an SVG image. A browser runs no scripts in an image and loads
 * nothing from outside for it, so a design from somebody else can not send the link away.
 */
async function toImage (design: CardDesign, values: CardValues): Promise<HTMLImageElement> {
  const all: Record<string, string> = {
    ...values,
    mark: dataUrl('image/svg+xml', mark),
    qr: await QRCode.toDataURL(values.link, { width: 1400, margin: 2, color: { dark: '#120f33', light: '#ffffff' } })
  }
  const filled = design.html.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => Object.hasOwn(all, name) ? escape(all[name]) : whole)
  const page = new DOMParser().parseFromString(filled, 'text/html')

  for (const text of [FONTS, design.css]) {
    const style = page.createElement('style')
    style.textContent = text
    page.body.prepend(style)
  }

  // Fonts first, then the styles of the design
  page.body.prepend(page.body.children[1])
  // XML allows fewer characters than HTML
  // eslint-disable-next-line no-control-regex
  const body = new XMLSerializer().serializeToString(page.body).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
  const image = new Image()
  image.src = dataUrl('image/svg+xml', `<svg xmlns="http://www.w3.org/2000/svg" width="${CARD_WIDTH}" height="${CARD_HEIGHT}"><foreignObject width="100%" height="100%">${body}</foreignObject></svg>`)

  try {
    await image.decode()
  } catch {
    throw new Error('This design can not be drawn, check its HTML')
  }

  return image
}

export async function renderCard (design: CardDesign, values: CardValues): Promise<Card> {
  const image = await toImage(design, values)
  const canvas = document.createElement('canvas')
  canvas.width = CARD_WIDTH
  canvas.height = CARD_HEIGHT
  const context = canvas.getContext('2d', { willReadFrequently: true })

  if (context == null) {
    throw new Error('The picture can not be drawn')
  }

  context.drawImage(image, 0, 0)
  const { data } = context.getImageData(0, 0, CARD_WIDTH, CARD_HEIGHT)
  const readable = jsQR(data, CARD_WIDTH, CARD_HEIGHT, { inversionAttempts: 'dontInvert' })?.data === values.link
  const png = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png'))

  if (png == null) {
    throw new Error('The picture can not be drawn')
  }

  return { png, url: canvas.toDataURL('image/png'), readable }
}
