# Crawlee + Playwright + Camoufox implementation handoff

This guide describes the crawler as it exists in the current working tree, so another agent can reproduce the integration pattern without mistaking inactive or locally changed code for the intended production setup. “Camofoux” is interpreted as **Camoufox** (`camoufox-js`).

## Architecture at a glance

```text
src/index.ts
  └─ Crawler.create()
       ├─ camoufox-js creates Firefox launch options
       └─ Crawlee PlaywrightCrawler
            ├─ Playwright Firefox launcher
            ├─ pre-navigation hooks (filter, backoff, navigation and routing)
            ├─ post-navigation redirect handling
            └─ request handler (process/store page, discover links, emit events)

Discovered links → PostgreSQL pages table
External queue publisher → SQS URL queue → Crawlee requests
Rendered page → LocalStorage or AWS S3
Crawl/extraction events → Kafka
```

The browser automation is implemented in `src/Crawler.ts`. Crawlee owns the crawl lifecycle and request handling; Playwright supplies the `Page` and Firefox browser APIs; Camoufox supplies launch options for the Firefox-based browser. Site-specific page adjustments are isolated in `src/Specializations/`.

## Dependencies and project setup

`package.json` declares these runtime dependencies:

| Package       | Role                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------- |
| `crawlee`     | `PlaywrightCrawler`, Crawlee configuration, crawl contexts, hooks, and request lifecycle |
| `playwright`  | Playwright types and the Firefox launcher passed to Crawlee                              |
| `camoufox-js` | Camoufox launch-option generation and browser download                                   |

The current lockfile resolves Crawlee `3.18.2`, Playwright `1.57.0`, and `camoufox-js` `0.11.5`; the package manifest uses compatible version ranges. TypeScript compiles `src/` into `dist/`; `npm start` runs `dist/index.js`, while `npm run dev` runs `src/index.ts` through `ts-node`.

## Constructing the crawler

`src/Crawler.ts` sets Crawlee's global configuration before creating a crawler:

- `systemInfoV2: true`
- `availableMemoryRatio: 0.8`
- `maxUsedCpuRatio: 0.8`
- `containerized: true`

`Crawler.create()` is asynchronous. It creates the class instance, finds the Camoufox executable (if already installed), awaits Camoufox launch-option generation, then constructs one `PlaywrightCrawler`. Keeping construction in an async factory is necessary because both the Camoufox options and crawler setup depend on asynchronous work.

The crawler settings currently include:

| Setting                                         | Current value / default | Purpose                                                                 |
| ----------------------------------------------- | ----------------------: | ----------------------------------------------------------------------- |
| `headless`                                      |                 `false` | Passed to Crawlee and Camoufox. This is the current working-tree value. |
| `maxRequestsPerCrawl`                           |                    `10` | Configurable crawl request cap                                          |
| `maxConcurrency`                                |                     `3` | Configurable concurrency cap                                            |
| `maxRequestsPerMinute`                          |                    `50` | Configurable request rate                                               |
| `autoscaledPoolOptions.desiredConcurrencyRatio` |                   `0.8` | Target utilization for Crawlee's autoscaled pool                        |
| `requestHandlerTimeoutSecs`                     |                    `30` | Maximum request-handler time                                            |
| `navigationTimeoutSecs`                         |                    `30` | Navigation timeout                                                      |
| `persistCookiesPerSession`                      |                  `true` | Reuse cookies within a Crawlee session                                  |
| `maxRequestRetries`                             |                     `0` | Disable Crawlee request retries                                         |

The limits and timeouts come from `src/config.ts`; positive integer environment values override defaults. Supported variables are `MAX_REQUESTS_PER_CRAWL`, `MAX_CONCURRENCY`, `MAX_REQUESTS_PER_MINUTE`, `REQUEST_HANDLER_TIMEOUT_S`, and `NAVIGATION_TIMEOUT_S`. Invalid, zero, or negative values fall back to defaults.

## Playwright and Camoufox browser launch

The integration in `Crawler.create()` follows this pattern:

1. Select the Camoufox install directory from `CAMOUFOX_INSTALL_DIR`, defaulting to `/app/.cache/camoufox`.
2. Recursively scan it for a browser executable named `camoufox-bin`, `camoufox`, `firefox`, `firefox-bin`, or `camoufox.exe`.
3. Call `launchOptions` from `camoufox-js` with `headless`, `humanize: true`, and the OS list `['windows', 'macos', 'linux']`. Pass `executable_path` only when the scan found a binary.
4. Give Crawlee `launchContext: { launcher: firefox, launchOptions: camoufoxLaunchOptions }`, where `firefox` is imported from `playwright`.
5. Set `browserPoolOptions.useFingerprints` to `false`. The launch options still come from Camoufox; this setting disables Crawlee's separate browser-pool fingerprint handling.

In the Docker runner stage, `npx playwright install-deps firefox` installs Firefox's system dependencies, and `npx camoufox-js fetch` downloads Camoufox into the configured install directory. Browser downloads are disabled while npm dependencies are installed, then enabled for the explicit Camoufox fetch.

## Navigation hooks and network control

Hooks are registered in `Crawler.create()` and run around Crawlee's navigation:

### Pre-navigation hooks (in registration order)

1. **Blacklist check** (`checkForBlackListedUrl` in `src/utils/crawler_utils.ts`): marks a request as a download/skip, deletes its database and SQS records, and throws `AbortedRequestError` for excluded URLs.
2. **Per-domain backoff** (`isInIgnoredDomain`): skips the domain for one minute after a 403 or 429. During the backoff it sets `noRetry` and `skipNavigation`, then throws `AbortedRequestError`.
3. **Navigation options and 404 detection**: sets the navigation timeout in milliseconds and `waitUntil: 'domcontentloaded'`. A response listener tags a request as a 404 when the response URL and requested URL match or prefix one another.
4. **Resource interception**: routes all requests and aborts resource types `image`, `stylesheet`, `media`, `font`, and `other`; other requests continue.
5. **DOM readiness** (`waitForDomContentLoaded`): waits for `domcontentloaded` unless navigation was skipped.

The crawler also registers `checkForRedirect` as a post-navigation hook. It normalizes the original and final URLs, marks the original URL as a crawled redirect in the database, deletes the old SQS message, and updates the request URL and `loadedUrl` to the final URL. If the destination is blacklisted, it marks that request not to retry and as a download.

`blockAds`, `blockIframes`, and `blockUnnecessaryResources` are available in `crawler_utils.ts`, but their hook registrations are commented out. Do not treat them as active behavior.

## Request processing lifecycle

The `PlaywrightCrawlingContext` handler in `src/Crawler.ts` processes each successfully navigated request in this order:

1. Save a start timestamp in `request.userData`.
2. Handle download, skipped-navigation, missing-`loadedUrl`, and 404 cases as failures/inactive URLs; return without parsing the page.
3. Add a second Playwright route that aborts matching image, CSS, and font URLs. Then wait up to five seconds each for `load` and `networkidle`; timeouts are logged and do not fail the request.
4. Treat pages with fewer than 50 non-whitespace body-text characters as useless and mark them inactive.
5. Resolve a site specialization through `getSpecialization(url, page)` and apply it when present. The active specialization is for `buyabans.com`, which hides the mini-cart overlay. The Celltronics and Ugreen specializations are currently commented out.
6. Rewrite relative `href`, `src`, `action`, and `data` attributes to absolute URLs, then remove common page elements (currently `.wd-products-nav` and `.xoo-wsc-markup`).
7. Store the rendered HTML using the configured `PageStorage` implementation.
8. Delete the completed SQS message, discover and persist eligible same-host links, extract JSON-LD product details, publish a success crawl event, reset the consecutive-error counter, and ask the external queue for more work.

Link discovery is implemented in `addNewUrls()` rather than Crawlee's `enqueueLinks()`: it reads anchor `href`s through the Playwright page, resolves them against the final page URL, keeps same-host URLs, removes fragments and duplicates, applies `transformUrl()`, then calls `DatabaseUpsertQueue.checkAndInsertNewUrl()`. The database/SQS pipeline, rather than Crawlee's request queue, is the source of newly discovered crawl work.

## External queue, storage, and event flow

- **SQS:** `src/CrawlerQueue/Queue.ts` receives URL messages and tracks receipt handles so completed or rejected messages can be deleted. It filters blacklisted URLs and URLs crawled within the preceding 60 hours. `Crawler.add()` adds URLs to Crawlee's internal request queue, while `addToQueue()` fetches from SQS only when Crawlee has fewer than five pending requests. Newly discovered URLs are inserted into PostgreSQL here; any publisher that transfers eligible rows to SQS is outside this crawler source.
- **PostgreSQL:** `DatabaseUpsertQueue` records newly discovered URLs and page status. Successful AWS storage writes an S3 key back to the `pages` table. The crawler uses this queue for redirect, inactive, blacklist, and crawl-status updates.
- **Page storage:** `PAGE_STORAGE` selects `LocalStorage` (default) or `AWSStorage`. Local storage writes rendered HTML under `pages/html/`; AWS storage uploads HTML to the configured S3 bucket and upserts the page record.
- **Kafka:** `KafkaEventsManager` is the configured event publisher. The crawler emits success/failure crawl events; JSON-LD extraction can emit product extraction events. Event publishing failures are logged rather than making the page handler fail.

## Current entrypoint behavior and caveats

`src/index.ts` currently seeds a single URL, `https://strong.lk/products.json?limit=250&page=1`, and runs the crawler with an outer timeout controlled by `TIMEOUT_MINS` (default 60). On timeout it calls `crawler.stop()`, waits for shutdown, and exits; after normal completion it also waits before exiting.

The usual initial SQS setup and message-loading code in `index.ts` is commented out, including `Queue.init()`. The crawler's `addToQueue()` still calls `Queue.getMessage()`, so restore and configure queue initialization before expecting the external SQS path to run. Also review `Queue.getMessage()`'s receipt-handle capacity guard before reusing it: with the default `MAX_REQUESTS_PER_CRAWL=10`, its threshold (`maxRequestsPerCrawl - 10`) is zero, so it returns without receiving messages.

Other current behavior worth checking when adapting:

- The working tree sets `headless: false`; change it deliberately if the deployment should run headlessly.
- A request with `statusCode === 404` has two consecutive equivalent checks in the handler; the first returns, making the second branch unreachable.
- The resource-type route in the pre-navigation hooks and the URL-pattern route in the handler overlap. Keep one coherent interception policy when copying the design, and verify that scripts/documents required by the target site are not blocked.
- `maxRequestRetries` is zero, while a separate counter stops the crawler after five consecutive non-skipped request failures.
- The hard-coded seed is an example/current local setting, not a reusable seed-discovery strategy.

## Container recipe

`Dockerfile` uses Node `24.12.0` in a builder and runner stage:

1. The builder disables Playwright's automatic browser download, installs npm dependencies, copies TypeScript sources/configuration, and runs `npm run build`.
2. The runner sets `NODE_ENV=production`, installs production dependencies without automatic Playwright browser downloads, installs Firefox system libraries, and fetches Camoufox into `/app/.cache/camoufox`.
3. The compiled `dist/` output is copied from the builder and the container starts with `node dist/index.js`.

Keep the browser package, Camoufox binary, and runtime image compatible. The launcher scans the configured Camoufox directory, so a custom install path must be set consistently in both the Docker image and the application environment.

## Recreating the pattern in another crawler

1. Add Crawlee, Playwright, and `camoufox-js` as runtime dependencies, and compile the crawler code for the runtime image.
2. Implement an async crawler factory: generate Camoufox launch options, then pass Playwright's Firefox launcher and those options to Crawlee's `PlaywrightCrawler`.
3. Put resource filtering, per-domain policy, navigation waits, and redirect handling in Crawlee hooks; keep extraction and persistence in the request handler.
4. Choose one durable request-queue design. If using SQS plus a database as here, initialize the SQS client before fetching, define acknowledgement/deletion semantics, and test the queue-capacity guard.
5. Keep page persistence behind a small interface so local HTML storage and cloud object storage can share the same handler.
6. Replace this project's domain allow-list, blacklist rules, seed URL, site specializations, persistence destinations, and event topics with the target project's values.
7. Validate the browser binary is installed in the container and that the browser's system libraries are present; then test a success page, redirect, 404, blocked URL, and a failed navigation.

## Source map

| Concern                                                            | Source                                                                                               |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| Crawlee setup, Camoufox launch, hooks, and page handler            | `src/Crawler.ts`                                                                                     |
| Runtime defaults and environment overrides                         | `src/config.ts`                                                                                      |
| Process entrypoint and overall timeout                             | `src/index.ts`                                                                                       |
| URL filtering, redirects, interception helpers, and link discovery | `src/utils/crawler_utils.ts`                                                                         |
| SQS request queue                                                  | `src/CrawlerQueue/Queue.ts`                                                                          |
| Storage interface and implementations                              | `src/PageStorage/PageStorage.ts`, `src/PageStorage/LocalStorage.ts`, `src/PageStorage/AWSStorage.ts` |
| Per-domain specializations                                         | `src/Specializations/Specialization.ts` and sibling specialization files                             |
| Runtime dependencies and commands                                  | `package.json`, `package-lock.json`                                                                  |
| Build and browser installation                                     | `Dockerfile`                                                                                         |
