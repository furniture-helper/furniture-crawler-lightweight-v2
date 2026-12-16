import assert from 'node:assert/strict';
import test from 'node:test';
import { buildEndpointUrl, normalizeBaseUrl } from './EndpointUrl.js';

test('normalizes a store URL and replaces its path with the endpoint path', () => {
    assert.equal(
        buildEndpointUrl('https://shop.example/catalog', '/products.json', [
            ['limit', '10'],
            ['page', '2'],
        ]),
        'https://shop.example/products.json?limit=10&page=2',
    );
});

test('rejects invalid schemes, relative URLs, queries, and fragments', () => {
    assert.throws(() => normalizeBaseUrl('/shop'), /absolute store URL/);
    assert.throws(() => normalizeBaseUrl('ftp://shop.example'), /HTTP or HTTPS/);
    assert.throws(() => normalizeBaseUrl('https://shop.example?preview=true'), /query string or fragment/);
    assert.throws(() => normalizeBaseUrl('https://shop.example#products'), /query string or fragment/);
});
