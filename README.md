# Furniture Crawler Lightweight

A TypeScript product-endpoint crawler built with Crawlee, Playwright, and Camoufox. It detects supported ecommerce APIs, paginates their JSON responses, writes normalized product records to Crawlee's local dataset, and stores product data in PostgreSQL by default.

Playwright is pinned to `1.57.0` to keep its Firefox protocol compatible with the Camoufox `0.11.5` integration.

## Supported endpoints

| Adapter | Endpoint | Pagination | Output mapping |
| --- | --- | --- | --- |
| Shopify | `/products.json` | `limit=100&page=N` | One record per variant, using the product title and first image |
| WooCommerce | `/wp-json/wc/store/v1/products` | `per_page=100&page=N` | One record per product |

Each dataset record contains `title`, `sku`, `image`, `price`, `available`, `productUrl`, and `domain`, along with `sourceUrl` and the selected `crawler` name. Shopify product URLs are built from each product handle; WooCommerce uses its `permalink`. The domain is the store hostname without the scheme or a leading `www.`. Dataset prices remain strings; WooCommerce minor-unit formatting avoids floating-point arithmetic, and PostgreSQL validates prices before casting them to `numeric`.

The Shopify and WooCommerce adapters each wait at least 10 seconds between their JSON endpoint requests.

## Run

Requires Node.js 24 and npm.

```powershell
npm install
npm run browser:install
npm run build
npm start
```

`npm run dev` runs the TypeScript entrypoint directly. `npm test` runs the endpoint, mapping, pagination, registry, and configuration tests without contacting live stores.

Domains are loaded through the `DomainSource` interface. By default, `FileDomainSource` reads `domains.txt` (one domain per line; blank lines and lines beginning with `#` are ignored). Set `DOMAIN_SOURCE=postgres` to use `PostgresDomainSource`, which runs `SELECT DISTINCT(domain) FROM pages` using the configured PostgreSQL schema search path. `SEED_URLS` remains available as a comma-separated list of absolute HTTP(S) URLs and takes precedence over either source. Domains are normalized into HTTPS seed URLs. The crawler uses Crawlee's Playwright lifecycle with Camoufox Firefox. Each seed opens its store URL to establish a browser context; HTML is not extracted, and product endpoint JSON is requested through the context's API request client.

Crawler dataset records are written to `storage/datasets/default/`; product records are stored in the configured PostgreSQL database. `PostgreSQLStorage` writes to `public.pages`, `public.page_classifications`, and `public.page_inferred_labels`. New pages start with `s3_key = NOT_CRAWLED` and `is_active = true`; on duplicate URLs, product data is refreshed without resetting existing crawl state. A `structured_crawler_logs` row records each successfully completed domain crawl, including zero-product crawls, with its product count and completion timestamp. `CSVStore` is available as an alternative storage implementation and writes equivalent records to `storage/crawl_logs.csv` beside `products.csv`; the log file is recreated on the first crawl-log write per storage instance. Crawlee's local storage can be read with its dataset tools or the Crawlee API.

## Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `DOMAIN_SOURCE` | `file` | Domain source: `file` or `postgres` |
| `DOMAINS_FILE` | `domains.txt` | File containing one domain per line; relative paths resolve from the process working directory |
| `SEED_URLS` | Domain source result | Optional comma-separated absolute store URLs; overrides the selected domain source, and URLs must not contain a query or fragment |
| `MAX_CONCURRENCY` | `1` | Maximum stores processed concurrently |
| `MAX_REQUESTS_PER_CRAWL` | Number of seeds | Crawlee's request limit |
| `NAVIGATION_TIMEOUT_S` | `30` | Browser navigation timeout |
| `REQUEST_HANDLER_TIMEOUT_S` | `600` | Maximum time per store request handler (10 minutes) |
| `REQUEST_TIMEOUT_MS` | `60000` | Timeout for each product endpoint request (60 seconds) |
| `HEADLESS` | `true` | Run Camoufox headlessly (`true`/`false`, `1`/`0`, `yes`/`no`, or `on`/`off`) |
| `LOG_LEVEL` | `info` | Minimum log severity: `debug`, `info`, `warn`/`warning`, or `error` (case-insensitive) |
| `CAMOUFOX_INSTALL_DIR` | Camoufox default | Optional installed-browser directory; if set, it must contain a supported Camoufox/Firefox executable |
| `KAFKA_BROKERS` / `KAFKA_BROKER` | Disabled | Optional comma-separated broker list or single broker (the singular name is supported for compatibility); setting one enables event streaming |
| `CRAWLER_EVENTS_TOPIC` | — | Kafka topic for crawl success/failure events (required when Kafka is enabled) |
| `CLASSIFICATION_EVENTS_TOPIC` | — | Kafka topic for classification events (required when Kafka is enabled) |
| `EXTRACTION_EVENTS_TOPIC` | — | Kafka topic for extracted product events (required when Kafka is enabled) |
| `EVENT_BATCH_SIZE` | `100` | Maximum number of queued events before a batch is published |
| `EVENT_FLUSH_INTERVAL_MS` | `1000` | Maximum delay before a partial event batch is published |

Invalid numeric, boolean, or URL configuration fails at startup instead of silently falling back.

When Kafka is configured, the crawler batches crawl and product extraction events with KafkaJS. Crawl events include the store URL, normalized domain, duration, status, and (on failure) the error. Extraction events include the product URL, title, numeric price, image URL, and stock status. Event headers include `host` and `region`; host uses `RUNNING_MODE` or, in ECS, the task ID when task metadata is available. Event delivery is best-effort: publish errors are logged and do not fail a crawl. Remaining events are flushed and the producer is closed when the crawler exits. The manager also supports classification events, but the current crawler has no classification step to emit them from.

On Linux, install the browser's system libraries if the host does not already provide them. For example, Playwright provides `npx playwright install-deps firefox`.

## PostgreSQL storage and IAM connector

`PostgreSQLStorage` is the default storage implementation in `src/storage/PostgreSQLStorage.ts`. It uses `src/connectors/postgres/PostgresConnector.ts`, which exports `execute(query, params?)` and `query(query, params?)` backed by one lazy shared pool. Products are upserted in batches of 25; if a batch write fails, its products are retried individually so successful writes are retained, and any failures are reported in an `AggregateError` after all products have been attempted.

| Variable | Description |
| --- | --- |
| `PG_HOST` | Amazon RDS PostgreSQL endpoint |
| `PG_PORT` | PostgreSQL port (1–65535) |
| `PG_DATABASE` | Database name |
| `PG_SCHEMA` | Schema set as the session search path |
| `RDS_IAM_USER` | PostgreSQL user authenticated through RDS IAM |

AWS signing credentials and the region are resolved through the AWS SDK's default provider chains. Configure an AWS region (for example, through `AWS_REGION` or the active profile) and an AWS principal with `rds-db:connect` permission for the target database user. The PostgreSQL user must have the `rds_iam` role. The connector does not use or fall back to a database password. TLS is enabled, but certificate validation is disabled, so any certificate—including self-signed certificates—is accepted; use only on a trusted network.

IAM tokens are valid for 15 minutes; the connector renews them automatically five minutes before expiry and retries failed refreshes. The refreshed token is used when the pool opens subsequent database connections.

```ts
import { PostgreSQLStorage } from './storage/PostgreSQLStorage.js';

const storage = new PostgreSQLStorage();
await storage.store(products);
```

## Add an endpoint adapter

Implement `EndpointAdapter` in `src/adapters`, then register new providers in `src/Crawler.ts`. The registry lives in `src/registry`; HTTP clients are in `src/http`; shared URL and JSON helpers are in `src/utils`. Detection should return `false` for unsupported HTTP statuses or unrecognized response shapes; crawl errors should include endpoint and status context. Return the shared `Product` model from `src/products/Product.ts`.
