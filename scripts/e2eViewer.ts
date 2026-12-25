import { createReadStream, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { extname, join, resolve } from 'node:path'
import { chromium, type Page } from 'playwright-core'
import { CoreController } from '../src/main/controllers/CoreController'
import { PlatformController } from '../src/main/controllers/PlatformController'
import { ShareController } from '../src/main/controllers/ShareController'
import { TreasuryController } from '../src/main/controllers/TreasuryController'
import { TreasuryContext } from '../src/main/TreasuryContext'

// Opens the built viewer with a real link of a testnet treasury, on a computer and on a phone.
//
// Usage: npx tsx scripts/e2eViewer.ts <screenshots> <file with a testnet phrase> [address of a published viewer]

const [output, mnemonicFile, published] = process.argv.slice(2)
const PASSWORD = 'e2e test password'
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2' }
const BASE = '/'

function check (name: string, passed: boolean, details: unknown = ''): void {
  console.log(`${passed ? 'SUCCESS' : 'FAIL'}: ${name}`, passed ? '' : details)

  if (!passed) {
    process.exitCode = 1
  }
}

async function createLink (): Promise<{ code: string, balance: string, projects: string[] }> {
  const root = mkdtempSync(join(tmpdir(), 'treasury-viewer-'))
  const context = new TreasuryContext({ root })

  try {
    const core = new CoreController(context)
    await new TreasuryController(context).restore({ network: 'testnet', mnemonic: readFileSync(mnemonicFile, 'utf8').trim(), passphrase: '', password: PASSWORD, descriptor: null })
    await new PlatformController(context, core).discover(PASSWORD)
    await core.refresh()
    const view = context.view(context.requireSession())

    return { code: (await new ShareController(context).viewLink(PASSWORD)).split('#')[1], balance: view.totals.balance.toString(), projects: view.projects.map(({ name }) => name) }
  } finally {
    context.close()
    rmSync(root, { recursive: true, force: true })
  }
}

async function visit (page: Page, url: string, name: string, expected: { balance: string, projects: string[] }): Promise<void> {
  const errors: string[] = []
  const hosts = new Set<string>()
  const leaked: string[] = []
  const code = url.split('#')[1]
  page.on('console', message => { if (message.type() === 'error') { errors.push(message.text()) } })
  page.on('pageerror', error => errors.push(error.message))
  page.on('request', request => {
    hosts.add(new URL(request.url()).host)

    if (`${request.url()}${request.postData() ?? ''}${JSON.stringify(request.headers())}`.includes(code.slice(0, 60))) {
      leaked.push(request.url())
    }
  })
  const start = Date.now()
  await page.goto(url)
  await page.getByRole('navigation').waitFor({ state: 'attached', timeout: 60_000 })
  await page.locator('.hero .amount').waitFor()
  console.log(`${name}: loaded in ${Date.now() - start} ms, hosts: ${hosts.size}`)
  const amount = (await page.locator('.hero .amount .money').first().getAttribute('title') ?? '').replace(/\D/g, '').replace(/^0+/, '')
  check(`${name}: the balance is the same as in the application`, amount === expected.balance, { amount, expected: expected.balance })
  check(`${name}: the link left the address bar`, !page.url().includes('#'))
  check(`${name}: the link was sent to nobody`, leaked.length === 0, leaked)

  for (const item of ['Overview', 'Projects', 'Transactions', 'Addresses']) {
    await page.getByRole('navigation').getByRole('button', { name: item, exact: true }).click()
    await page.waitForTimeout(150)
    await page.screenshot({ path: join(output, `${name}-${item.toLowerCase()}.png`) })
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
  check(`${name}: nothing can be edited or sent`, await page.locator('dialog textarea, dialog input').count() === 0 && await page.getByRole('button', { name: /^(Send|Receive|New project|New address|Save note)$/ }).count() === 0)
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
  const expected = await createLink()
  console.log(`Link of ${address.length + 1 + expected.code.length} characters`)
  const browser = await chromium.launch({ channel: 'chrome', args: process.env.VIEWER_IP != null ? [`--host-resolver-rules=MAP ${new URL(address).hostname} ${process.env.VIEWER_IP}`] : [] })

  try {
    const empty = await browser.newPage({ viewport: { width: 390, height: 844 } })
    empty.setDefaultTimeout(10_000)
    await empty.goto(address)
    await empty.getByLabel('Link').fill(expected.code.slice(0, -9))
    await empty.getByRole('button', { name: 'Open' }).click()
    await empty.getByText('not a complete view link').waitFor()
    await empty.screenshot({ path: join(output, 'start.png') })
    check('a damaged link is explained', true)
    await empty.close()

    await Promise.all([
      visit(await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage(), `${address}#${expected.code}`, 'desktop', expected),
      visit(await (await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true })).newPage(), `${address}#${expected.code}`, 'phone', expected)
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
