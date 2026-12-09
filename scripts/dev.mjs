/**
 * Local server that behaves like the Vercel deployment: same rewrites, same
 * headers (read from vercel.json, so there is one source of truth), same API handler.
 */
import { open, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getApp } from '../lib/app.js';
import { sendResponse, toRequest } from '../lib/node-adapter.js';

const root = fileURLToPath(new URL('..', import.meta.url));
const publicDir = join(root, 'public');
const vercel = JSON.parse(await readFile(join(root, 'vercel.json'), 'utf8'));
const port = Number(process.env.PORT ?? 3000);

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.jpg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

/** Vercel-style ":param" / ":param*" patterns → RegExp. */
const toRegExp = (source) =>
  new RegExp(`^${source.replace(/\(\.\*\)/g, '.*').replace(/:(\w+)\*/g, '(?<$1>.*)').replace(/:(\w+)/g, '(?<$1>[^/]+)')}$`);

const rewrites = vercel.rewrites.filter((r) => !r.source.startsWith('/api')).map((r) => ({ re: toRegExp(r.source), destination: r.destination }));
const headerRules = vercel.headers.map((h) => ({ re: toRegExp(h.source), headers: h.headers }));

function headersFor(path) {
  return Object.fromEntries(headerRules.filter((r) => r.re.test(path)).flatMap((r) => r.headers.map((h) => [h.key, h.value])));
}

async function serveStatic(path, res) {
  const rewritten = rewrites.find((r) => r.re.test(path))?.destination ?? path;
  const candidates = [rewritten, `${rewritten}.html`, join(rewritten, 'index.html')];
  for (const candidate of candidates) {
    const file = normalize(join(publicDir, candidate));
    if (!file.startsWith(publicDir + sep)) break; // `sep` stops "/public-evil" matching "/public"
    // Open once, then check and read through the same handle: no window for the
    // file to be swapped between the check and the read (TOCTOU).
    const handle = await open(file, 'r').catch(() => null);
    if (!handle) continue;
    try {
      if (!(await handle.stat()).isFile()) continue;
      const body = await handle.readFile();
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', ...headersFor(path) });
      return res.end(body);
    } finally {
      await handle.close();
    }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain', ...headersFor(path) });
  res.end('Not found');
}

const app = await getApp();

createServer(async (req, res) => {
  const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  try {
    if (path.startsWith('/api/')) {
      for (const [key, value] of Object.entries(headersFor(path))) res.setHeader(key, value);
      return await sendResponse(res, await app(toRequest(req)));
    }
    await serveStatic(path, res);
  } catch (error) {
    console.error(error);
    res.writeHead(500).end('Server error');
  }
}).listen(port, () => console.log(`Jaribu running at http://localhost:${port} (${process.env.CLOTHSY_API_KEY ? 'live' : 'demo'} mode)`));
