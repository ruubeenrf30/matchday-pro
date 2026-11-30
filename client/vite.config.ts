import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  base: './',
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['pwa-192.svg', 'pwa-512.svg'],
      manifest: {
        name: 'MatchDay Pro',
        short_name: 'MatchDay',
        description: 'Ligas, partidos y equipos para tu comunidad deportiva.',
        theme_color: '#090b0f',
        background_color: '#090b0f',
        display: 'standalone',
        orientation: 'portrait-primary',
        lang: 'es',
        start_url: './',
        scope: './',
        icons: [
          { src: '/pwa-192.svg', sizes: '192x192', type: 'image/svg+xml', purpose: 'any' },
          { src: '/pwa-512.svg', sizes: '512x512', type: 'image/svg+xml', purpose: 'any maskable' },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
        runtimeCaching: [
          {
            urlPattern: /^https?:\/\/[^/]+\/api\/(dashboard|players|events|teams|matches|match-stats)(\/.*)?$/,
            handler: 'NetworkFirst',
            options: {
              cacheName: 'matchday-api-readonly',
              networkTimeoutSeconds: 3,
              expiration: { maxEntries: 100, maxAgeSeconds: 86400 },
              cacheableResponse: { statuses: [0, 200] },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: { '/api': 'http://localhost:3001' },
  },
})
