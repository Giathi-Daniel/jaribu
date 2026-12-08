import { getApp } from '../lib/app.js';
import { sendResponse, toRequest } from '../lib/node-adapter.js';

/** Single Vercel function for every /api route (see vercel.json rewrites). */
export default async function handler(req, res) {
  const app = await getApp();
  await sendResponse(res, await app(toRequest(req)));
}
