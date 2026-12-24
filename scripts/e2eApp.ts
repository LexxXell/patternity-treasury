// Drives the built application like a user: creation, recovery, every screen, isolation of the renderer.
// The recovery part reads the real testnet and spends nothing.
//
// Usage: npm run build && tsx scripts/e2eApp.ts <output dir for screenshots> [testnet mnemonic file]
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'

const [output, mnemonicFile] = process.argv.slice(2)
const PASSWORD = 'e2e test password'
const root = resolve(import.meta.dirname, '..')
mkdirSync(output, { recursive: true })

function check (name: string, passed: boolean, details: unknown = ''): void {
  console.log(`${passed ? 'SUCCESS' : 'FAIL'}: ${name}`, passed ? '' : details)

  if (!passed) {
    process.exitCode = 1
  }
}

async function launch (profile: string): Promise<{ app: ElectronApplication, page: Page, errors: string[] }> {
  const app = await _electron.launch({
    executablePath: join(root, 'node_modules/electron/dist/electron'),
    args: [root, `--user-data-dir=${profile}`, ...(process.env.E2E_VISIBLE == null ? ['--ozone-platform=headless'] : [])]
  })
  const page = await app.firstWindow()
  const errors: string[] = []
  page.on('console', message => { if (message.type() === 'error') { errors.push(message.text()) } })
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(20_000)
  await page.waitForSelector('h1')

  return { app, page, errors }
}

async function create (): Promise<void> {
  const profile = mkdtempSync(join(tmpdir(), 'patternity-treasury-ui-'))
  const { app, page, errors } = await launch(profile)

  try {
    await page.screenshot({ path: join(output, '01-start.png') })
    await page.getByRole('button', { name: /Create new treasury/ }).click()
    await page.getByRole('button', { name: 'Generate 24 words' }).click()
    await page.locator('.phrase li').first().waitFor()
    const words = await page.locator('.phrase li').allTextContents()
    check('24 words are shown', words.length === 24)
    await page.getByRole('button', { name: 'I wrote it down' }).click()

    await page.locator('.grid-3').waitFor()

    for (const label of await page.locator('.grid-3 .label').allTextContents()) {
      await page.getByLabel(label, { exact: true }).fill(words[Number(label.split(' ')[1]) - 1])
    }

    await page.getByLabel('Treasury name').fill('Patternity')
    await page.getByLabel('Network').selectOption('testnet')
    await page.locator('input[type=password]').nth(0).fill(PASSWORD)
    await page.locator('input[type=password]').nth(1).fill('different password')
    await page.getByRole('button', { name: 'Create treasury' }).click()
    check('different passwords are refused', await page.getByRole('alert').textContent() === 'The master passwords are different')
    await page.locator('input[type=password]').nth(1).fill(PASSWORD)
    await page.getByRole('button', { name: 'Create treasury' }).click()
    await page.getByRole('navigation').waitFor()

    await page.getByRole('button', { name: 'Projects', exact: true }).click()

    for (const name of ['Patternity', 'EngiScrolls', 'DashABC', 'Ebiks']) {
      await page.getByRole('button', { name: 'New project' }).click()
      await page.getByLabel('Name').fill(name)
      await page.getByRole('button', { name: 'Save' }).click()
      await page.getByRole('dialog').waitFor({ state: 'detached' })
    }

    await page.locator('.tile').first().click()
    await page.getByRole('button', { name: 'New address' }).click()
    await page.getByLabel('Label').fill('Donations 2027')
    await page.getByRole('button', { name: 'Save' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.getByText('Donations 2027').click()
    await page.locator('img.qr').waitFor()
    const address = await page.locator('.select').textContent()
    check('testnet address with a QR code', /^y[1-9A-Za-z]{33}$/.test(address ?? ''), address)
    await page.screenshot({ path: join(output, '02-address.png') })
    await page.keyboard.press('Escape')

    const csv = join(profile, 'report.csv')
    await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as never }, csv)
    await page.getByRole('button', { name: 'Addresses' }).last().click()
    await page.getByText(/Saved to/).waitFor()
    check('CSV has the address', readFileSync(csv, 'utf8').includes(address ?? '-'))

    await page.getByRole('button', { name: 'Close treasury' }).click()
    await page.locator('input[type=password]').fill(PASSWORD)
    await page.getByRole('button', { name: 'Open', exact: true }).click()
    await page.getByRole('navigation').waitFor()
    await page.getByRole('button', { name: 'Projects', exact: true }).click()
    check('projects survive closing', await page.locator('.tile').count() === 4)

    check('no console errors', errors.length === 0, errors)
    // Provokes errors of the Content Security Policy on purpose
    await isolation(app, page)

    const phrase = words.slice(0, 4).join(' ')
    const leaked = readdirSync(profile, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
      .filter(entry => { const text = readFileSync(join(entry.parentPath, entry.name)).toString('latin1'); return text.includes(phrase) || text.includes(PASSWORD) || (entry.name !== 'report.csv' && text.includes('Donations 2027')) })
    check('no secret or label in the whole profile', leaked.length === 0, leaked.map(entry => entry.name))
  } finally {
    await app.close()
    rmSync(profile, { recursive: true, force: true })
  }
}

async function isolation (app: ElectronApplication, page: Page): Promise<void> {
  // esbuild wraps functions into this helper, the page does not have it
  await page.evaluate('globalThis.__name = value => value')
  const result = await page.evaluate(async () => {
    const bridge = (window as any).treasury
    const attempt = async (work: () => Promise<unknown>): Promise<string> => await work().then(value => JSON.stringify(value), error => `blocked: ${error.message}`)

    return {
      node: typeof (window as any).require + typeof (window as any).process + typeof (window as any).Buffer,
      bridge: Object.keys(bridge).sort().join(),
      unknown: await attempt(() => bridge.invoke('__proto__', null)),
      invalid: await attempt(() => bridge.invoke('address.create', { projectId: null, label: 'x', purpose: 'x', description: '', index: 5 })),
      negative: await attempt(() => bridge.invoke('send.prepare', { source: { projectIds: [null], addressIds: [] }, recipient: 'x', amount: -1n, allowMixing: true, note: '', category: '' })),
      link: await attempt(() => bridge.invoke('app.openLink', { kind: 'website', value: 'file:///etc/passwd' })),
      network: await attempt(async () => (await fetch('https://example.com')).status),
      file: await attempt(async () => (await fetch('file:///etc/passwd')).status),
      escape: await attempt(async () => (await fetch('app://treasury/..%2f..%2fpackage.json')).status),
      code: (() => { try { return String((0, eval)('1+1')) } catch { return 'blocked' } })(),
      popup: window.open('https://example.com') == null
    }
  })
  check('renderer has no Node.js', result.node === 'undefinedundefinedundefined', result.node)
  check('bridge exposes two functions', result.bridge === 'invoke,onChange', result.bridge)
  check('unknown channel is refused', result.unknown.includes('Unknown operation'), result.unknown)
  check('extra fields are refused', result.invalid.includes('"ok":false'), result.invalid)
  check('negative amount is refused', result.negative.includes('greater than zero'), result.negative)
  check('only https links', result.link.includes('Only https'), result.link)
  check('no network, files, eval or popups', [result.network, result.file, result.escape, result.code].every(value => value.startsWith('blocked')) && result.popup, result)
  const before = page.url()
  await page.evaluate(() => { location.href = 'https://example.com' })
  await page.waitForTimeout(500)
  check('navigation is blocked', page.url() === before && await page.getByRole('navigation').count() === 1, page.url())
  const preferences = await app.evaluate(({ BrowserWindow }) => {
    const { sandbox, contextIsolation, nodeIntegration, webSecurity } = (BrowserWindow.getAllWindows()[0].webContents as any).getLastWebPreferences()

    return { sandbox, contextIsolation, nodeIntegration, webSecurity }
  })
  check('sandbox and isolation are on', JSON.stringify(preferences) === '{"sandbox":true,"contextIsolation":true,"nodeIntegration":false,"webSecurity":true}', preferences)
}

async function recover (): Promise<void> {
  const profile = mkdtempSync(join(tmpdir(), 'patternity-treasury-ui-'))
  const { app, page, errors } = await launch(profile)

  try {
    await page.getByRole('button', { name: /Restore treasury/ }).click()
    await page.getByLabel('Recovery phrase').fill(readFileSync(mnemonicFile, 'utf8').trim())
    await page.getByLabel('Network').selectOption('testnet')
    await page.locator('input[type=password]').nth(1).fill(PASSWORD)
    await page.locator('input[type=password]').nth(2).fill(PASSWORD)
    await page.getByRole('button', { name: 'Restore', exact: true }).click()
    await page.getByText('Finish the recovery').waitFor()
    await page.screenshot({ path: join(output, '03-recovery.png'), fullPage: true })
    await page.locator('form input[type=password]').fill(PASSWORD)
    await page.getByRole('button', { name: 'Find on Platform' }).click()
    await page.getByText('Finish the recovery').waitFor({ state: 'detached', timeout: 45_000 })
    await page.getByText(/Balances: just now/).waitFor({ timeout: 45_000 })
    await page.waitForTimeout(500)
    await page.screenshot({ path: join(output, '04-overview.png') })

    for (const [index, name] of ['Projects', 'Addresses', 'Transactions', 'Platform', 'Settings'].entries()) {
      await page.getByRole('navigation').getByRole('button', { name: new RegExp(`^${name}`) }).click()
      await page.waitForTimeout(200)
      await page.screenshot({ path: join(output, `0${index + 5}-${name.toLowerCase()}.png`) })
    }

    await page.getByRole('navigation').getByRole('button', { name: 'Projects' }).click()
    check('projects are restored', await page.locator('.tile').count() === 4)
    await page.locator('.tile', { hasText: 'DashABC' }).click()
    check('the proposal is restored', await page.getByText('DashABC January 2027').count() === 1)
    await page.screenshot({ path: join(output, '10-project.png') })

    // Only the check, nothing is registered
    await page.getByRole('button', { name: 'Register name' }).click()
    await page.getByRole('dialog').getByLabel('Name').fill('dashabc')
    await page.getByRole('button', { name: 'Check', exact: true }).click()
    await page.getByText('dashabc.dash').first().waitFor()
    check('a contested name shows its price', await page.getByText(/costs 0.1 DASH more/).count() === 1)
    await page.screenshot({ path: join(output, '12-name.png') })
    await page.keyboard.press('Escape')
    await page.getByRole('button', { name: /All projects/ }).click()
    await page.locator('.tile', { hasText: 'Ebiks' }).click()
    check('the name is restored', await page.getByText('ebiks2027.dash').count() === 1)
    await page.screenshot({ path: join(output, '13-names.png') })
    await page.getByRole('button', { name: /All projects/ }).click()
    await page.locator('.tile', { hasText: 'DashABC' }).click()

    // Prepared and shown, never confirmed
    await page.getByRole('button', { name: 'Send from project' }).click()
    await page.getByLabel('Recipient address').fill('yXMdWkpWrn2zhc8a4npbL3k5Ya8wBKAkSS')
    await page.getByLabel('Amount, DASH').fill('0.01')
    await page.getByRole('button', { name: 'Review' }).click()
    await page.getByText('Check the payment').waitFor()
    await page.screenshot({ path: join(output, '11-send.png') })
    check('the preview names the project', await page.locator('.modal td', { hasText: 'DashABC' }).count() > 0)
    check('no console errors', errors.length === 0, errors)
  } finally {
    await app.close()
    rmSync(profile, { recursive: true, force: true })
  }
}

Promise.all([create(), mnemonicFile != null ? recover() : null]).then(() => process.exit(), error => {
  console.error('FAIL:', error)
  process.exit(1)
})
