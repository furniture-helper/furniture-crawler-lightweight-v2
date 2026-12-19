import { readdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { PlaywrightCrawler } from 'crawlee';
import { launchOptions as createCamoufoxLaunchOptions } from 'camoufox-js';
import { firefox } from 'playwright';
import type { CrawlerConfig } from './config.js';
import { ShopifyCrawler } from './adapters/ShopifyCrawler.js';
import { WooCommerceCrawler } from './adapters/WooCommerceCrawler.js';
import { UnsupportedStoreError } from './errors/UnsupportedStoreError.js';
import { PlaywrightJsonHttpClient } from './http/PlaywrightJsonHttpClient.js';
import { CrawlerRegistry } from './registry/CrawlerRegistry.js';
import type { Storage } from './storage/Storage.js';
import { getStoreDomain, normalizeBaseUrl } from './utils/EndpointUrl.js';
import { logger } from './logging/JsonLogger.js';
import { CrawlerEventStatus, type EventsManager } from './events/EventsManager.js';
import { NoopEventsManager } from './events/NoopEventsManager.js';

const BLOCKED_RESOURCE_TYPES = new Set(['image', 'stylesheet', 'media', 'font']);
const CAMOUFOX_EXECUTABLE_NAMES = new Set([
    'camoufox-bin',
    'camoufox',
    'firefox',
    'firefox-bin',
    'camoufox.exe',
]);

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

async function findCamoufoxExecutable(directory: string): Promise<string | undefined> {
    const pendingDirectories = [resolve(directory)];
    while (pendingDirectories.length > 0) {
        const currentDirectory = pendingDirectories.pop();
        if (currentDirectory === undefined) {
            break;
        }

        let entries;
        try {
            entries = await readdir(currentDirectory, { withFileTypes: true });
        } catch (error) {
            throw new Error(`Unable to scan CAMOUFOX_INSTALL_DIR: ${currentDirectory}`, { cause: error });
        }

        for (const entry of entries) {
            if (entry.isFile() && CAMOUFOX_EXECUTABLE_NAMES.has(entry.name.toLowerCase())) {
                return join(currentDirectory, entry.name);
            }
        }
        for (const entry of entries) {
            if (entry.isDirectory()) {
                pendingDirectories.push(join(currentDirectory, entry.name));
            }
        }
    }
    return undefined;
}

export async function createProductCrawler(
    config: CrawlerConfig,
    storage: Storage,
    eventsManager: EventsManager = new NoopEventsManager(),
): Promise<PlaywrightCrawler> {
    const executablePath = config.camoufoxInstallDir
        ? await findCamoufoxExecutable(config.camoufoxInstallDir)
        : undefined;
    if (config.camoufoxInstallDir && executablePath === undefined) {
        throw new Error(`No Camoufox executable found under ${config.camoufoxInstallDir}`);
    }

    const camoufoxLaunchOptions = await createCamoufoxLaunchOptions({
        headless: config.headless,
        humanize: true,
        os: ['windows', 'macos', 'linux'],
        ...(executablePath ? { executable_path: executablePath } : {}),
    });
    const registry = new CrawlerRegistry([
        new ShopifyCrawler(),
        new WooCommerceCrawler(),
    ]);

    return new PlaywrightCrawler({
        launchContext: {
            launcher: firefox,
            launchOptions: camoufoxLaunchOptions,
        },
        browserPoolOptions: {
            useFingerprints: false,
        },
        maxConcurrency: config.maxConcurrency,
        maxRequestsPerCrawl: config.maxRequestsPerCrawl,
        maxRequestRetries: 0,
        navigationTimeoutSecs: config.navigationTimeoutSecs,
        requestHandlerTimeoutSecs: config.requestHandlerTimeoutSecs,
        preNavigationHooks: [
            async ({ page }, gotoOptions) => {
                gotoOptions.waitUntil = 'domcontentloaded';
                gotoOptions.timeout = config.navigationTimeoutSecs * 1000;
                await page.route('**/*', async (route) => {
                    if (BLOCKED_RESOURCE_TYPES.has(route.request().resourceType())) {
                        await route.abort();
                    } else {
                        await route.continue();
                    }
                });
            },
        ],
        requestHandler: async ({ request, page, pushData }) => {
            const baseUrl = normalizeBaseUrl(new URL(request.url).origin);
            const requestHandlerStartedAt = Date.now();
            const client = new PlaywrightJsonHttpClient(
                page.context().request,
                config.requestTimeoutMs,
            );

            logger.info({ event: 'Request handler started', storeUrl: baseUrl });

            try {
                const adapterSelectionStartedAt = Date.now();
                logger.info({ event: 'Selecting store adapter', storeUrl: baseUrl });
                const adapter = await registry.select(baseUrl, client);
                logger.info({
                    event: 'Store adapter selected',
                    storeUrl: baseUrl,
                    crawler: adapter.name,
                    elapsedMs: Date.now() - adapterSelectionStartedAt,
                });

                const productCrawlStartedAt = Date.now();
                logger.info({
                    event: 'Product crawl started',
                    storeUrl: baseUrl,
                    crawler: adapter.name,
                });
                const products = await adapter.crawl(baseUrl, client, (progress) => {
                    const pageContext = {
                        storeUrl: baseUrl,
                        crawler: adapter.name,
                        page: progress.page,
                        endpointUrl: progress.url,
                    };
                    if (progress.status === 'started') {
                        logger.info({ event: 'Product API page started', ...pageContext });
                        return;
                    }

                    logger.info({
                        event: 'Product API page completed',
                        ...pageContext,
                        itemCount: progress.itemCount,
                        productCount: progress.productCount,
                        elapsedMs: progress.elapsedMs,
                    });
                }, page.url());
                const crawledAt = new Date();
                logger.info({
                    event: 'Product crawl completed',
                    storeUrl: baseUrl,
                    crawler: adapter.name,
                    productCount: products.length,
                    elapsedMs: Date.now() - productCrawlStartedAt,
                });

                if (products.length > 0) {
                    const datasetWriteStartedAt = Date.now();
                    logger.info({
                        event: 'Dataset write started',
                        storeUrl: baseUrl,
                        productCount: products.length,
                    });
                    await pushData(products.map((product) => ({
                        ...product,
                        sourceUrl: baseUrl,
                    })));
                    logger.info({
                        event: 'Dataset write completed',
                        storeUrl: baseUrl,
                        productCount: products.length,
                        elapsedMs: Date.now() - datasetWriteStartedAt,
                    });
                }

                const storageWriteStartedAt = Date.now();
                logger.info({
                    event: 'Storage write started',
                    storeUrl: baseUrl,
                    productCount: products.length,
                });
                await storage.store(products);
                logger.info({
                    event: 'Storage write completed',
                    storeUrl: baseUrl,
                    productCount: products.length,
                    elapsedMs: Date.now() - storageWriteStartedAt,
                });
                logger.info({
                    event: 'Crawl result',
                    storeUrl: baseUrl,
                    crawler: adapter.name,
                    productCount: products.length,
                    elapsedMs: Date.now() - requestHandlerStartedAt,
                });

                try {
                    for (const product of products) {
                        await eventsManager.pushCrawlEvent(baseUrl, 0, CrawlerEventStatus.SUCCESS);
                        await eventsManager.pushClassificationEvent(product.productUrl, "product");
                        await eventsManager.pushExtractionEvent(
                            product.productUrl,
                            product.title,
                            Number(product.price),
                            product.image,
                            product.available,
                        );
                    }
                } catch (error) {
                    logger.error({
                        event: 'Failed to push events',
                        storeUrl: baseUrl,
                        error: errorMessage(error),
                    });
                }

                await storage.logCrawl(getStoreDomain(baseUrl), products.length, crawledAt);
                for (const product of products) {
                    const productPrice = Number(product.price);
                    if (product.price.trim().length === 0 || !Number.isFinite(productPrice)) {
                        logger.warn({
                            event: 'Skipping extraction event with an invalid product price',
                            storeUrl: baseUrl,
                            productUrl: product.productUrl,
                            price: product.price,
                        });
                        continue;
                    }
                    await eventsManager.pushExtractionEvent(
                        product.productUrl,
                        product.title,
                        productPrice,
                        product.image,
                        product.available,
                    );
                }
                await eventsManager.pushCrawlEvent(
                    baseUrl,
                    Date.now() - requestHandlerStartedAt,
                    CrawlerEventStatus.SUCCESS,
                );
            } catch (error) {
                if (error instanceof UnsupportedStoreError) {
                    logger.info({
                        event: 'No registered crawler supports this store',
                        storeUrl: baseUrl,
                        elapsedMs: Date.now() - requestHandlerStartedAt,
                    });
                    return;
                }
                logger.error({
                    event: 'Store crawl failed',
                    storeUrl: baseUrl,
                    error: errorMessage(error),
                    elapsedMs: Date.now() - requestHandlerStartedAt,
                });
                await eventsManager.pushCrawlEvent(
                    baseUrl,
                    Date.now() - requestHandlerStartedAt,
                    CrawlerEventStatus.FAILURE,
                    errorMessage(error),
                );
                throw error;
            }
        },
    });
}
