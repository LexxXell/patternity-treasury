/** The viewer has no files. The names exist only because shared modules import them */
const noFiles = (): never => {
  throw new Error('The viewer has no files')
}

export const existsSync = noFiles
export const chmod = noFiles
export const mkdir = noFiles
export const open = noFiles
export const readFile = noFiles
export const readdir = noFiles
export const rename = noFiles
export const rm = noFiles
export const join = (...parts: string[]): string => parts.join('/')
export const dirname = (path: string): string => path.replace(/\/[^/]*$/, '')
