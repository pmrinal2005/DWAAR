import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import { fileURLToPath } from 'node:url'

const api = { '/v1': 'http://127.0.0.1:8000' }
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'worker',
      filename: 'sw.js',
      injectRegister: false,
      manifest: false,
      injectManifest: {
        globPatterns: [
          'index.html',
          'assets/*.{js,css,png}',
          'assets/zone.webp',
          'fonts/*.woff2',
          'i18n/*.json',
          'manifest.webmanifest',
          'pin.svg',
          'vendor/qr.js',
        ],
        rollupFormat: 'iife',
      },
    }),
  ],
  server: { proxy: api },
  preview: { proxy: api },
})
