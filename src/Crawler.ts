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
        requestHandler: async ({ request, page, pushData, log }) => {
            const baseUrl = normalizeBaseUrl(new URL(request.url).origin);
            const requestHandlerStartedAt = Date.now();
            const client = new PlaywrightJsonHttpClient(
                page.context().request,
                config.requestTimeoutMs,
            );

            log.info('Request handler started', { storeUrl: baseUrl });

            try {
                const adapterSelectionStartedAt = Date.now();
                log.info('Selecting store adapter', { storeUrl: baseUrl });
                const adapter = await registry.select(baseUrl, client);
                log.info('Store adapter selected', {
                    storeUrl: baseUrl,
                    crawler: adapter.name,
                    elapsedMs: Date.now() - adapterSelectionStartedAt,
                });

                const productCrawlStartedAt = Date.now();
                log.info('Product crawl started', {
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
                        log.info('Product API page started', pageContext);
                        return;
                    }

                    log.info('Product API page completed', {
                        ...pageContext,
                        itemCount: progress.itemCount,
                        productCount: progress.productCount,
                        elapsedMs: progress.elapsedMs,
                    });
                });
                const crawledAt = new Date();
                log.info('Product crawl completed', {
                    storeUrl: baseUrl,
                    crawler: adapter.name,
                    productCount: products.length,
                    elapsedMs: Date.now() - productCrawlStartedAt,
                });
                await storage.LogCrawl(getStoreDomain(baseUrl), products.length, crawledAt);

                if (products.length > 0) {
                    const datasetWriteStartedAt = Date.now();
                    log.info('Dataset write started', {
                        storeUrl: baseUrl,
                        productCount: products.length,
                    });
                    await pushData(products.map((product) => ({
                        ...product,
                        sourceUrl: baseUrl,
                    })));
                    log.info('Dataset write completed', {
                        storeUrl: baseUrl,
                        productCount: products.length,
                        elapsedMs: Date.now() - datasetWriteStartedAt,
                    });
                }

                const storageWriteStartedAt = Date.now();
                log.info('Storage write started', {
                    storeUrl: baseUrl,
                    productCount: products.length,
                });
                await storage.store(products);
                log.info('Storage write completed', {
                    storeUrl: baseUrl,
                    productCount: products.length,
                    elapsedMs: Date.now() - storageWriteStartedAt,
                });
                log.info('Crawl result', {
                    storeUrl: baseUrl,
                    crawler: adapter.name,
                    productCount: products.length,
                    elapsedMs: Date.now() - requestHandlerStartedAt,
                });
            } catch (error) {
                if (error instanceof UnsupportedStoreError) {
                    log.info('No registered crawler supports this store', {
                        storeUrl: baseUrl,
                        elapsedMs: Date.now() - requestHandlerStartedAt,
                    });
                    return;
                }
                log.error('Store crawl failed', {
                    storeUrl: baseUrl,
                    error: errorMessage(error),
                    elapsedMs: Date.now() - requestHandlerStartedAt,
                });
                throw error;
            }
        },
    });
}
