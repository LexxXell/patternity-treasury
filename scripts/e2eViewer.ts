import { createReadStream, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { extname, join, resolve } from 'node:path'
import { VIEWER_URL } from '../src/shared/constants'
import { chromium, type Page } from 'playwright-core'

// Opens the built viewer with every kind of link of a testnet treasury, on a computer and on a phone.
//
// Usage: npx tsx scripts/e2eViewer.ts <screenshots> <links.json of e2eShare.ts> [address of a published viewer]

const [output, linksFile, published] = process.argv.slice(2)
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
const BASE = '/'

function check (name: string, passed: boolean, details: unknown = ''): void {
  console.log(`${passed ? 'SUCCESS' : 'FAIL'}: ${name}`, passed ? '' : details)

  if (!passed) {
    process.exitCode = 1
  }
}

async function visit (page: Page, url: string, name: string, expected: { balance: string, projects: string[] }): Promise<void> {
  const errors: string[] = []
  const hosts = new Set<string>()
  // The service limits how often it answers, and a refusal is an error in the console
  await page.route('https://api.coingecko.com/**', async route => await route.fulfill({ json: { dash: { usd: 30, usd_24h_change: 1.5 } }, headers: { 'access-control-allow-origin': '*' } }))
  const leaked: string[] = []
  // The text of the link and the bytes it stands for
  const code = url.split('#')[1].replace(/^[pu]\//, '')
  const bytes = Buffer.from(code, 'base64url')
  const secret = !url.includes('#u/')
  page.on('console', message => { if (message.type() === 'error') { errors.push(message.text()) } })
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    hosts.add(new URL(request.url()).host)

    const sent = `${request.url()}${request.postData() ?? ''}${JSON.stringify(request.headers())}`

    if (secret && (sent.includes(code.slice(0, 60)) || sent.includes(bytes.toString('hex')) || request.postDataBuffer()?.includes(bytes) === true)) {
      leaked.push(request.url())
    }
  })
  const start = Date.now()
  await page.goto(url)
  await page.getByRole('navigation').waitFor({ state: 'attached', timeout: 40_000 })
  await page.locator('.hero .amount').waitFor()
  console.log(`${name}: loaded in ${Date.now() - start} ms, hosts: ${hosts.size}`)
  const amount = (await page.locator('.hero .amount .money').first().getAttribute('title') ?? '').replace(/\D/g, '').replace(/^0+/, '')
  check(`${name}: the balance is the same as in the application`, amount === expected.balance, { amount, expected: expected.balance })
  check(`${name}: the link left the address bar`, !page.url().includes('#'))
  check(`${name}: the link was sent to nobody`, leaked.length === 0, leaked)

  for (const item of ['Overview', 'Projects', 'Wallets', 'Transactions', 'Funding Sources', 'Reports']) {
    await page.getByRole('navigation').getByRole('button', { name: item, exact: true }).click()
    await page.waitForTimeout(150)
    await page.screenshot({ path: join(output, `${name}-${item.toLowerCase().replace(' ', '-')}.png`) })
    const overflow = await page.evaluate(() => [document.documentElement, document.querySelector('.main')].some(element => element != null && element.scrollWidth > element.clientWidth + 1))
    check(`${name}: ${item} fits the width`, !overflow)

    if (item === 'Projects') {
      const names = await page.locator('.tile strong').allTextContents()
      check(`${name}: all projects are here`, expected.projects.every(project => names.includes(project)), names)
    }
  }

  await page.getByRole('navigation').getByRole('button', { name: 'Overview', exact: true }).click()
  await page.locator('.entry').first().click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(output, `${name}-transaction.png`) })
  check(`${name}: nothing can be edited or sent`, await page.locator('dialog textarea, dialog input').count() === 0 && await page.getByRole('button', { name: /^(Send|Receive|New project|New address|New source|Save note)$/ }).count() === 0)
  check(`${name}: the address of the payment is not cut`, await page.locator('.sides').evaluate(element => element.scrollWidth <= element.clientWidth))
  const stored = await page.evaluate(() => localStorage.length + sessionStorage.length + document.cookie.length)
  check(`${name}: nothing is stored in the browser`, stored === 0, stored)
  await page.keyboard.press('Escape')
  const refused = await page.evaluate(async () => await (window as unknown as { treasury: { invoke: (channel: string, input: unknown) => Promise<{ ok: boolean }> } }).treasury.invoke('send.prepare', {}))
  check(`${name}: a payment is refused below the interface too`, !refused.ok)
  check(`${name}: no console errors`, errors.length === 0, errors)
}

async function main (): Promise<void> {
  mkdirSync(output, { recursive: true })
  const root = resolve('out/viewer')
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://localhost').pathname
    const file = join(root, path === BASE ? 'index.html' : path.slice(1))

    if (!path.startsWith(BASE) || !file.startsWith(root) || !existsSync(file)) {
      response.writeHead(404).end()
      return
    }

    response.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream' })
    createReadStream(file).pipe(response)
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const address = published ?? `http://127.0.0.1:${(server.address() as AddressInfo).port}${BASE}`
  const links = JSON.parse(readFileSync(linksFile, 'utf8')) as Record<'privateUrl' | 'publicUrl' | 'closedUrl' | 'legacyUrl' | 'balance', string> & { projects: string[] }
  const at = (url: string): string => `${address}#${url.split('#')[1]}`
  const browser = await chromium.launch({ channel: 'chrome', args: process.env.VIEWER_IP != null ? [`--host-resolver-rules=MAP ${new URL(address).hostname} ${process.env.VIEWER_IP}`] : [] })

  try {
    const empty = await browser.newPage({ viewport: { width: 390, height: 844 } })
    empty.setDefaultTimeout(10_000)
    await empty.goto(address)
    const preview = await empty.locator('meta[property="og:image"]').getAttribute('content') ?? ''
    const size = await empty.evaluate(async source => {
      const image = new Image()
      image.src = source
      await image.decode()

      return `${image.naturalWidth}x${image.naturalHeight}`
    }, `.${new URL(preview).pathname}`)
    const icons = await empty.locator('link[rel~="icon"], link[rel="apple-touch-icon"]').evaluateAll(async links => await Promise.all(links.map(async link => {
      const image = new Image()
      image.src = (link as HTMLLinkElement).href
      await image.decode()

      return image.naturalWidth
    })))
    check('the tab has an icon', icons.length === 3 && icons.every(width => width > 0), icons)
    check('chats get a preview picture', preview.startsWith(VIEWER_URL) && size === '1200x630', { preview, size })
    await empty.getByLabel('Link').fill(links.privateUrl.slice(0, -4))
    await empty.getByRole('button', { name: 'Open' }).click()
    await empty.getByText('not a complete view link').waitFor()
    await empty.screenshot({ path: join(output, 'start.png') })
    check('a damaged link is explained', true)
    await empty.getByLabel('Link').fill(links.closedUrl)
    await empty.getByRole('button', { name: 'Open' }).click()
    await empty.getByText('The owner closed this link').waitFor({ timeout: 20_000 })
    check('a closed link is explained', true)
    await empty.close()

    const computer = { viewport: { width: 1280, height: 860 } }
    const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
    const open = async (name: string, url: string, options: object): Promise<void> => await visit(await (await browser.newContext(options)).newPage(), at(url), name, links)
    await Promise.all([
      open('private-desktop', links.privateUrl, computer),
      open('private-phone', links.privateUrl, phone),
      open('public-phone', links.publicUrl, phone),
      open('legacy-desktop', links.legacyUrl, computer)
    ])
  } finally {
    await browser.close()
    server.close()
  }
}

main().then(() => process.exit(), error => {
  console.error('FAIL:', error)
  process.exit(1)
})
