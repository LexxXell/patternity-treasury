// Registers the Data Contract with the identity of an existing local treasury.
// The recovery phrase is never asked for: the script opens the encrypted vault of the application.
// Costs about 0.161 DASH in credits. Close the application first.
//
// Usage: npm run contract:register -- <data dir of the application> <treasury id>
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { formatCredits } from '../src/shared/money'
import { CoreController } from '../src/main/controllers/CoreController'
import { PlatformController } from '../src/main/controllers/PlatformController'
import { TreasuryController } from '../src/main/controllers/TreasuryController'
import { TreasuryContext } from '../src/main/TreasuryContext'

const [root, id] = process.argv.slice(2)

if (root == null || id == null || !process.stdin.isTTY) {
  console.log('Usage: npm run contract:register -- <data dir> <treasury id>, in an interactive terminal')
  process.exit(1)
}

let hidden = false
const output = new Writable({
  write (chunk, _, done) {
    if (!hidden) {
      process.stdout.write(chunk)
    }

    done()
  }
})
const terminal = createInterface({ input: process.stdin, output, terminal: true })

async function askPassword (): Promise<string> {
  const answer = terminal.question('Master password: ')
  hidden = true

  try {
    return await answer
  } finally {
    hidden = false
    console.log('')
  }
}

const context = new TreasuryContext({ root })
const treasury = new TreasuryController(context)
const platform = new PlatformController(context, new CoreController(context))
const password = await askPassword()

try {
  await treasury.open(id, password)
  await platform.unlock(password)
  await platform.pull()
  const { workspace } = context.requireSession()
  console.log(`Network ${workspace.network}, identity ${workspace.identity?.id}, credits ${formatCredits(await context.platformSource(workspace.network).balance(workspace.identity?.id ?? ''))} DASH`)

  if (await terminal.question(`Type "${workspace.network}" to spend about 0.161 DASH of credits: `) !== workspace.network) {
    throw new Error('Not confirmed, nothing was spent')
  }

  console.log(`SUCCESS: ${await platform.registerContract()}\nAdd it to CONTRACT_REGISTRY in src/shared/constants.ts`)
} catch (error) {
  console.log(`FAIL: ${(error as Error).message}`)
  process.exitCode = 1
} finally {
  context.close()
  process.exit()
}
