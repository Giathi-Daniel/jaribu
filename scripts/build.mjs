/**
 * Bundles each page's script and the shared stylesheet into public/assets,
 * and writes one HTML file per page from a single template.
 */
import { build } from 'esbuild';
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pages = JSON.parse(await readFile(`${root}src/ui/pages.json`, 'utf8'));
const FONTS = 'https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..900&display=swap';

const escape = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const html = (name, { title, description }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
<meta name="theme-color" content="#17140f">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS}">
<link rel="stylesheet" href="/assets/styles.css">
<script type="module" src="/assets/${name}.js"></script>
</head>
<body>
<header id="header" class="header"></header>
<main id="main" class="main" tabindex="-1"></main>
<footer id="footer" class="footer"></footer>
<div id="announce" class="visually-hidden" aria-live="polite" aria-atomic="true"></div>
</body>
</html>
`;

await build({
  entryPoints: {
    ...Object.fromEntries(Object.keys(pages).map((p) => [p, `${root}src/ui/pages/${p}.js`])),
    styles: `${root}src/ui/styles.css`,
  },
  outdir: `${root}public/assets`,
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2020', 'safari15'],
  legalComments: 'none',
  logLevel: 'warning',
});

await Promise.all(Object.entries(pages).map(([name, meta]) => writeFile(`${root}public/${name}.html`, html(name, meta))));
console.log(`Built ${Object.keys(pages).length} pages → public/`);
