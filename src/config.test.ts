import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SEED_URLS, loadConfig } from './config.js';
import { EventCategory } from './events/EventsManager.js';

test('uses the documented store list and conservative runtime defaults', () => {
    const config = loadConfig({});
    const defaultSeedCount = DEFAULT_SEED_URLS.length;

    assert.ok(defaultSeedCount > 0);
    assert.equal(config.seedUrls.length, defaultSeedCount);
    assert.equal(config.maxConcurrency, 1);
    assert.equal(config.maxRequestsPerCrawl, defaultSeedCount);
    assert.equal(config.headless, true);
    assert.equal(config.seedUrls[0], 'https://damro.lk');
    assert.equal(config.seedUrls.at(-1), 'https://pcpro.lk');
});

test('accepts seed and runtime overrides', () => {
    const config = loadConfig({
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

test('rejects invalid input rather than silently accepting it', () => {
    assert.throws(() => loadConfig({ SEED_URLS: 'ftp://shop.example' }), /HTTP or HTTPS/);
    assert.throws(() => loadConfig({ MAX_CONCURRENCY: '0' }), /positive integer/);
    assert.throws(() => loadConfig({ HEADLESS: 'sometimes' }), /must be a boolean/);
});

test('keeps event streaming disabled unless Kafka brokers are configured', () => {
    assert.equal(loadConfig({}).events, undefined);
});

test('accepts Kafka brokers, per-category topics, and batch settings', () => {
    const config = loadConfig({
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

test('accepts the singular KAFKA_BROKER setting from the original integration', () => {
    const config = loadConfig({
        KAFKA_BROKER: 'kafka:9092',
        CRAWLER_EVENTS_TOPIC: 'crawler-events',
        CLASSIFICATION_EVENTS_TOPIC: 'classification-events',
        EXTRACTION_EVENTS_TOPIC: 'extraction-events',
    });

    assert.deepEqual(config.events?.brokers, ['kafka:9092']);
});

test('requires a Kafka topic for each event category when Kafka is enabled', () => {
    assert.throws(
        () => loadConfig({ KAFKA_BROKERS: 'kafka:9092' }),
        /topic environment variable for crawl events is required/,
    );
    assert.throws(() => loadConfig({ KAFKA_BROKERS: ' , ' }), /must contain at least one broker/);
});
