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
import { normalizeBaseUrl } from './utils/EndpointUrl.js';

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

export async function createProductCrawler(config: CrawlerConfig): Promise<PlaywrightCrawler> {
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
            const client = new PlaywrightJsonHttpClient(
                page.context().request,
                config.requestTimeoutMs,
            );

            try {
                const adapter = await registry.select(baseUrl, client);
                const products = await adapter.crawl(baseUrl, client);
                if (products.length > 0) {
                    await pushData(products.map((product) => ({
                        ...product,
                        sourceUrl: baseUrl,
                        crawler: adapter.name,
                    })));
                }
                log.info('Crawl result', {
                    storeUrl: baseUrl,
                    crawler: adapter.name,
                    productCount: products.length,
                });
            } catch (error) {
                if (error instanceof UnsupportedStoreError) {
                    log.info('No registered crawler supports this store', { storeUrl: baseUrl });
                    return;
                }
                log.error('Store crawl failed', {
                    storeUrl: baseUrl,
                    error: errorMessage(error),
                });
                throw error;
            }
        },
    });
}
