import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { resolve } from 'node:path'
import type { Plugin } from 'vite'

const root = import.meta.dirname

const alias = {
  '@shared': resolve(root, 'src/shared'),
  '@core': resolve(root, 'src/core'),
  '@infra': resolve(root, 'src/infrastructure')
}

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: scantra-media:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'"
].join('; ')

/** Adds a strict Content-Security-Policy to the production page (the dev server needs inline scripts for HMR). */
function productionCsp(): Plugin {
  return {
    name: 'scantra-production-csp',
    apply: 'build',
    transformIndexHtml: (html) =>
      html.replace('<head>', `<head>\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`)
  }
}

export default defineConfig({
  main: {
    resolve: { alias },
    build: { rollupOptions: { input: resolve(root, 'src/main/index.ts') } }
  },
  preload: {
    resolve: { alias },
    build: {
      // A sandboxed preload cannot require node_modules: bundle everything except Electron itself.
      externalizeDeps: false,
      rollupOptions: { input: resolve(root, 'src/preload/index.ts'), output: { format: 'cjs' } }
    }
  },
  renderer: {
    root: resolve(root, 'src/renderer'),
    resolve: { alias: { ...alias, '@': resolve(root, 'src/renderer/src') } },
    plugins: [react(), tailwindcss(), productionCsp()],
    build: { rollupOptions: { input: resolve(root, 'src/renderer/index.html') } }
  }
})
