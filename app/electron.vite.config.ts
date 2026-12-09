import { resolve } from 'node:path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

// @catalog: the catalog schema and data, @core: game-file logic shared with the curator, @shared: app-only shared code.
const alias = {
  '@catalog': resolve(__dirname, '../catalog'),
  '@core': resolve(__dirname, '../core'),
  '@shared': resolve(__dirname, 'src/shared')
}

export default defineConfig({
  main: {
    resolve: { alias },
    // the Steam helper runs as its own process (src/main/steam.ts)
    build: { rollupOptions: { input: { index: resolve(__dirname, 'src/main/index.ts'), steamWorker: resolve(__dirname, 'src/main/steamWorker.ts') } } }
  },
  preload: { resolve: { alias } },
  renderer: { resolve: { alias }, plugins: [react()] }
})
