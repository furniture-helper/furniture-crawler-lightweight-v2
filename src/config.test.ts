import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_SEED_URLS, loadConfig } from './config.js';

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
