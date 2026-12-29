// The pages for tests/popovers.spec.ts, once with React and once with Preact: dist/popovers/<library>/index.html and open.html, drawn on the server first.
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import { build } from 'vite';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

/** All that an app sets to run on Preact. */
const ALIAS = { react: {}, preact: { react: 'preact/compat', 'react-dom': 'preact/compat' } };

for (const [library, alias] of Object.entries(ALIAS)) {
  const out = path.join(root, 'dist/popovers', library);
  const server = path.join(root, 'dist-popovers-server', library);
  const shared = {
    root,
    configFile: false,
    logLevel: 'error',
    // React only checks the first HTML, and runs effects twice in StrictMode, when it is not a production build.
    mode: 'development',
    define: { 'process.env.NODE_ENV': '"development"' },
    // One copy for this folder and for the packages of the workspace.
    resolve: { alias, dedupe: ['preact'] },
    oxc: { jsx: { runtime: 'automatic', development: false } },
  };
  await build({
    ...shared,
    base: './',
    plugins: [tailwindcss()],
    build: { outDir: out, minify: false, rolldownOptions: { input: path.join(root, 'src/popovers/client.tsx'), output: { entryFileNames: 'page.js', assetFileNames: 'page[extname]' } } },
  });
  await build({ ...shared, ssr: { noExternal: true }, build: { outDir: server, minify: false, ssr: path.join(root, 'src/popovers/server.tsx'), rolldownOptions: { output: { entryFileNames: 'server.mjs' } } } });
  const { html } = await import(pathToFileURL(path.join(server, 'server.mjs')).href);
  mkdirSync(out, { recursive: true });
  for (const [name, open] of [['index', false], ['open', true]]) {
    writeFileSync(path.join(out, `${name}.html`), `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Menus and tooltips on ${library}</title>
<link rel="stylesheet" href="page.css">
<style>
  @keyframes fade { to { opacity: 0 } }
  .closing-slowly[data-state='closed'] { animation: fade 200ms }
</style>
<div id="root" data-open="${open}">${html(open)}</div>
<script type="module" src="page.js"></script>
</html>
`);
  }
}
rmSync(path.join(root, 'dist-popovers-server'), { recursive: true });
