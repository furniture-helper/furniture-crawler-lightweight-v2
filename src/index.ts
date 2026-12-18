import { createProductCrawler } from './Crawler.js';
import { loadConfig } from './config.js';
import { PostgreSQLStorage } from './storage/PostgreSQLStorage.js';
import { logger } from './logging/JsonLogger.js';
import { KafkaEventsManager } from './events/KafkaEventsManager.js';
import { NoopEventsManager } from './events/NoopEventsManager.js';

async function main(): Promise<void> {
    const config = await loadConfig();
    const storage = new PostgreSQLStorage();
    // const storage = new CSVStore();
    const eventsManager = config.events
        ? new KafkaEventsManager(config.events)
        : new NoopEventsManager();
    try {
        const crawler = await createProductCrawler(config, storage, eventsManager);
        await crawler.run(config.seedUrls);
    } finally {
        await eventsManager.close();
    }
}

main().catch((error: unknown) => {
    const message = error instanceof Error ? error.message : String(error);
    logger.error({ event: 'Crawler startup failed', error: message });
    process.exitCode = 1;
});
