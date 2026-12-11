# Jaribu

Try thrift on before you buy.

Jaribu is a storefront for secondhand fashion sellers. Buyers see a piece on themselves before they reserve it, and they get its real size instead of a guess from an old label. The name is Swahili for *try*.

![Jaribu on a phone](docs/screenshots/buyer.png)

## Features

### For buyers

- See a piece on you from a single photo, using the [Clothsy AI try-on API](https://clothsyai.fabricvton.com/docs/api/)
- Complete the look by adding matching pieces from the same shop on top of your try-on
- Get the real size from the garment's measurements, with a warning when the label runs small or large
- Check the fit against your own measurements, which stay on your phone
- Reserve a piece or a whole look in one WhatsApp message

### For sellers

- List a piece with a photo, a price and two flat measurements
- Turn any flat-lay into an on-model photo using one picture of yourself
- Share one link that has try-on built in
- Track views, try-ons and reservations per piece
- Sign in with a seller key, with no account or password

![Seller studio](docs/screenshots/studio.png)

## Getting started

Requires Node.js 20 or later.

```bash
npm install
npm run dev
```

Open http://localhost:3000. Without a `CLOTHSY_API_KEY` the app runs in demo mode, and try-ons show the garment photo instead of spending credits.

Run the tests with `npm test`.

## Architecture

The site is static and hosted on GitHub Pages. The API runs on Cloudflare Workers and stores data in Upstash Redis. All Clothsy calls happen in the API, so the key never reaches the browser.

```
src/ui/      pages and views, bundled with esbuild
shared/      fit and size logic used by the browser and the API
lib/         API: gateway, routes, try-on service, sessions, storage
worker/      Cloudflare Workers entry point
server/      local development server
test/        tests (node:test)
```

The API contract is published as OpenAPI 3.1 at `/api/openapi.json`.

## Security

See [SECURITY.md](SECURITY.md) for how Jaribu protects buyers, sellers and the API, and for how to report a vulnerability.

## Accessibility

Every page and dialog meets WCAG 2.1 AA in automated testing with axe-core.

## License

[MIT](LICENSE)
