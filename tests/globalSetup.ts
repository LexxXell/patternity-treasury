import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Every profile of the tests lives in one directory that is removed at the end */
export default function setup (): () => void {
  const root = mkdtempSync(join(tmpdir(), 'patternity-treasury-tests-'))
  process.env.TMPDIR = root

  return () => rmSync(root, { recursive: true, force: true })
}
