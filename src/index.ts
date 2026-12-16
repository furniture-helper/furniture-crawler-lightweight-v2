import { createProductCrawler } from './Crawler.js';
import { loadConfig } from './config.js';
import { buildShopifyEndpointUrl } from './adapters/ShopifyCrawler.js';

async function main(): Promise<void> {
    const config = loadConfig();
    const crawler = await createProductCrawler(config);
    const initialRequests = config.seedUrls.map((baseUrl) => buildShopifyEndpointUrl(baseUrl, 1));
    await crawler.run(initialRequests);
}

main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Crawler startup failed: ${message}`);
    process.exitCode = 1;
});
