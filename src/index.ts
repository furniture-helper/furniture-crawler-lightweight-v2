import { createProductCrawler } from './Crawler.js';
import { loadConfig } from './config.js';
import { PostgreSQLStorage } from './storage/PostgreSQLStorage.js';
import {CSVStore} from "./storage/CSVStore.js";

async function main(): Promise<void> {
    const config = loadConfig();
    // const storage = new PostgreSQLStorage();
    const storage = new CSVStore();
    const crawler = await createProductCrawler(config, storage);
    await crawler.run(config.seedUrls);
}

main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`Crawler startup failed: ${message}`);
    process.exitCode = 1;
});
