// Draws the icons of the application from resources/icon.svg.
//
// Usage: tsx scripts/renderIcons.ts
import { mkdirSync, readFileSync } from 'node:fs'
import { chromium } from 'playwright-core'

const svg = readFileSync('resources/icon.svg', 'utf8')
const content = svg.replace(/<\/?svg[^>]*>/g, '')
// The grid of Apple: 824 of 1024 points with round corners
const mac = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1024 1024"><clipPath id="shape"><rect x="100" y="100" width="824" height="824" rx="185"/></clipPath><g clip-path="url(#shape)"><g transform="translate(100 100) scale(${824 / 128})">${content}</g></g></svg>`
const browser = await chromium.launch({ channel: 'chrome' })
const page = await browser.newPage()

async function draw (source: string, size: number, path: string): Promise<void> {
  await page.setViewportSize({ width: size, height: size })
  await page.setContent(`<style>body { margin: 0; background: transparent } svg { display: block; width: ${size}px; height: ${size}px }</style>${source}`)
  await page.screenshot({ path, omitBackground: true })
}

mkdirSync('build/icons', { recursive: true })

for (const size of [16, 24, 32, 48, 64, 128, 256, 512]) {
  await draw(svg, size, `build/icons/${size}x${size}.png`)
}

await draw(svg, 512, 'resources/icon.png')
await draw(mac, 1024, 'build/icon-mac.png')
await browser.close()
