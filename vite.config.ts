import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';

// mode "artifact": versione di prova in un unico file, senza service worker
export default defineConfig(({ mode }) => ({
  base: './',
  resolve: mode === 'artifact'
    ? { alias: { 'virtual:pwa-register': fileURLToPath(new URL('./src/pwa-stub.ts', import.meta.url)) } }
    : {},
  build: mode === 'artifact'
    ? { outDir: 'dist-artifact', assetsInlineLimit: 100000, cssCodeSplit: false, modulePreload: false }
    : {},
  plugins: [
    react(),
    mode !== 'artifact' && VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Albero di famiglia',
        short_name: 'Albero',
        description: 'Albero genealogico di famiglia',
        lang: 'it',
        start_url: '.',
        display: 'standalone',
        background_color: '#f6f2ea',
        theme_color: '#5b7a4a',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
    }),
  ],
  test: { environment: 'node' },
}) as any);
