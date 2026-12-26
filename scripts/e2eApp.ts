// Drives the built application like a user: creation, recovery, every screen, isolation of the renderer.
// The recovery parts read the real testnet, `sharing` also creates and closes one link there.
//
// Usage: npm run build && tsx scripts/e2eApp.ts <output dir for screenshots> [testnet mnemonic file]
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import electron from 'electron'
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
    // Outside of Electron the package exports the path of its program
    executablePath: electron as unknown as string,
    args: [root, ...(process.env.E2E_SCALE != null ? [`--force-device-scale-factor=${process.env.E2E_SCALE}`] : []), `--user-data-dir=${profile}`, ...(process.env.E2E_VISIBLE == null && process.platform === 'linux' ? ['--ozone-platform=headless'] : [])]
  })
  const page = await app.firstWindow()
  const errors: string[] = []
  page.on('console', message => { if (message.type() === 'error') { errors.push(message.text()) } })
  page.on('pageerror', error => errors.push(error.message))
  page.setDefaultTimeout(20_000)
  await page.waitForSelector('h1')
  await resize(app, 1320, 860)

  return { app, page, errors }
}

async function resize (app: ElectronApplication, width: number, height: number): Promise<void> {
  await app.evaluate(({ BrowserWindow }, [width, height]) => { BrowserWindow.getAllWindows()[0].setContentSize(width, height) }, [width, height])
}

/** Nothing may be wider than the window, a cut amount is a wrong amount */
async function fits (page: Page, name: string): Promise<void> {
  const wide = await page.evaluate(() => Array.from(document.querySelectorAll('.main, .main > div, dialog, .dialog-body, .card, .welcome')).filter(element => element.scrollWidth > element.clientWidth + 1).map(element => element.className))
  check(`${name} fits the window`, wide.length === 0, wide)
}

const open = async (page: Page, name: string): Promise<void> => await page.getByRole('navigation').getByRole('button', { name, exact: true }).first().click()

async function create (): Promise<void> {
  const profile = mkdtempSync(join(tmpdir(), 'patternity-treasury-ui-'))
  const { app, page, errors } = await launch(profile)

  try {
    await page.screenshot({ path: join(output, '01-start.png') })
    await page.getByRole('button', { name: /Create a treasury/ }).click()
    await page.getByRole('button', { name: 'Show the phrase' }).click()
    await page.locator('.phrase li').first().waitFor()
    const words = await page.locator('.phrase li').allTextContents()
    check('24 words are shown', words.length === 24)
    await page.getByRole('button', { name: 'I wrote it down' }).click()
    await page.locator('.grid-3').waitFor()
    check('the phrase left the screen', await page.locator('.phrase').count() === 0)

    for (const label of await page.locator('.grid-3 .label').allTextContents()) {
      await page.getByLabel(label, { exact: true }).fill(words[Number(label.split(' ')[1]) - 1])
    }

    await page.getByRole('button', { name: 'Continue' }).click()
    await page.getByLabel('Treasury name').fill('Patternity')
    await page.getByLabel('Network').selectOption('testnet')
    await page.locator('input[type=password]').nth(0).fill(PASSWORD)
    await page.locator('input[type=password]').nth(1).fill('different password')
    check('different passwords are refused', await page.getByText('The passwords are different').count() === 1 && await page.getByRole('button', { name: 'Create treasury' }).isDisabled())
    await page.screenshot({ path: join(output, '02-create.png') })
    await page.locator('input[type=password]').nth(1).fill(PASSWORD)
    await page.getByRole('button', { name: 'Create treasury' }).click()
    await page.getByRole('navigation').waitFor()
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(output, '03-first-steps.png') })

    for (const name of ['Patternity', 'EngiScrolls', 'DashABC', 'Ebiks']) {
      await page.getByRole('button', { name: 'Add project' }).click()
      await page.getByRole('dialog').getByLabel('Name').fill(name)
      await page.getByRole('button', { name: 'Create project' }).click()
      await page.getByRole('dialog').waitFor({ state: 'detached' })
    }

    await open(page, 'Projects')
    await page.locator('.tile').first().click()
    await page.getByRole('tab', { name: 'Addresses' }).click()
    await page.getByRole('button', { name: 'New address' }).click()
    await page.getByLabel('Label').fill('Donations 2027')
    await page.getByRole('button', { name: 'Create address' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.getByText('Donations 2027').click()
    await page.locator('img.qr').waitFor()
    const address = await page.locator('.select').getAttribute('aria-label')
    check('testnet address with a QR code', /^y[1-9A-Za-z]{33}$/.test(address ?? ''), address)
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(output, '04-address.png') })
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'detached' })

    const csv = join(profile, 'report.csv')
    await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as never }, csv)
    await page.getByRole('button', { name: 'Export' }).click()
    await page.locator('.popover').getByRole('button', { name: 'Addresses' }).click()
    await page.getByText(/Saved to/).waitFor()
    check('CSV has the address', readFileSync(csv, 'utf8').includes(address ?? '-'))

    await page.getByRole('button', { name: 'Close treasury' }).click()
    await page.getByRole('button', { name: /Actions for/ }).click()
    await page.getByRole('button', { name: /Remove from/ }).click()
    check('removal needs the code', await page.getByRole('dialog').getByRole('button', { name: 'Remove from this computer' }).isDisabled())
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({ state: 'detached' })
    await page.getByRole('button', { name: /Actions for/ }).click()
    await page.getByRole('button', { name: /Rename/ }).click()
    await page.getByRole('dialog').getByLabel('Name').fill('Main wallet')
    await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
    await page.getByText('Main wallet').waitFor()
    await page.waitForTimeout(250)
    await page.screenshot({ path: join(output, '05-sign-in.png') })
    await page.locator('input[type=password]').fill('wrong password')
    await page.getByRole('button', { name: 'Open', exact: true }).click()
    await page.getByText('Master password is wrong').waitFor()
    check('the password can be typed again at once', await page.locator('.cover').count() === 0 && await page.locator('input[type=password]').evaluate(element => element === document.activeElement))
    await page.keyboard.type(PASSWORD)
    // The panel has to stay until the treasury is shown, without a flash of the form
    await page.evaluate(() => {
      const seen: string[] = []
      Object.assign(window, { seen })
      new MutationObserver(() => {
        const state = document.querySelector('.cover') != null ? 'cover' : document.querySelector('.welcome') != null ? 'form' : 'treasury'

        if (seen.at(-1) !== state) {
          seen.push(state)
        }
      }).observe(document.body, { childList: true, subtree: true, attributes: true })
    })
    await page.keyboard.press('Enter')
    await page.locator('.cover').waitFor()
    await page.waitForTimeout(160)
    await page.screenshot({ path: join(output, '05-opening.png') })
    await page.getByRole('navigation').waitFor()
    const seen = await page.evaluate(() => (window as unknown as { seen: string[] }).seen.filter((state, index) => index > 0 || state !== 'form'))
    check('opening is covered until the treasury is shown', seen.join() === 'cover,treasury', seen)
    await open(page, 'Projects')
    check('projects survive closing', await page.locator('.tile').count() === 4)

    check('no console errors', errors.length === 0, errors)
    // Provokes errors of the Content Security Policy on purpose
    await isolation(app, page)

    // Everything is on the disk only after the exit, and Windows locks the files until then
    await app.close()
    const phrase = words.slice(0, 4).join(' ')
    const leaked = readdirSync(profile, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
      .filter(entry => { const text = readFileSync(join(entry.parentPath, entry.name)).toString('latin1'); return text.includes(phrase) || text.includes(PASSWORD) || (entry.name !== 'report.csv' && text.includes('Donations 2027')) })
    check('no secret or label in the whole profile', leaked.length === 0, leaked.map(entry => entry.name))
  } finally {
    await app.close()
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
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

/** Opens the testnet treasury from its phrase, each part of the check in an own window and profile */
async function restored (run: (app: ElectronApplication, page: Page) => Promise<void>): Promise<void> {
  const profile = mkdtempSync(join(tmpdir(), 'patternity-treasury-ui-'))
  const { app, page, errors } = await launch(profile)

  try {
    await page.getByRole('button', { name: /Restore from a phrase/ }).click()
    await page.getByLabel('Recovery phrase').fill(readFileSync(mnemonicFile, 'utf8').trim())
    await page.getByLabel('Network').selectOption('testnet')
    await page.locator('input[type=password]').nth(0).fill(PASSWORD)
    await page.locator('input[type=password]').nth(1).fill(PASSWORD)
    await page.screenshot({ path: join(output, `06-restore-${run.name}.png`) })
    await page.getByRole('button', { name: 'Restore', exact: true }).click()
    await page.getByText('Looking for your projects').waitFor()
    // The password is asked once, the search starts by itself
    await page.getByText('Looking for your projects').waitFor({ state: 'detached', timeout: 60_000 })
    check(`${run.name}: the recovery finishes by itself`, await page.getByText('Finish the recovery').count() === 0)
    await page.getByText(/Updated just now/).waitFor({ timeout: 45_000 })
    await page.waitForTimeout(500)
    await run(app, page)
    // The hostile design of `sharing` has an event handler, the refusal is reported here
    const unexpected = errors.filter(error => run !== sharing || !error.startsWith('Executing inline event handler violates'))
    check(`${run.name}: no console errors`, unexpected.length === 0, unexpected)
  } finally {
    await app.close()
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
  }
}

/** The recipient is an example here, the real one is checked by e2eShare.ts. Nothing is sent */
async function donation (app: ElectronApplication, page: Page): Promise<void> {
  await open(page, 'Settings')
  await page.getByRole('tab', { name: 'About' }).click()
  await page.getByRole('button', { name: 'Support Patternity' }).click()
  await page.getByText(/Donations are not available on testnet yet/).waitFor()
  check('without a recipient nothing can be donated', await page.getByRole('dialog').getByRole('textbox').count() === 0 && await page.getByRole('button', { name: 'Review' }).count() === 0)
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '36-donation-off.png') })
  await page.getByRole('dialog').getByRole('button', { name: 'Close', exact: true }).last().click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })

  const address = 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U'
  await app.evaluate(({ ipcMain }, address) => {
    type Handler = (event: unknown, channel: string, input: never) => Promise<unknown>
    const original = (ipcMain as unknown as { _invokeHandlers: Map<string, Handler> })._invokeHandlers.get('treasury') as Handler
    const dash = { chain: 'dash', token: null, name: 'Dash', symbol: 'DASH', decimals: 8, coinGeckoId: 'dash' }
    ipcMain.removeHandler('treasury')
    ipcMain.handle('treasury', async (event, channel: string, input) => {
      if (channel === 'donation.recipients') {
        return { ok: true, value: [{ organization: 'Example', network: 'testnet', asset: dash, address }] }
      }

      if (channel === 'donation.prepare') {
        const { projectId, amount } = input as { projectId: string | null, amount: bigint }

        return await original(event, 'send.prepare', { source: { projectIds: [projectId], addressIds: [] }, recipient: address, amount, allowMixing: false, note: '', category: 'Donation' } as never)
      }

      return await original(event, channel, input as never)
    })
  }, address)
  await page.getByRole('button', { name: 'Support Patternity' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByLabel('Amount').fill('9999999')
  check('a donation above the balance is refused', await dialog.getByText(/^Only [\d.\s]+ DASH available/).count() === 1 && await dialog.getByRole('button', { name: 'Review' }).isDisabled())
  await dialog.getByText('Treasury reserve').click()
  await dialog.getByLabel('Amount').fill('0.01')
  await fits(page, 'Donation')
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '37-donation.png') })
  await dialog.getByRole('button', { name: 'Review' }).click()
  await page.getByText('Check the payment').waitFor()
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '38-donation-review.png') })
  check('the donation shows its recipient, fee and total before the password', await dialog.getByText('Example').count() === 1 && await dialog.getByText('Network fee').count() === 1 && await dialog.getByText('Total', { exact: true }).count() === 1 && await dialog.getByRole('button', { name: /^Send 0.01/ }).isDisabled())
  await page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'detached' })
}

async function screens (app: ElectronApplication, page: Page): Promise<void> {
  for (const [index, name] of ['Overview', 'Projects', 'Wallets', 'Transactions', 'Funding Sources', 'Reports', 'Settings'].entries()) {
    await open(page, name)
    await page.waitForTimeout(150)
    await page.screenshot({ path: join(output, `${index + 10}-${name.toLowerCase().replace(' ', '-')}.png`) })
    await resize(app, 860, 560)
    await page.waitForTimeout(150)
    await fits(page, name)
    await page.screenshot({ path: join(output, `${index + 10}-${name.toLowerCase().replace(' ', '-')}-small.png`) })
    await resize(app, 1320, 860)
  }

  check('the main navigation is complete', (await page.locator('.side .menu').first().getByRole('button').allTextContents()).join() === 'Overview,Projects,Wallets,Transactions,Funding Sources,Reports,Settings')
  await open(page, 'Wallets')
  await page.getByRole('tab', { name: 'Addresses' }).click()
  await fits(page, 'Addresses')
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(output, '32-addresses.png') })

  await open(page, 'Funding Sources')
  await page.getByRole('row').filter({ hasText: 'DashABC January 2027' }).click()
  const details = page.getByRole('dialog')
  check('a proposal keeps its hash, its page and its payments', await details.getByText('ab'.repeat(32)).count() === 1 && await details.getByRole('button', { name: 'Open the proposal' }).count() === 1 && await details.getByText('Dash DAO Proposal').count() === 1)
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '33-funding-details.png') })
  await page.keyboard.press('Escape')
  await details.waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'New source' }).click()
  check('a proposal hash is asked only of a DAO proposal', await page.getByLabel('Proposal hash').count() === 0)
  await page.getByRole('dialog').getByLabel('Project').selectOption({ label: 'EngiScrolls' })
  await page.getByRole('dialog').getByLabel('Name').fill('Open source grant')
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '34-funding-new.png') })
  check('a new source gets an address of its own', await page.getByLabel('Receiving address').inputValue() === 'new')
  await page.getByRole('button', { name: 'Add source' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.getByLabel('Type').selectOption({ label: 'External Grant' })
  check('sources are filtered by type', await page.locator('tbody tr').count() === 1 && await page.locator('tbody tr', { hasText: 'Open source grant' }).count() === 1)

  await open(page, 'Settings')
  await page.getByRole('tab', { name: 'Dash Platform' }).click()
  await fits(page, 'Dash Platform')
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(output, '35-platform.png') })
  await donation(app, page)
  await page.getByRole('tab', { name: 'Security' }).click()
  check('the dust filter is on', await page.getByLabel('Dust limit').inputValue() === '0.0001')
  await page.screenshot({ path: join(output, '16-security.png') })
  await page.getByRole('button', { name: 'Set PIN…' }).click()
  await page.getByLabel('Master password').fill(PASSWORD)
  await page.getByLabel('New PIN').fill('2580')
  await page.getByLabel('Repeat the PIN').fill('2580')
  await page.getByLabel('Limit what the PIN can spend').check()
  await page.getByRole('textbox', { name: /^Limit/ }).fill('0.02')
  await fits(page, 'PIN')
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '17-pin.png') })
  await page.getByRole('button', { name: 'Save PIN' }).click()
  await page.getByText('It works now').waitFor()
  await page.screenshot({ path: join(output, '18-pin-set.png') })
  await open(page, 'Overview')
  await page.locator('.chart').hover()

  for (const share of [0.02, 0.4, 0.98]) {
    const chart = await page.locator('.chart').boundingBox()
    await page.mouse.move((chart?.x ?? 0) + (chart?.width ?? 0) * share, (chart?.y ?? 0) + 40)
    const tip = await page.locator('.tip').boundingBox()
    const card = await page.locator('.hero').boundingBox()
    check(`the balance of a moment is readable at ${share * 100}%`, tip != null && card != null &&
      tip.x >= card.x && tip.y >= card.y && tip.x + tip.width <= card.x + card.width && tip.y + tip.height <= card.y + card.height, { tip, card })
    await page.screenshot({ path: join(output, `19-chart-${share * 100}.png`) })
  }

  await page.locator('.entry').filter({ hasText: / to y/ }).first().click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(output, '20-transaction.png') })
  check('the other side of the payment is shown', await page.locator('dialog section').getByText(/^(To|From)$/).count() === 1)
  check('its address takes one line', await page.locator('.sides .chunks').first().evaluate(element => new Set(Array.from(element.children).map(part => part.getBoundingClientRect().top)).size === 1))
  await fits(page, 'Transaction')
  await page.getByLabel('Category').hover()
  await page.screenshot({ path: join(output, '20-transaction-hover.png') })
  const selected = await page.evaluate(() => {
    getSelection()?.selectAllChildren(document.body)

    return getSelection()?.toString() ?? ''
  })
  check('only the details can be selected', /[0-9a-f]{64}/.test(selected) && /\by[1-9A-HJ-NP-Za-km-z]{33}\b/.test(selected) && !selected.includes('Close treasury') && !selected.includes('Total balance'), selected)
  await page.evaluate(() => getSelection()?.removeAllRanges())
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.getByRole('button', { name: 'Receive', exact: true }).click()
  await page.getByRole('dialog').getByLabel('Receive to').selectOption({ label: 'DashABC' })
  await page.locator('img.qr').waitFor()
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '21-receive.png') })
  await page.keyboard.press('Escape')

  await open(page, 'Projects')
  check('projects are restored', await page.locator('.tile').count() === 4)
  await page.locator('.tile', { hasText: 'DashABC' }).click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(output, '22-project.png') })
  // Shown, not turned on
  await page.getByRole('button', { name: 'Project actions' }).click()
  await page.getByRole('button', { name: 'Return change to the same address…' }).click()
  await fits(page, 'Change address')
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '22-change.png') })
  check('the change setting needs the master password', await page.getByRole('button', { name: 'Turn on' }).isDisabled())
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.getByRole('tab', { name: 'Funding sources' }).click()
  check('the proposal of an earlier version is a funding source', await page.getByText('DashABC January 2027').count() === 1)

  // Only the check, nothing is registered
  await page.getByRole('tab', { name: 'Names' }).click()
  await page.getByRole('button', { name: 'Register name' }).click()
  await page.getByRole('dialog').getByLabel('Name').fill('dashabc')
  await page.getByRole('button', { name: 'Check', exact: true }).click()
  await page.getByText(/^Available/).waitFor()
  check('a contested name shows its price', await page.getByText(/costs 0.1 DASH more/).count() === 1)
  await resize(app, 860, 560)
  await page.waitForTimeout(150)
  check('the main button is on the screen', await page.getByRole('dialog').getByRole('button', { name: 'Register', exact: true }).evaluate(element => element.getBoundingClientRect().bottom <= innerHeight))
  await page.screenshot({ path: join(output, '23-name.png') })
  await resize(app, 1320, 860)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await open(page, 'Projects')
  await page.locator('.tile', { hasText: 'Ebiks' }).click()
  await page.getByRole('tab', { name: 'Names' }).click()
  check('the name is restored', await page.getByText('ebiks2027.dash').count() === 1)
  await page.screenshot({ path: join(output, '24-names.png') })
  await open(page, 'Projects')
  await page.locator('.tile', { hasText: 'DashABC' }).click()

  // Prepared and shown, never confirmed
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  const choose = page.getByRole('button', { name: 'Choose a recipient' })
  await choose.click()
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '25-recipients.png') })
  await fits(page, 'List of recipients')
  check('the paying project is not offered', await page.locator('.recipients button', { hasText: 'DashABC' }).isDisabled())
  await page.keyboard.press('Escape')
  check('Escape closes only the list', await page.locator('.recipients').count() === 0 && await page.getByRole('dialog').count() === 1)
  await choose.click()
  await page.locator('.recipients button', { hasText: 'Patternity' }).click()
  const picked = await page.getByLabel('Recipient address').inputValue()
  check('a project fills in its address', /^y\w{33}$/.test(picked) && await page.locator('.owner', { hasText: 'Patternity' }).count() === 1, picked)
  await page.getByLabel('Amount').fill('0.01')
  await page.getByRole('button', { name: 'Review' }).click()
  await page.getByText('A transfer inside the treasury.').waitFor()
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '25-inside.png') })
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  // A contact is saved, found by its name and told from a similar address
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await open(page, 'Wallets')
  await page.getByRole('tab', { name: 'Contacts' }).click()
  await page.getByRole('button', { name: 'New contact' }).click()
  await page.getByLabel('Name', { exact: true }).fill('Design studio')
  await page.getByLabel(/^Address/).fill('yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U')
  await page.getByLabel('Note', { exact: true }).fill('Monthly invoice')
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '28-contact.png') })
  await page.getByRole('button', { name: 'Add contact' }).click()
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.locator('tr', { hasText: 'Design studio' }).click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(output, '29-contact-details.png') })
  await fits(page, 'Details of a contact')
  await page.getByRole('dialog').getByRole('button', { name: 'Send' }).click()
  check('a contact is paid from its page', await page.getByLabel('Recipient address').inputValue() === 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U')
  await page.getByLabel('Recipient address').fill('desi')
  check('letters of a name find the contact', await page.locator('.recipients button').count() === 1)
  await page.waitForTimeout(150)
  await page.screenshot({ path: join(output, '30-search.png') })
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  check('a contact is picked with the keyboard', await page.getByLabel('Recipient address').inputValue() === 'yjSvwyLB5X4dqQqVMPMu6UdrFpYZ3u9v5U' && await page.locator('.owner', { hasText: 'Design studio' }).count() === 1)
  await page.getByLabel('Recipient address').fill('yjSvAAAAAAAAAAAAAAAAAAAAAAAAAAAv5U')
  await page.waitForTimeout(150)
  await page.screenshot({ path: join(output, '31-lookalike.png') })
  check('a similar address is not taken for the contact', await page.getByText('This is not the address of Design studio.').count() === 1)
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await open(page, 'Projects')
  await page.locator('.tile', { hasText: 'DashABC' }).click()
  await page.getByRole('button', { name: 'Send', exact: true }).click()
  await page.getByLabel('Recipient address').fill('XdAUmwtig27HBG6WfYyHAzP8n6XC9jESEw')
  check('an address of another network is refused', await page.getByText('Not a testnet address').count() === 1)
  await page.getByLabel('Recipient address').fill('yXMdWkpWrn2zhc8a4npbL3k5Ya8wBKAkSS')
  await page.getByLabel('Amount').fill('9999999')
  check('more than the project has is refused', await page.getByText(/^Only [\d.\s]+ DASH available/).count() === 1 && await page.getByRole('button', { name: 'Review' }).isDisabled())
  await page.getByLabel('Amount').fill('0.01')
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '25-send.png') })
  await page.getByRole('button', { name: 'Review' }).click()
  await page.getByText('Check the payment').waitFor()
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, '26-review.png') })
  check('the preview names the project', await page.locator('dialog dd', { hasText: 'DashABC' }).count() > 0)
  // A wrong PIN is refused before the signature, so nothing is sent
  await page.getByLabel('PIN', { exact: true }).fill('1379')
  await page.locator('dialog button.primary').click()
  await page.getByText('The PIN is wrong, 2 attempts left').waitFor()
  await page.screenshot({ path: join(output, '27-wrong-pin.png') })
  await page.getByRole('button', { name: 'Use master password' }).click()
  check('the master password can replace the PIN', await page.getByLabel('Master password').inputValue() === '')
}

/** The only writes: one private link is created and closed */
async function sharing (app: ElectronApplication, page: Page): Promise<void> {
  await open(page, 'Settings')
  await page.getByRole('tab', { name: 'Sharing' }).click()
  await fits(page, 'Sharing')
  // Left from an interrupted run
  await page.waitForTimeout(2_000)
  const link = page.getByRole('row').filter({ hasText: 'UI check' })

  if (await link.count() === 0) {
    await page.getByRole('button', { name: 'New link…' }).click()
    await page.getByPlaceholder('Auditor').fill('UI check')
    await page.getByLabel('Master password').fill(PASSWORD)
    await page.getByRole('button', { name: 'Create link' }).click()
  } else {
    await link.getByRole('button', { name: 'Show link' }).click()
    await page.getByLabel('Master password').fill(PASSWORD)
    await page.locator('dialog button.primary').click()
  }

  await page.locator('.card-preview img').waitFor()
  const address = await page.getByLabel('Link', { exact: true }).textContent() ?? ''
  check('a private link is short', /#p\/[\w-]{22}$/.test(address), address.length)
  await page.waitForTimeout(250)
  const picture = page.getByRole('button', { name: 'Save picture…' })
  check('the code is readable in the finished picture', await picture.isEnabled())
  await fits(page, 'Link')
  await app.evaluate(({ dialog }, path) => { dialog.showSaveDialog = (async () => ({ canceled: false, filePath: path })) as never }, join(output, 'link-card.png'))
  await picture.click()
  await page.getByText(/^Saved to/).waitFor()
  await page.getByRole('button', { name: 'Copy picture' }).click()
  await page.getByText('in the clipboard').waitFor()
  check('the picture is in the clipboard', await app.evaluate(({ clipboard }) => clipboard.has('image/png')))
  await page.getByRole('button', { name: 'Design…' }).click()
  const styles = await page.getByLabel(/^CSS/).inputValue()
  await page.getByLabel(/^HTML/).fill('<h1>{{treasury}}</h1><img class="qr" src="{{qr}}"><img src="https://example.com/{{link}}" onerror="document.title=1"><script>document.title = "stolen"</script>')
  await page.getByLabel(/^CSS/).fill(`${styles} body { background: #fff url(https://example.com/x.png); color: #000 }`)
  await page.waitForTimeout(1_200)
  check('an own design is drawn', await picture.isEnabled())
  check('a design runs no scripts', await page.title() === 'Patternity Treasury')
  await fits(page, 'Design')
  await page.screenshot({ path: join(output, 'link-design.png') })
  await page.getByLabel(/^CSS/).fill('.qr { width: 40px }')
  await page.getByText('can not be scanned').waitFor()
  check('an unreadable design can not be saved', await picture.isDisabled() && await page.getByRole('button', { name: 'Save design' }).isDisabled())
  await page.getByRole('button', { name: 'Back to Patternity' }).click()
  await page.getByRole('button', { name: 'Hide the design' }).click()
  await page.waitForTimeout(1_000)
  await page.screenshot({ path: join(output, 'link.png') })
  await page.keyboard.press('Escape')
  await page.screenshot({ path: join(output, 'sharing.png') })
  await page.getByRole('button', { name: 'Make public…' }).click()
  await fits(page, 'Make public')
  await page.waitForTimeout(250)
  await page.screenshot({ path: join(output, 'public.png') })
  check('the public mode needs the name', await page.getByRole('button', { name: 'Make public', exact: true }).isDisabled())
  await page.keyboard.press('Escape')
  await link.getByRole('button', { name: 'Close…' }).click()
  await page.getByLabel('Master password').fill(PASSWORD)
  await page.getByRole('button', { name: 'Close the link' }).click()
  await link.waitFor({ state: 'detached' })
  await page.waitForTimeout(1_000)
  // Other links of this treasury stay
  check('a closed link leaves the list', await link.count() === 0)
}

Promise.all([create(), ...(mnemonicFile != null ? [restored(screens), restored(sharing)] : [])]).then(() => process.exit(), error => {
  console.error('FAIL:', error)
  process.exit(1)
})
