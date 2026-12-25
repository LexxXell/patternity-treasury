// Draws the picture that chats and social networks show for every link of the viewer,
// and the icons for browsers that take no SVG.
//
// Usage: tsx scripts/renderPreview.ts
import { readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const font = readFileSync('node_modules/@fontsource-variable/onest/files/onest-latin-wght-normal.woff2').toString('base64')
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage({ viewport: { width: 1200, height: 630 } })
await page.setContent(`<style>@font-face { font-family: Onest; font-weight: 100 900; src: url(data:font/woff2;base64,${font}) } body { margin: 0 } svg { display: block }</style>${readFileSync('src/viewer/preview.svg', 'utf8')}`)
await page.evaluate(async () => { await document.fonts.ready })
await page.screenshot({ path: 'src/viewer/public/preview.jpg', type: 'jpeg', quality: 92 })

for (const [name, size] of [['icon-48', 48], ['icon-180', 180]] as const) {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<style>body { margin: 0 } svg { display: block; width: ${size}px; height: ${size}px }</style>${readFileSync('src/viewer/public/icon.svg', 'utf8')}`)
  await page.screenshot({ path: `src/viewer/public/${name}.png` })
}

await browser.close()
