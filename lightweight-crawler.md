# Project Summary: Furniture Crawler Lightweight

## Purpose

This is a small Go command-line program that checks a fixed list of e-commerce store domains for supported product-listing JSON endpoints. When a registered crawler recognizes a store, it retrieves the endpoint's product listings, maps them into a shared product model, and logs the crawler used and the number of extracted records. It does not retrieve ordinary HTML pages or use a browser.

The current executable is a batch runner: its store list is compiled into `main.go`, and it processes the domains sequentially. There is no command-line interface, server, persistence layer, or output file/database integration in the current source.

## Repository layout

```text
.
├── main.go
├── go.mod
├── crawlers/
│   ├── crawler.go
│   ├── http_client.go
│   ├── http_helpers.go
│   ├── shopify_crawler.go
│   └── woocommerce_crawler.go
├── logging/
│   └── logger.go
└── products/
    └── product.go
```

- **`main.go`** wires the HTTP client, crawler implementations, registry, and a hard-coded list of domains; then runs detection and crawling for each domain.
- **`products`** owns the shared `Product` output model.
- **`crawlers`** owns the `Crawler` interface, registry, HTTP/JSON helpers, endpoint URL builders, response models, and endpoint-specific extraction.
- **`logging`** provides the process-wide structured text logger.
- **`go.mod`** declares module `furniture-crawler-lightweight`, Go `1.26`, and no external module dependencies.

## Runtime flow

1. `main` creates a `context.Background()` context and obtains `logging.Default()`.
2. It creates a shared `HTTPClient` backed by `&http.Client{}` and registers a `ShopifyCrawler` followed by a `WooCommerceCrawler`.
3. For each domain in `allowedDomains`, it constructs `https://<domain>`.
4. `CrawlerRegistry.Select` calls each crawler's `Detect` method in registration order. A detected crawler is selected immediately; detection errors stop selection and are returned with the crawler name wrapped into the error. If none detects support, the registry returns `ErrUnsupportedStore`.
5. On selection, `main` invokes that crawler's `Crawl`, records `len(products)`, logs any error, and emits a final `"crawl result"` log entry with domain, crawler name, and product count.

Domains are visited one at a time. Detection itself makes network requests, so a domain unsupported by Shopify may be requested once by Shopify detection and again by WooCommerce detection; a supported first match is not probed by later crawlers. `main` always uses HTTPS for its configured domains. The crawler URL builders accept either HTTP or HTTPS when called directly.

The hard-coded `allowedDomains` list in `main.go` contains:

`damro.lk`, `singersl.com`, `strong.lk`, `singhagiri.lk`, `ugreen.lk`, `mysoftlogic.lk`, `raesl.lk`, `nanotek.lk`, `lifemobile.lk`, `fireworks.lk`, `simplytek.lk`, `agc.lk`, `redlinetech.lk`, `buyabans.com`, `bigdeals.lk`, `daraz.lk`, `pettahkade.lk`, `homelux.lk`, `finez.lk`, `dialcom.lk`, `geniusmobile.lk`, `celltronics.lk`, `mansafit.com`, `luxuryx.lk`, `xclusive.lk`, `idealz.lk`, `laptop.lk`, `onei.lk`, `abansit.lk`, `mcentre.lk`, `chamacomputers.lk`, `brownsdeals.com`, `techzone.lk`, `buyzone.lk`, `xmobile.lk`, `barclays.lk`, `gamestreet.lk`, `rooter.lk`, `mstore.lk`, `thundermac.com`, `francium.lk`, `futureworld.com.lk`, `digibox.lk`, `omniware.lk`, `mdcomputers.lk`, `pcbuilders.lk`, `sltechie.lk`, `tecroot.lk`, `mskcomputers.lk`, and `pcpro.lk`.

## Shared crawler API and product model

`crawlers.Crawler` requires:

```go
Name() string
Detect(ctx context.Context, baseURL string) (bool, error)
Crawl(ctx context.Context, baseURL string) ([]products.Product, error)
```

`CrawlerRegistry` stores an ordered copy of the crawlers passed to `NewCrawlerRegistry`. `Select` returns the first crawler whose `Detect` returns true. Its no-match error is the package-level `ErrUnsupportedStore` (`"no registered crawler supports the store"`).

The common output in `products.Product` is:

```go
type Product struct {
    Title     string
    SKU       string
    Image     string
    Price     string
    Available bool
}
```

Prices are kept as strings, not parsed into floating-point numbers. Each crawler returns endpoint-specific errors with context; a crawl error returns a nil product slice rather than partial accumulated results.

## Supported endpoint implementations

### Shopify

- Type: `crawlers.ShopifyCrawler`; human-readable name: `"Shopify"`.
- Endpoint path: `/products.json`.
- Query parameters: `limit=10` and `page=N`, starting at page 1.
- Detection fetches page 1 and treats any 2xx response with a decoded, non-nil `products` array as support. A valid empty JSON array is still non-nil and therefore counts as supported.
- Crawling requests pages until a page contains fewer than 10 products. A response containing exactly 10 products causes another page request.
- Response shape is a JSON object with a `products` array. Each product supplies `title`, `variants`, and `images`; variants supply `sku`, `price`, and `available`; images supply `src`.
- Output is **one shared `Product` per variant**, with the enclosing product's title and first image and the variant's SKU, price, and availability. Products without images use an empty image string. A product with no variants contributes no output records.

### WooCommerce

- Type: `crawlers.WooCommerceCrawler`; human-readable name: `"WooCommerce"`.
- Endpoint path: `/wp-json/wc/store/v1/products`.
- Query parameters: `per_page=100` and `page=N`, starting at page 1.
- Detection fetches page 1 and treats a 2xx response with a non-nil top-level products array as support. A valid empty array counts as supported; JSON `null` does not.
- Crawling requests pages until a page contains fewer than 100 products. A page with exactly 100 products triggers another request.
- Response shape is a top-level JSON array. Product fields used are `name`, `sku`, `prices.price`, `prices.currency_minor_unit`, `images[].src`, and `is_in_stock`.
- Output is one shared `Product` per WooCommerce product. It uses the product name as title, SKU, first image (or empty string), formatted price, and stock status.
- The endpoint returns price as an integer amount in minor currency units, represented as a string. `formatWooCommercePrice` inserts the decimal point based on `currency_minor_unit` without floating-point arithmetic; zero minor units leaves the digits unchanged. It accepts a leading minus sign, rejects non-digit amounts and negative minor-unit counts, and returns an empty price unchanged. Missing `currency_minor_unit` is an error.

## Endpoint URL rules

Each crawler has its own URL builder. It parses the supplied base URL and requires an absolute URL with a hostname, an `http` or `https` scheme, and no query string or fragment. It replaces the URL path with its endpoint path (any path in the supplied base URL is discarded), then sets that crawler's page-size and page query parameters. The endpoint paths and response structures remain crawler-specific.

## HTTP and JSON handling

`HTTPClient` wraps a standard `*http.Client` and `*slog.Logger`; nil constructor arguments fall back to `http.DefaultClient` and `logging.Default()`.

- Before sending a request, it sets `Accept: application/json` and a Chrome-like Windows `User-Agent`.
- It logs request method, URL, and headers at debug level, then logs response status and headers at debug level.
- Header logging redacts values for `Authorization`, `Proxy-Authorization`, `Cookie`, `Set-Cookie`, and `X-API-Key` (case-insensitive).
- For HTTP status codes >= 400, it reads up to 4097 bytes to log at most 4096 bytes of the response body and marks whether the logged body was truncated. It restores the bytes read so downstream code can still consume the response body.
- `getJSON` creates a context-bound GET request, closes response bodies, and decodes JSON only for 2xx responses. Non-2xx statuses are returned to the crawler without decoding, allowing each crawler to handle them as unsupported during detection or as a crawl error during extraction. Request creation, transport, and JSON decoding errors are wrapped with context.

## Logging and configuration

`logging.Default()` returns a process-wide `log/slog` text logger writing to stderr. Its minimum level is read once, on the first call, from `LOG_LEVEL`:

- `debug` → debug
- empty or `info` → info
- `warn` or `warning` → warn
- `error` → error

The value is trimmed and case-insensitive. An unsupported value emits a warning and falls back to info. The logger is initialized once using `sync.Once`; changing `LOG_LEVEL` after initialization has no effect.

## Errors and operational limitations

- There are no retries, rate limiting, concurrency, persistence, or configurable timeouts in the current wiring. `&http.Client{}` uses Go's default client behavior, and requests inherit the context supplied by the caller.
- The executable uses `context.Background()` and does not expose a cancellation mechanism.
- Detection failures and crawl failures are logged; the program continues processing later domains.
- HTTP errors are logged by the shared HTTP client. Detection considers non-2xx responses unsupported; crawling reports a non-2xx page as an error.
- A malformed URL, non-HTTP(S) URL, or base URL containing a query or fragment is rejected by the endpoint-specific URL builder.
- There are no test files in the inspected project tree.

## Important source/instruction mismatch

`AGENTS.md` describes a Shopify-only support boundary and specifies Shopify pagination at `/products.json?limit=250&page=N`, stopping when a page has fewer than 250 products. The current source differs in two material ways:

1. It registers and implements **WooCommerce** in addition to Shopify, using `/wp-json/wc/store/v1/products`.
2. The current Shopify implementation uses a page limit of **10**, not 250.

The source also contains an allowlist of domains and probes only the registered JSON endpoints; it does not fetch ordinary web pages. When recreating or changing this project, decide explicitly whether to reproduce the current source behavior or follow the Shopify-only/250-item guidance. This summary records both rather than treating them as equivalent.

## Recreating the current project

To match the observed implementation, recreate the module and package boundaries above; define the shared `Product` and `Crawler` contracts; implement ordered registry selection; share the context-aware HTTP/JSON and structured logging layers; implement both endpoint-specific crawlers with their current URL, response, extraction, error, and pagination behavior; and wire the current allowlisted-domain batch loop in `main.go`.

The project has no third-party Go dependencies. The normal Go commands for building/running and checking the package set are `go build ./...`, `go run .`, and `go test ./...` (the inspected tree contains no tests).
