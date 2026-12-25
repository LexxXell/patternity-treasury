// Draws the picture that chats and social networks show for every link of the viewer.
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
await browser.close()
