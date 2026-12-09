# Jaribu

**Try thrift on before you buy.**

Jaribu (Swahili for *try*) is a try-on storefront for secondhand fashion sellers who sell through TikTok, Instagram and WhatsApp. Every thrift piece is one-of-one, there are no returns, and size labels come from different countries and decades. So buyers flood sellers with "will it fit me?" messages, or don't buy at all.

Jaribu answers that question before the buyer messages the seller.

![Buyer flow on a phone: home, shop, piece, and try-on result](docs/screenshots/buyer.png)

## How it works

| | For buyers |
|---|---|
| **See it on you** | Upload one photo and the piece appears on you, created with the [Clothsy AI try-on API](https://clothsyai.fabricvton.com/docs/api/). Every result is labelled as an AI preview. |
| **Know the real size** | Jaribu reads the garment's flat measurements, not its label: *"Label says UK 14, but it measures like a modern M. It runs small."* |
| **Check your fit** | Measurements entered once are compared with the garment, per dimension: *"Fitted at the chest (+4 cm)."* They never leave the buyer's phone. |
| **Reserve on WhatsApp** | One tap opens WhatsApp with the piece and price already in the message. |

| | For sellers |
|---|---|
| **List in a minute** | A photo, a price and two flat measurements, with a guide showing where to measure. |
| **Share one link** | Every listing link has try-on built in. Put it in a bio or WhatsApp status. |
| **See what works** | Views, try-ons and reservations per piece. Mark pieces reserved or sold. |
| **No account needed** | A seller key, shown once, is exchanged for 15-minute sessions. |

![Seller studio on a phone: open a shop, save the key, list a piece, dashboard](docs/screenshots/studio.png)

## How Jaribu uses the Clothsy API

All calls happen on the server; the API key never reaches the browser.

- **`images.upload`:** the shopper's photo (after it is resized and stripped of location data in the browser), and garment photos. Garment upload ids are cached for 23 hours.
- **`tryons.create`** with `consent: true` and an **idempotency key** derived from photo + piece, so a retried request never spends a second credit.
- **`tryons.retrieve`:** the browser polls through Jaribu with a signed, expiring token.
- **`account.credits()`:** public try-ons pause before the balance runs out.
- **Typed errors:** `PERSON_PHOTO_REJECTED` and other errors are mapped to friendly messages with photo tips. Limits are refunded when a try-on fails.
- **Results cache:** the same photo and the same piece return the earlier result instantly, at no cost.

## Accessibility

Every page and dialog passes an automated **WCAG 2.1 AA** audit (axe-core) with zero violations. Text contrast is at least 4.5:1, and there's a skip link. Screen readers hear announcements when a try-on finishes or a fit check changes. Form errors are linked to their fields, controls have accessible names, and all animation respects reduced-motion settings.

## Security

The API sits behind a gateway that validates every request against an **OpenAPI 3.1** contract (`/api/openapi.json`) and enforces object-level authorisation. Seller sessions are short-lived JWTs. Requests are rate-limited, CI runs a dependency audit and CodeQL on every push, and buyer photos are never stored. See **[SECURITY.md](SECURITY.md)** for the full list, mapped to the OWASP API Security Top 10.

## Run locally

Requires Node 20+.

```bash
npm install
npm test        # 51 tests: fit engine, gateway, sessions, try-on flow
npm run dev     # http://localhost:3000
```

Without `CLOTHSY_API_KEY` the app runs in **demo mode**: everything works, and try-ons return the garment photo, so it can be explored without spending credits.

### Environment

| Variable | Purpose |
|---|---|
| `CLOTHSY_API_KEY` | Clothsy try-on API key (server only) |
| `TOKEN_SECRET` | 32+ random characters for signing sessions; required in production |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Upstash Redis; required in production |
| `DEMO_SELLER_KEY` | Optional `jk_…` key to manage the demo shop |
| `DEMO_WHATSAPP` | WhatsApp number for the demo shop |

## Project structure

```
api/           Vercel function entry (one function for every /api route)
lib/gateway/   request validation, OpenAPI generation, auth and ownership checks
lib/           routes, catalog, try-on service, sessions, rate limits, storage
shared/        fit engine and size normalisation (runs in browser and server)
src/ui/        pages and views (vanilla JS, bundled by esbuild)
test/          node:test suites
```

## License

MIT
