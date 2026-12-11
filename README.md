# Jaribu

**Try thrift on before you buy.**

Jaribu (Swahili for *try*) is a try-on storefront for secondhand fashion sellers who sell through TikTok, Instagram and WhatsApp. Every thrift piece is one-of-one, there are no returns, and size labels come from different countries and decades. So buyers flood sellers with "will it fit me?" messages, or don't buy at all.

Jaribu answers that question before the buyer messages the seller.

![Buyer flow on a phone: home, shop, piece, and try-on result](docs/screenshots/buyer.png)

## How it works

| | For buyers |
|---|---|
| **See it on you** | Upload one photo and the piece appears on you, created with the [Clothsy AI try-on API](https://clothsyai.fabricvton.com/docs/api/). Every result is labelled as an AI preview. |
| **Complete the look** | After a try-on, add a matching piece from the same shop on top: a tee, then a jacket, then trousers. One message reserves the whole look. |
| **Know the real size** | Jaribu reads the garment's flat measurements, not its label: *"Label says UK 14, but it measures like a modern M. It runs small."* |
| **Check your fit** | Measurements entered once are compared with the garment, per dimension: *"Fitted at the chest (+4 cm)."* They never leave the buyer's phone. |
| **Reserve on WhatsApp** | One tap opens WhatsApp with the pieces, prices and total already in the message. |

| | For sellers |
|---|---|
| **List in a minute** | A photo, a price and two flat measurements, with a guide showing where to measure. |
| **Model shots** | Upload one photo of yourself and turn any flat-lay into a photo of the piece being worn. Saved to the listing permanently, with no photographer needed. |
| **Share one link** | Every listing link has try-on built in. Put it in a bio or WhatsApp status. |
| **See what works** | Views, try-ons and reservations per piece. Mark pieces reserved or sold. |
| **No account needed** | A seller key, shown once, is exchanged for 15-minute sessions. |

![Seller studio on a phone: open a shop, save the key, list a piece, dashboard](docs/screenshots/studio.png)

## How Jaribu uses the Clothsy API

All calls happen in the API (a Cloudflare Worker); the key never reaches the browser.

| Use | SDK calls | Detail |
|---|---|---|
| **Shopper try-on** | `images.upload` → `tryons.create` → `tryons.retrieve` | The photo is resized and stripped of location data in the browser first. Results are cached by photo + piece. |
| **Complete the look** | `tryons.create` with `person: { url }` | A finished result becomes the *person* image for the next piece: outfit try-on, up to three pieces. |
| **Model shots** | `images.upload` (seller, 24 h) → `tryons.create` | The flat-lay becomes an on-model photo. The result is downloaded once and saved to the listing, because Clothsy result URLs expire after 24 hours. |
| **Credit safety** | `account.credits()` | Public try-ons pause before the balance hits a reserve, so a demo never fails half-way. |
| **Reliability** | `idempotencyKey`, typed errors | A retried request never spends a second credit. `PERSON_PHOTO_REJECTED` and other errors become friendly messages with photo tips, and limits are refunded on failure. |

## Accessibility

Every page and dialog passes an automated **WCAG 2.1 AA** audit (axe-core) with zero violations, including the complete-the-look and model-shot screens. Text contrast is at least 4.5:1, and there's a skip link. Screen readers hear announcements when a try-on or look finishes. Form errors are linked to their fields, controls have accessible names, and all animation respects reduced-motion settings.

## Security

The API sits behind a gateway that validates every request against an **OpenAPI 3.1** contract (`/api/openapi.json`) and enforces object-level authorisation. Browser access is allowed only from the site's own origin. Seller sessions are short-lived JWTs. Rate limits key on Cloudflare's unforgeable client IP. CI runs a dependency audit and CodeQL on every push, and buyer photos are never stored. See **[SECURITY.md](SECURITY.md)** for the full list, mapped to the OWASP API Security Top 10.

## Run locally

Requires Node 20+.

```bash
npm install
npm test        # 62 tests: fit engine, gateway, CORS, sessions, try-on, looks, model shots
npm run dev     # site + API on http://localhost:3000
```

Without `CLOTHSY_API_KEY` the app runs in **demo mode**: everything works, and try-ons return the garment photo, so it can be explored without spending credits. To run the API in Cloudflare's own runtime, use `npx wrangler dev`.

## Deploy

The **site** is static and served by **GitHub Pages**. The **API** runs on **Cloudflare Workers**, with **Upstash Redis** for storage. All three have free tiers. One workflow (`.github/workflows/deploy.yml`) tests, then deploys both on every push to `main`.

1. **Upstash:** create a free Redis database and copy its *REST URL* and *REST token*.
2. **Cloudflare:** note your *Account ID* and your `workers.dev` subdomain. Create an API token with the *Edit Cloudflare Workers* template.
3. **GitHub → Settings → Secrets and variables → Actions:**

   | Secrets | |
   |---|---|
   | `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` | from step 2 |
   | `CLOTHSY_API_KEY` | your try-on API key |
   | `TOKEN_SECRET` | 32+ random characters, e.g. `openssl rand -hex 32` |
   | `KV_REST_API_URL`, `KV_REST_API_TOKEN` | from step 1 |
   | `DEMO_SELLER_KEY` | `jk_` + 32 letters, digits, `-` or `_`; signs you into the demo shop |

   | Variables | |
   |---|---|
   | `API_URL` | `https://jaribu-api.<your-subdomain>.workers.dev` |
   | `DEMO_WHATSAPP` | optional: WhatsApp number for the demo shop |

4. **GitHub → Settings → Pages:** set *Source* to **GitHub Actions**.
5. Push to `main`, or run the *Deploy* workflow by hand. The site appears at `https://<user>.github.io/<repo>/`.

The deploy jobs are skipped until `API_URL` is set, so forks and new clones never fail CI.

### Environment

| Variable | Purpose |
|---|---|
| `CLOTHSY_API_KEY` | Clothsy try-on API key (API only) |
| `TOKEN_SECRET` | 32+ random characters for signing sessions; required in production |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Upstash Redis; required in production |
| `PUBLIC_SITE_URL` | where the site lives, for shared links and demo photos (set by the workflow) |
| `ALLOWED_ORIGINS` | browser origins allowed to call the API (set by the workflow) |
| `IP_HEADER` | header carrying the client IP: `cf-connecting-ip` on Workers |
| `DEMO_SELLER_KEY`, `DEMO_WHATSAPP` | manage the demo shop and its WhatsApp number |

## Project structure

```
lib/gateway/   request validation, OpenAPI generation, CORS, auth and ownership checks
lib/           routes, catalog, try-on service, sessions, rate limits, storage (platform-neutral)
worker/        Cloudflare Worker entry
server/        Node entry for local development
shared/        fit engine and size normalisation (runs in browser and server)
src/ui/        pages and views (vanilla JS, bundled by esbuild into site/)
test/          node:test suites
```

## License

MIT
