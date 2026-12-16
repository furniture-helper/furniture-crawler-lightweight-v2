import assert from 'node:assert/strict';
import test from 'node:test';
import type { EndpointAdapter } from '../adapters/EndpointAdapter.js';
import { UnsupportedStoreError } from '../errors/UnsupportedStoreError.js';
import { CrawlerRegistry } from './CrawlerRegistry.js';
import type { JsonHttpClient } from '../http/JsonHttpClient.js';

const client: JsonHttpClient = {
    async getJson() {
        return { status: 200, body: null };
    },
};

test('selects the first adapter that detects support', async () => {
    const calls: string[] = [];
    const adapters: EndpointAdapter[] = [
        {
            name: 'first',
            async detect() {
                calls.push('first');
                return false;
            },
            async crawl() {
                return [];
            },
        },
        {
            name: 'second',
            async detect() {
                calls.push('second');
                return true;
            },
            async crawl() {
                return [];
            },
        },
        {
            name: 'third',
            async detect() {
                calls.push('third');
                return true;
            },
            async crawl() {
                return [];
            },
        },
    ];

    const selected = await new CrawlerRegistry(adapters).select('https://shop.example', client);

    assert.equal(selected.name, 'second');
    assert.deepEqual(calls, ['first', 'second']);
});

test('reports stores unsupported by every adapter', async () => {
    const registry = new CrawlerRegistry([{
        name: 'unsupported',
        async detect() {
            return false;
        },
        async crawl() {
            return [];
        },
    }]);

    await assert.rejects(
        registry.select('https://shop.example', client),
        UnsupportedStoreError,
    );
});
