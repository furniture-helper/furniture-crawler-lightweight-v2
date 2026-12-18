import assert from 'node:assert/strict';
import test from 'node:test';
import { loadConfig } from './config.js';
import { EventCategory } from './events/EventsManager.js';

test('loads the documented domains from the default file and uses conservative runtime defaults', async () => {
    const config = await loadConfig({});

    assert.ok(config.seedUrls.length > 0);
    assert.equal(config.maxRequestsPerCrawl, config.seedUrls.length);
    assert.equal(config.maxConcurrency, 1);
    assert.equal(config.requestHandlerTimeoutSecs, 600);
    assert.equal(config.requestTimeoutMs, 60_000);
    assert.equal(config.headless, true);
    assert.equal(config.seedUrls[0], 'https://damro.lk');
    assert.equal(config.seedUrls.at(-1), 'https://pcpro.lk');
});

test('accepts seed and runtime overrides', async () => {
    const config = await loadConfig({
        SEED_URLS: 'https://shop.example/store, http://second.example',
        MAX_CONCURRENCY: '3',
        MAX_REQUESTS_PER_CRAWL: '4',
        NAVIGATION_TIMEOUT_S: '45',
        REQUEST_HANDLER_TIMEOUT_S: '90',
        REQUEST_TIMEOUT_MS: '15000',
        HEADLESS: 'false',
        CAMOUFOX_INSTALL_DIR: 'C:\\camoufox',
    });

    assert.deepEqual(config.seedUrls, ['https://shop.example', 'http://second.example']);
    assert.equal(config.maxConcurrency, 3);
    assert.equal(config.maxRequestsPerCrawl, 4);
    assert.equal(config.navigationTimeoutSecs, 45);
    assert.equal(config.requestHandlerTimeoutSecs, 90);
    assert.equal(config.requestTimeoutMs, 15_000);
    assert.equal(config.headless, false);
    assert.equal(config.camoufoxInstallDir, 'C:\\camoufox');
});

test('rejects invalid input rather than silently accepting it', async () => {
    await assert.rejects(loadConfig({ SEED_URLS: 'ftp://shop.example' }), /HTTP or HTTPS/);
    await assert.rejects(loadConfig({ MAX_CONCURRENCY: '0' }), /positive integer/);
    await assert.rejects(loadConfig({ HEADLESS: 'sometimes' }), /must be a boolean/);
    await assert.rejects(loadConfig({ DOMAIN_SOURCE: 'remote' }), /DOMAIN_SOURCE must be either file or postgres/);
});

test('keeps event streaming disabled unless Kafka brokers are configured', async () => {
    assert.equal((await loadConfig({})).events, undefined);
});

test('accepts Kafka brokers, per-category topics, and batch settings', async () => {
    const config = await loadConfig({
        KAFKA_BROKERS: 'kafka-a:9092, kafka-b:9092',
        CRAWLER_EVENTS_TOPIC: 'crawler-events',
        CLASSIFICATION_EVENTS_TOPIC: 'classification-events',
        EXTRACTION_EVENTS_TOPIC: 'extraction-events',
        EVENT_BATCH_SIZE: '25',
        EVENT_FLUSH_INTERVAL_MS: '500',
    });

    assert.deepEqual(config.events, {
        brokers: ['kafka-a:9092', 'kafka-b:9092'],
        topics: {
            [EventCategory.CRAWL]: 'crawler-events',
            [EventCategory.CLASSIFICATION]: 'classification-events',
            [EventCategory.EXTRACTION]: 'extraction-events',
        },
        batchSize: 25,
        flushIntervalMs: 500,
    });
});

test('accepts the singular KAFKA_BROKER setting from the original integration', async () => {
    const config = await loadConfig({
        KAFKA_BROKER: 'kafka:9092',
        CRAWLER_EVENTS_TOPIC: 'crawler-events',
        CLASSIFICATION_EVENTS_TOPIC: 'classification-events',
        EXTRACTION_EVENTS_TOPIC: 'extraction-events',
    });

    assert.deepEqual(config.events?.brokers, ['kafka:9092']);
});

test('requires a Kafka topic for each event category when Kafka is enabled', async () => {
    await assert.rejects(
        loadConfig({ KAFKA_BROKERS: 'kafka:9092' }),
        /topic environment variable for crawl events is required/,
    );
    await assert.rejects(loadConfig({ KAFKA_BROKERS: ' , ' }), /must contain at least one broker/);
});
