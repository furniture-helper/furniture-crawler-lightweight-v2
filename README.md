# Furniture Crawler Lightweight

A TypeScript product-endpoint crawler built with Crawlee, Playwright, and Camoufox. It detects supported ecommerce APIs, paginates their JSON responses, and writes normalized product records to Crawlee's local dataset.

Playwright is pinned to `1.57.0` to keep its Firefox protocol compatible with the Camoufox `0.11.5` integration.

## Supported endpoints

| Adapter | Endpoint | Pagination | Output mapping |
| --- | --- | --- | --- |
| Shopify | `/products.json` | `limit=10&page=N` | One record per variant, using the product title and first image |
| WooCommerce | `/wp-json/wc/store/v1/products` | `per_page=100&page=N` | One record per product |

Each dataset record contains `title`, `sku`, `image`, `price`, and `available`, along with `sourceUrl` and the selected `crawler` name. Prices remain strings; WooCommerce minor-unit formatting does not use floating-point arithmetic.

## Run

Requires Node.js 24 and npm.

```powershell
npm install
npm run browser:install
npm run build
npm start
```

`npm run dev` runs the TypeScript entrypoint directly. `npm test` runs the endpoint, mapping, pagination, registry, and configuration tests without contacting live stores.

The default seeds are the store domains documented in `lightweight-crawler.md`. Set `SEED_URLS` to a comma-separated list of absolute HTTP(S) store URLs to override them. The crawler uses Crawlee's Playwright lifecycle with Camoufox Firefox; product JSON is requested through the browser context's API request client, and ordinary HTML is not extracted.

Results are written to `storage/datasets/default/`. Crawlee's local storage can be read with its dataset tools or the Crawlee API.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `SEED_URLS` | Documented domain list | Comma-separated absolute store URLs; URLs must not contain a query or fragment |
| `MAX_CONCURRENCY` | `1` | Maximum stores processed concurrently |
| `MAX_REQUESTS_PER_CRAWL` | Number of seeds | Crawlee's request limit |
| `NAVIGATION_TIMEOUT_S` | `30` | Browser navigation timeout |
| `REQUEST_HANDLER_TIMEOUT_S` | `120` | Maximum time per store request handler |
| `REQUEST_TIMEOUT_MS` | `30000` | Timeout for each product endpoint request |
| `HEADLESS` | `true` | Run Camoufox headlessly (`true`/`false`, `1`/`0`, `yes`/`no`, or `on`/`off`) |
| `CAMOUFOX_INSTALL_DIR` | Camoufox default | Optional installed-browser directory; if set, it must contain a supported Camoufox/Firefox executable |

Invalid numeric, boolean, or URL configuration fails at startup instead of silently falling back.

On Linux, install the browser's system libraries if the host does not already provide them. For example, Playwright provides `npx playwright install-deps firefox`.

## Add an endpoint adapter

Implement `EndpointAdapter` in `src/adapters`, then register new providers in `src/Crawler.ts`. The registry lives in `src/registry`; HTTP clients are in `src/http`; shared URL and JSON helpers are in `src/utils`. Detection should return `false` for unsupported HTTP statuses or unrecognized response shapes; crawl errors should include endpoint and status context. Return the shared `Product` model from `src/products/Product.ts`.
