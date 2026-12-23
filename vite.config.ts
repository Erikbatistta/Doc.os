import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [react(), VitePWA({
    registerType: 'autoUpdate', manifestFilename: 'manifest.webmanifest',
    includeAssets: ['tesseract/worker.min.js', 'tesseract-core/*', 'tessdata/por.traineddata.gz'],
    manifest: {
      name: 'DOC.OS - Automacao Documental', short_name: 'DOC.OS', description: 'Leitura, auditoria e digitalizacao documental local.',
      lang: 'pt-BR', start_url: '/', scope: '/', display: 'standalone', orientation: 'any',
      theme_color: '#0B0F17', background_color: '#0B0F17',
      icons: [
        { src: '/icons/docos-192.svg', sizes: '192x192', type: 'image/svg+xml', purpose: 'any maskable' },
        { src: '/icons/docos-512.svg', sizes: '512x512', type: 'image/svg+xml', purpose: 'any maskable' },
      ],
    },
    workbox: { globPatterns: ['**/*.{js,css,html,svg,webmanifest,wasm,gz}'], maximumFileSizeToCacheInBytes: 52_000_000 },
    devOptions: { enabled: true, type: 'module' },
  })],
  build: {
    chunkSizeWarningLimit: 550,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('/node_modules/tesseract.js/') || id.includes('/node_modules/tesseract.js-core/')) return 'ocr-engine';
          if (id.includes('/node_modules/pdfjs-dist/')) return 'pdf-text-reader';
          if (id.includes('/node_modules/pdf-lib/')) return 'scan-pdf-builder';
          if (id.includes('/node_modules/xlsx/')) return 'spreadsheet-engine';
          if (id.includes('/node_modules/docx-preview/')) return 'docx-preview';
          if (id.includes('/node_modules/jspdf/')) return 'jspdf-export';
          if (id.includes('/node_modules/html2canvas/')) return 'html2canvas-export';
        },
      },
    },
  },
});
