/**
 * Local development: serves the built site from site/ and the API at /api on one origin,
 * so no CORS is involved. Mirrors production: same app, same pages, same CSP (in <meta>).
 */
import { open } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sendResponse, toRequest } from '../lib/node-adapter.js';
import { createNodeApp } from '../server/node.js';

const siteDir = fileURLToPath(new URL('../site', import.meta.url));
const port = Number(process.env.PORT ?? 3000);
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml' };
const HEADERS = { 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'strict-origin-when-cross-origin' };

async function serveStatic(path, res) {
  for (const candidate of [path, join(path, 'index.html')]) {
    const file = normalize(join(siteDir, candidate));
    if (!file.startsWith(siteDir + sep)) break; // `sep` stops "/site-evil" matching "/site"
    // Open once, then check and read through the same handle: no window for the
    // file to be swapped between the check and the read (TOCTOU).
    const handle = await open(file, 'r').catch(() => null);
    if (!handle) continue;
    try {
      if (!(await handle.stat()).isFile()) continue;
      const body = await handle.readFile();
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', ...HEADERS });
      return res.end(body);
    } finally {
      await handle.close();
    }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain', ...HEADERS });
  res.end('Not found');
}

const app = await createNodeApp();

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try {
    if (path.startsWith('/api/')) return await sendResponse(res, await app(toRequest(req)));
    await serveStatic(path, res);
  } catch (error) {
    console.error(error);
    res.writeHead(500).end('Server error');
  }
}).listen(port, () => console.log(`Jaribu running at http://localhost:${port} (${process.env.CLOTHSY_API_KEY ? 'live' : 'demo'} mode)`));
