const { readdir, rm } = require('node:fs/promises')
const path = require('node:path')
const { Arch } = require('builder-util')

// pshenmic-dpp ships a native build for every platform, the package needs one.
// Adapted from Dash Desktop Wallet (MIT, pshenmic).
module.exports = async function pruneForeignBinaries (context) {
  const prefix = { x64: 'x86_64', arm64: 'aarch64' }[Arch[context.arch]]
  const suffixes = { win32: ['pc-windows-msvc'], darwin: ['apple-darwin'], linux: ['unknown-linux-gnu', 'unknown-linux-musl'] }[context.electronPlatformName]

  if (prefix == null || suffixes == null) {
    throw new Error('No native library for this target')
  }

  const keep = suffixes.map(suffix => `${prefix}-${suffix}`)
  const dir = path.join(context.packager.getResourcesDir(context.appOutDir), 'app.asar.unpacked/node_modules/pshenmic-dpp/dist/binaries/native')

  // A missing directory means the layout has changed, the build has to fail then
  for (const target of await readdir(dir)) {
    if (!keep.includes(target)) {
      await rm(path.join(dir, target), { recursive: true, force: true })
    }
  }
}
