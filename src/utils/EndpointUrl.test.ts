import assert from 'node:assert/strict';
import test from 'node:test';
import { buildEndpointUrl, getStoreDomain, normalizeBaseUrl } from './EndpointUrl.js';

test('normalizes a store URL and replaces its path with the endpoint path', () => {
    assert.equal(
        buildEndpointUrl('https://shop.example/catalog', '/products.json', [
            ['limit', '100'],
            ['page', '2'],
        ]),
        'https://shop.example/products.json?limit=100&page=2',
    );
});

test('gets the store domain without a scheme, port, or leading www', () => {
    assert.equal(getStoreDomain('https://www.shop.example/catalog'), 'shop.example');
    assert.equal(getStoreDomain('http://shop.example:8080'), 'shop.example');
});

test('rejects invalid schemes, relative URLs, queries, and fragments', () => {
    assert.throws(() => normalizeBaseUrl('/shop'), /absolute store URL/);
    assert.throws(() => normalizeBaseUrl('ftp://shop.example'), /HTTP or HTTPS/);
    assert.throws(() => normalizeBaseUrl('https://shop.example?preview=true'), /query string or fragment/);
    assert.throws(() => normalizeBaseUrl('https://shop.example#products'), /query string or fragment/);
});
