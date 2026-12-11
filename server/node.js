import { readFile } from 'node:fs/promises';
import { dirname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createAppFromConfig } from '../lib/app.js';
import { createClothsy } from '../lib/clothsy.js';
import { createConfig } from '../lib/config.js';
import { sniffImage } from '../lib/security.js';
import { createStore } from '../lib/store/index.js';
import { seed } from '../seed/catalog.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC_DIR = join(ROOT, 'public');

/** Reads a shipped photo (demo shop) from disk without allowing path traversal. */
export async function readPublicImage(path) {
  const full = normalize(join(PUBLIC_DIR, path));
  if (!full.startsWith(PUBLIC_DIR + sep)) return null; // `sep` stops "/public-evil" matching "/public"
  const bytes = new Uint8Array(await readFile(full).catch(() => new Uint8Array()));
  const type = sniffImage(bytes);
  return type ? { bytes, type } : null;
}

/** The app as the local Node server runs it: settings from process.env, photos from disk. */
export async function createNodeApp(env = process.env) {
  const config = createConfig(env);
  const { version } = JSON.parse(await readFile(join(ROOT, 'package.json'), 'utf8'));
  return createAppFromConfig(config, {
    store: createStore(config),
    clothsy: createClothsy(config),
    seed,
    readStatic: readPublicImage,
    version,
  });
}
