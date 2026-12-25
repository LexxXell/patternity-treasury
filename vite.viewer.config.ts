import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const files = resolve('src/viewer/nodeFiles.ts')

/** Static page without a server part. Relative paths, so it works below any address */
export default defineConfig({
  root: resolve('src/viewer'),
  base: './',
  plugins: [react()],
  define: { global: 'globalThis' },
  resolve: {
    alias: {
      'node:crypto': resolve('src/viewer/nodeCrypto.ts'),
      'node:fs/promises': files,
      'node:fs': files,
      'node:path': files
    }
  },
  build: { outDir: resolve('out/viewer'), emptyOutDir: true, assetsInlineLimit: 0, chunkSizeWarningLimit: 20_000 }
})
