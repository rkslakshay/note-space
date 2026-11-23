import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// The API is proxied so the auth cookie stays same-origin (also lets <img> load protected attachments).
export default defineConfig({
  plugins: [react(), tailwindcss()],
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
});
