import { resolve } from 'node:path'
import { defineConfig, externalizeDepsPlugin } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {
    plugins: [externalizeDepsPlugin()],
    build: { rollupOptions: { input: { index: resolve('src/main/index.ts') } } }
  },
  preload: {
    // A sandboxed preload can only be loaded as CommonJS
    build: { rollupOptions: { input: { index: resolve('src/preload/index.ts') }, output: { format: 'cjs', entryFileNames: '[name].cjs' } } }
  },
  renderer: {
    server: { host: '127.0.0.1' },
    // The Content Security Policy refuses fonts embedded as data
    build: { assetsInlineLimit: 0 },
    plugins: [react()]
  }
})
