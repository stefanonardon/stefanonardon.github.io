import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';
import { fileURLToPath } from 'node:url';
import { copyFileSync, mkdirSync } from 'node:fs';

/** Copia il motore di lettura delle lapidi (Tesseract) nel sito, così non dipende da un CDN e resta in cache offline. */
const tesseractFiles = () => ({
  name: 'tesseract-files',
  apply: 'build' as const,
  writeBundle(o: { dir?: string }) {
    const out = `${o.dir}/tesseract`;
    mkdirSync(out, { recursive: true });
    copyFileSync('node_modules/tesseract.js/dist/worker.min.js', `${out}/worker.min.js`);
    for (const f of ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js']) copyFileSync(`node_modules/tesseract.js-core/${f}`, `${out}/${f}`);
    // dati delle lingue (italiano, tedesco, latino), modello compatto "best_int"
    for (const l of ['ita', 'deu', 'lat']) copyFileSync(`node_modules/@tesseract.js-data/${l}/4.0.0_best_int/${l}.traineddata.gz`, `${out}/${l}.traineddata.gz`);
  },
});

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
    mode !== 'artifact' && tesseractFiles(),
    mode !== 'artifact' && VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['icon.svg'],
      workbox: {
        globIgnores: ['tesseract/**'], // si scaricano solo quando si legge una lapide
        // lettura delle lapidi sul telefono: motore e dati delle lingue restano in cache, così funziona anche senza rete
        runtimeCaching: [{
          urlPattern: ({ url }) => /\/tesseract\/[^/]+\.(js|gz)$/.test(url.pathname),
          handler: 'CacheFirst',
          options: { cacheName: 'lettura-lapidi', expiration: { maxEntries: 30, maxAgeSeconds: 365 * 24 * 3600 }, cacheableResponse: { statuses: [0, 200] } },
        }],
      },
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
