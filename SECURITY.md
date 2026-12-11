# Security

Jaribu handles people's photos and sellers' livelihoods, so security is designed in, not added on. This page describes the controls, mapped to the [OWASP API Security Top 10 (2023)](https://owasp.org/API-Security/editions/2023/en/0x11-t10/), and how to report a problem.

## Reporting a vulnerability

Please **do not open a public issue**. Use GitHub's [private vulnerability reporting](../../security/advisories/new) for this repository. You'll get an acknowledgement within 72 hours. Please include steps to reproduce and the impact you observed.

## Architecture at a glance

```
browser ──HTTPS──▶ GitHub Pages (static site; CSP in <meta>, connect-src = the API only)
   │
   └──HTTPS──▶ Cloudflare Worker (TLS, cf-connecting-ip, optional WAF rules)
                     │
                     ▼
               API gateway  ── origin allow-list (CORS) → method allow-list → route match
               (lib/gateway)    → per-IP throttle → OpenAPI schema validation
                     │          → seller session (JWT) → object-level ownership → route limits
                     ▼
               route handlers ──HTTPS + Bearer──▶ Clothsy try-on API
                     │
                     └──HTTPS + Bearer──▶ Upstash Redis (REST)
```

The site is static; all logic runs in one Worker, with no internal service-to-service traffic. Both outbound connections use TLS and secret bearer tokens held only in server environment variables.

## Controls

### Access control and identity

| Control | Where | Covers |
|---|---|---|
| **Object-level authorisation.** Seller routes that take an `{id}` declare `owns: 'item'`; the gateway loads the object and checks `item.shopId === session.shop` before any handler runs. Missing and not-yours both return `404`, so ids can't be probed. A test fails the build if a seller route with an id lacks this declaration. | `lib/gateway/index.js`, `lib/routes.js` | API1 BOLA |
| **Short-lived sessions.** The seller key works like a password and is only ever exchanged at `POST /sessions` for a **15-minute HS256 JWT**. The JWT header must match byte-for-byte (blocks `alg: none` and algorithm confusion). Signatures are compared in constant time, and `iss`/`aud`/`exp`/`nbf` are enforced. The signing key is derived for this purpose only. | `lib/sessions.js` | API2 Broken authentication |
| **Revocation.** Rotating the seller key bumps a key version carried in every token, so all outstanding sessions die at once. | `POST /studio/key` | API2 |
| **Credential storage.** Seller keys are 192-bit random values stored only as SHA-256 hashes and shown once. | `lib/catalog.js` | API2 |
| **Try-on capabilities.** Polling a try-on needs an HMAC token that expires after one hour and is bound to that try-on id. | `lib/security.js` | API1 |
| **Minimal exposure.** Public responses never include the seller's phone number. It is revealed only in the WhatsApp link a buyer requests. | `lib/catalog.js` | API3 Property-level authorisation |

### Traffic and payload filtering

| Control | Where | Covers |
|---|---|---|
| **OpenAPI 3.1 contract enforced at the gateway.** Path params, query strings, JSON and multipart bodies are validated against one route table, which is also published at `/api/openapi.json`. Objects are closed: unknown fields are rejected (no mass assignment, no `__proto__`). Types, enums, lengths, ranges and anchored patterns are all enforced. | `lib/gateway/schema.js`, `lib/routes.js` | API3, API8 |
| **Size and type limits.** JSON bodies are capped at 16 KB, uploads at 6 MB, and images must be real JPEG/PNG by magic bytes. A wrong `Content-Type` gets `415`. | `lib/gateway/index.js`, `lib/http.js` | API4 Resource consumption |
| **Rate limits.** Per IP across all endpoints (120/min), sign-in attempts (10 per 15 min), new shops, listings, reservations, and try-ons per device, network, shop and day. | `lib/limits.js`, `lib/routes.js` | API4, API6 Business flows |
| **Credit circuit breaker.** `account.credits()` is checked before any try-on. Public try-ons pause at a reserve, so nobody can drain the account. | `lib/credits.js` | API6 |
| **Injection.** There is no SQL. Redis commands are sent as JSON argument arrays, never built from strings. The UI builds the DOM with `textContent` only, and a strict CSP blocks inline script. | `lib/store/upstash.js`, `src/ui/lib/dom.js`, `scripts/build.mjs` | API8 |
| **SSRF.** The server never fetches a URL a client sends. Garment URLs are built from our own static paths; the only download (saving a finished model shot) uses the result URL from Clothsy's own response for that job, must be HTTPS, refuses redirects, is capped at 8 MB and must be a real JPEG/PNG. | `lib/tryon.js` | API7 SSRF |

### Architecture and hygiene

| Control | Where | Covers |
|---|---|---|
| **Method allow-list.** Only `GET`, `POST`, `PATCH` and `DELETE` (plus CORS preflight from allowed origins). `TRACE`, `PUT` and others return `405` with an `Allow` header. | `lib/gateway/index.js` | API8 Misconfiguration |
| **Origin allow-list (CORS).** Only the GitHub Pages origin may call the API from a browser. Preflights from other origins get `403`, and so do actual requests carrying a foreign `Origin` — which also stops blind cross-site request forgery. Auth uses `Authorization` headers, never cookies. | `lib/gateway/index.js` | API8 |
| **Trustworthy client IP.** Rate limits key on `cf-connecting-ip`, which Cloudflare's edge sets and clients cannot forge; a spoofed `X-Forwarded-For` is ignored (tested). | `lib/http.js`, `wrangler.toml` | API4 |
| **No shadow APIs.** The OpenAPI document is generated from the routes the gateway serves, and a test asserts they match exactly. | `test/api.test.js` | API9 Inventory |
| **Security headers.** The static site carries a strict Content-Security-Policy in a `<meta>` tag (GitHub Pages can't send headers): scripts only from the site itself, `connect-src` limited to the API origin, no plugins, no `<base>` tricks. API responses send `nosniff`, `Referrer-Policy` and `Cache-Control: no-store`. | `scripts/build.mjs`, `lib/http.js` | API8 |
| **Third-party API handling.** Clothsy errors are mapped to safe messages, retries use idempotency keys, and failures refund limits. | `lib/tryon.js` | API10 Unsafe consumption |
| **Dependency scanning (SCA).** `npm audit --audit-level=high` and `npm audit signatures` on every push, dependency review on pull requests, and weekly Dependabot updates. | `.github/workflows/ci.yml`, `.github/dependabot.yml` | Supply chain |
| **Static analysis (SAST).** CodeQL `security-extended` on every push and weekly. | `.github/workflows/codeql.yml` | |

## Privacy

- **Shopper photos** are resized and stripped of EXIF/GPS data in the browser, sent once to the try-on provider, and **never stored by Jaribu**. Results are URLs that expire after 24 hours.
- **Body measurements** never leave the shopper's device. They live in `localStorage` and the fit check runs in the browser.
- Try-on requires an explicit **18+ attestation and consent** for each upload. Every result is labelled as an AI preview.
- **Complete the look** builds only on the caller's own try-on (it needs that try-on's signed token) and only with pieces from the same shop.
- **Seller model photos** are uploaded to the try-on provider, which keeps them for 24 hours; Jaribu stores only the upload id, and only the finished model shot (the garment on the seller, by their choice) is saved to the listing.

## Deployment checklist

- [ ] `TOKEN_SECRET` set to 32+ random characters. The app refuses to start in production without it.
- [ ] `CLOTHSY_API_KEY` stored as a GitHub repository secret and pushed to the Worker as an encrypted secret on deploy; never committed.
- [ ] Upstash Redis connected (`KV_REST_API_URL`, `KV_REST_API_TOKEN`). The app refuses to run on in-memory storage in production.
- [ ] **Cloudflare WAF:** add a rate-limiting rule for `/api/tryons` and turn on Bot Fight Mode as an edge-level layer in front of the app's own limits.
- [ ] Private vulnerability reporting enabled in the repository settings.

## Out of scope, and why

- **mTLS.** There are no internal service-to-service calls to protect. The only outbound calls go to managed third parties over TLS with bearer tokens.
- **OAuth / OIDC.** Sellers are small shops without an identity provider. A random seller key exchanged for short-lived JWTs gives the same short-lived, revocable sessions without making sellers sign up for anything.
