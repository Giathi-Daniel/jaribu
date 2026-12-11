/**
 * Builds the static site into site/ for GitHub Pages (or any static host).
 *
 *   BASE_PATH  path the site is served under: "/" locally, "/jaribu/" for a project page
 *   API_URL    origin of the API (the Cloudflare Worker); empty = same origin (local dev)
 *
 * GitHub Pages cannot send response headers, so the Content-Security-Policy travels in a
 * <meta> tag, with connect-src locked to the API origin. Pages has no rewrites either, so
 * each page is a folder (shop/, item/, studio/) and ids travel in the query string.
 */
import { build } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const out = `${root}site/`;
const base = `/${(process.env.BASE_PATH ?? '/').replace(/^\/+|\/+$/g, '')}/`.replace('//', '/');
const api = (process.env.API_URL ?? '').trim().replace(/\/+$/, '');
// https in production; plain http only for a local API during development.
if (api && !/^(https:\/\/[^/]+|http:\/\/(localhost|127\.0\.0\.1)(:\d+)?)$/.test(api)) throw new Error(`API_URL must be an https origin, got "${api}"`);

const pages = JSON.parse(await readFile(`${root}src/ui/pages.json`, 'utf8'));
const { version } = JSON.parse(await readFile(`${root}package.json`, 'utf8'));
const FONTS_CSS = 'https://fonts.googleapis.com/css2?family=Archivo:wdth,wght@62..125,400..900&display=swap';

const csp = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' https://fonts.googleapis.com",
  'font-src https://fonts.gstatic.com',
  "img-src 'self' data: blob: https:",
  `connect-src 'self'${api ? ` ${api}` : ''}`,
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
].join('; ');

const escape = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const pagePath = (name) => (name === 'index' ? '' : `${name}/`);

const html = (name, { title, description }) => `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="${escape(csp)}">
<meta name="referrer" content="strict-origin-when-cross-origin">
<title>${escape(title)}</title>
<meta name="description" content="${escape(description)}">
<meta name="theme-color" content="#17140f">
<meta property="og:title" content="${escape(title)}">
<meta property="og:description" content="${escape(description)}">
<link rel="icon" href="${base}favicon.svg" type="image/svg+xml">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="${FONTS_CSS}">
<link rel="stylesheet" href="${base}assets/styles.css?v=${version}">
<script type="module" src="${base}assets/${name}.js?v=${version}"></script>
</head>
<body>
<header id="header" class="header"></header>
<main id="main" class="main" tabindex="-1"></main>
<footer id="footer" class="footer"></footer>
<div id="announce" class="visually-hidden" aria-live="polite" aria-atomic="true"></div>
</body>
</html>
`;

await rm(out, { recursive: true, force: true });
await mkdir(`${out}assets`, { recursive: true });
await cp(`${root}public`, out, { recursive: true });

await build({
  entryPoints: {
    ...Object.fromEntries(Object.keys(pages).map((p) => [p, `${root}src/ui/pages/${p}.js`])),
    styles: `${root}src/ui/styles.css`,
  },
  outdir: `${out}assets`,
  bundle: true,
  minify: true,
  format: 'esm',
  target: ['es2020', 'safari15'],
  legalComments: 'none',
  logLevel: 'warning',
  define: { __BASE__: JSON.stringify(base), __API__: JSON.stringify(api) },
});

for (const [name, meta] of Object.entries(pages)) {
  await mkdir(`${out}${pagePath(name)}`, { recursive: true });
  await writeFile(`${out}${pagePath(name)}index.html`, html(name, meta));
}
// Unknown paths land on the home page's shell rather than a bare GitHub 404.
await writeFile(`${out}404.html`, html('index', pages.index));
// Serve files as-is: no Jekyll processing on GitHub Pages.
await writeFile(`${out}.nojekyll`, '');
// Keep the Worker's reported version in step with package.json.
await writeFile(`${root}worker/version.js`, `// Kept in step with package.json by scripts/build.mjs.\nexport const version = '${version}';\n`);

console.log(`Built ${Object.keys(pages).length} pages → site/ (base ${base}, API ${api || 'same origin'})`);
