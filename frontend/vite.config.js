import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { storageCsp } from './build/storageCsp.js';

// Narrows the page's Content-Security-Policy to the one Supabase project this build talks to. The CSP
// header in vercel.json is static, so it can only allow https://*.supabase.co; the build adds a second
// policy in a <meta> tag naming the exact project from SUPABASE_URL. Browsers enforce every policy, so
// the effective rule is that one project. On Vercel the build fails without SUPABASE_URL. The URL is
// public (it is in every signed URL); it is validated strictly in build/storageCsp.js.
//
// The API is proxied so the auth cookie stays same-origin (also lets <img> load protected attachments).
export default defineConfig({
  plugins: [react(), tailwindcss(), storageCsp()],
  build: {
    rollupOptions: {
      output: {
        // The editor and core libraries change rarely: as their own files they stay cached when the
        // app's code changes. The core chunk also keeps React out of the editor chunk, which would
        // otherwise make every page preload the editor.
        manualChunks(id) {
          if (/node_modules[\/](@tiptap|prosemirror-|orderedmap|rope-sequence|w3c-keyname|linkifyjs|markdown-it|@floating-ui)/.test(id)) return 'editor';
          if (/node_modules[\/](react|react-dom|scheduler|react-router|react-router-dom|axios)[\/]/.test(id)) return 'core';
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: { '/api': { target: 'http://localhost:4000', changeOrigin: true } },
  },
  preview: {
    proxy: { '/api': { target: 'http://localhost:4000', changeOrigin: true } },
  },
  // `npm test`: component and hook tests in jsdom, with the API replaced by an in-memory fake
  // (src/test/fakeApi.js), so nothing depends on a running server or network.
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.js'],
    include: ['src/**/*.test.{js,jsx}', 'build/**/*.test.js'],
    restoreMocks: true,
    testTimeout: 10000,
  },
});
