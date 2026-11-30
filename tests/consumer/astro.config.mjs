import { defineConfig } from 'astro/config';
import react from '@astrojs/react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
  integrations: [react()],
  output: 'static',
  server: { port: 4329 },
  vite: {
    plugins: [tailwindcss()],
  },
});
