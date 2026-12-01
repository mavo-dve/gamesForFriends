import { defineConfig } from 'vite';

// base './' + routing con hash => funziona su GitHub Pages in qualsiasi sotto-cartella
export default defineConfig({
  base: './',
  build: { target: 'es2020' },
});
