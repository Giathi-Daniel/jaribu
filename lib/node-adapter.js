import { Buffer } from 'node:buffer';
import { Readable } from 'node:stream';

/** Node (req, res) ⇄ Fetch API, so the same handler runs on Vercel and in local dev. */
export function toRequest(req) {
  const proto = req.headers['x-forwarded-proto']?.split(',')[0] ?? 'http';
  const url = new URL(req.url, `${proto}://${req.headers.host ?? 'localhost'}`);
  const headers = new Headers();
  for (const [key, value] of Object.entries(req.headers)) {
    if (value !== undefined) headers.set(key, Array.isArray(value) ? value.join(', ') : value);
  }
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  return new Request(url, { method: req.method, headers, body: hasBody ? Readable.toWeb(req) : undefined, duplex: 'half' });
}

export async function sendResponse(res, response) {
  res.statusCode = response.status;
  response.headers.forEach((value, key) => res.setHeader(key, value));
  res.end(Buffer.from(await response.arrayBuffer()));
}
