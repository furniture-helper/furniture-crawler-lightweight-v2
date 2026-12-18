import assert from 'node:assert/strict';
import test from 'node:test';
import {
    WooCommerceCrawler,
    buildWooCommerceEndpointUrl,
    formatWooCommercePrice,
} from './WooCommerceCrawler.js';
import type { PageCrawlProgress } from './EndpointAdapter.js';
import type { JsonHttpClient, JsonHttpResponse } from '../http/JsonHttpClient.js';
import { DEFAULT_REQUEST_GAP_MS, RequestThrottle } from '../http/RequestThrottle.js';

class FakeJsonHttpClient implements JsonHttpClient {
    readonly urls: string[] = [];

    constructor(private readonly responses: JsonHttpResponse[]) {}

    async getJson(url: string): Promise<JsonHttpResponse> {
        this.urls.push(url);
        const response = this.responses.shift();
        if (response === undefined) {
            throw new Error(`No fake response available for ${url}`);
        }
        return response;
    }
}

function makeWooCommerceProduct(index: number) {
    return {
        name: `Product ${index}`,
        sku: `SKU-${index}`,
        permalink: `https://shop.example/product-${index}/`,
        prices: { price: '1234', currency_minor_unit: 2 },
        images: index === 0 ? [{ src: 'https://shop.example/product.jpg' }] : [],
        is_in_stock: index % 2 === 0,
    };
}

function noWaitThrottle(): RequestThrottle {
    return new RequestThrottle(DEFAULT_REQUEST_GAP_MS, async () => {});
}

test('builds WooCommerce pagination URLs', () => {
    assert.equal(
        buildWooCommerceEndpointUrl('https://shop.example/store', 3),
        'https://shop.example/wp-json/wc/store/v1/products?per_page=100&page=3',
    );
});

test('formats minor-unit prices without floating-point arithmetic', () => {
    assert.equal(formatWooCommercePrice('1234', 2), '12.34');
    assert.equal(formatWooCommercePrice('5', 2), '0.05');
    assert.equal(formatWooCommercePrice('-1234', 2), '-12.34');
    assert.equal(formatWooCommercePrice('1234', 0), '1234');
    assert.equal(formatWooCommercePrice('', 2), '');
    assert.throws(() => formatWooCommercePrice('12.34', 2), /only digits/);
    assert.throws(() => formatWooCommercePrice('1234', -1), /non-negative integer/);
});

test('maps products and continues after a full page', async () => {
    const firstPage = Array.from({ length: 100 }, (_, index) => makeWooCommerceProduct(index));
    const client = new FakeJsonHttpClient([
        { status: 200, body: firstPage },
        { status: 200, body: [makeWooCommerceProduct(100)] },
    ]);
    const pageProgress: PageCrawlProgress[] = [];

    const products = await new WooCommerceCrawler(noWaitThrottle()).crawl(
        'https://shop.example',
        client,
        (progress) => pageProgress.push(progress),
    );

    assert.equal(products.length, 101);
    assert.deepEqual(products[0], {
        title: 'Product 0',
        sku: 'SKU-0',
        image: 'https://shop.example/product.jpg',
        price: '12.34',
        available: true,
        productUrl: 'https://shop.example/product-0/',
        domain: 'shop.example',
    });
    assert.deepEqual(client.urls, [
        'https://shop.example/wp-json/wc/store/v1/products?per_page=100&page=1',
        'https://shop.example/wp-json/wc/store/v1/products?per_page=100&page=2',
    ]);
    assert.deepEqual(
        pageProgress.map(({ status, page, url }) => ({ status, page, url })),
        [
            { status: 'started', page: 1, url: 'https://shop.example/wp-json/wc/store/v1/products?per_page=100&page=1' },
            { status: 'completed', page: 1, url: 'https://shop.example/wp-json/wc/store/v1/products?per_page=100&page=1' },
            { status: 'started', page: 2, url: 'https://shop.example/wp-json/wc/store/v1/products?per_page=100&page=2' },
            { status: 'completed', page: 2, url: 'https://shop.example/wp-json/wc/store/v1/products?per_page=100&page=2' },
        ],
    );
    assert.deepEqual(
        pageProgress
            .filter((progress) => progress.status === 'completed')
            .map(({ itemCount, productCount }) => ({ itemCount, productCount })),
        [
            { itemCount: 100, productCount: 100 },
            { itemCount: 1, productCount: 1 },
        ],
    );
});

test('detects a valid empty WooCommerce product array', async () => {
    const client = new FakeJsonHttpClient([{ status: 200, body: [] }]);

    assert.equal(await new WooCommerceCrawler().detect('https://shop.example', client), true);
});

test('waits 10 seconds between WooCommerce JSON requests', async () => {
    let clock = 0;
    const waits: number[] = [];
    const client: JsonHttpClient = {
        async getJson() {
            clock += 1;
            return { status: 200, body: [] };
        },
    };
    const crawler = new WooCommerceCrawler(new RequestThrottle(
        DEFAULT_REQUEST_GAP_MS,
        async (milliseconds) => {
            waits.push(milliseconds);
            clock += milliseconds;
        },
        () => clock,
    ));

    await crawler.detect('https://shop.example', client);
    await crawler.crawl('https://shop.example', client);

    assert.deepEqual(waits, [DEFAULT_REQUEST_GAP_MS]);
});

test('fails explicitly when the currency minor-unit value is missing', async () => {
    const client = new FakeJsonHttpClient([
        {
            status: 200,
            body: [{
                name: 'Product',
                sku: 'SKU',
                prices: { price: '1234' },
                images: [],
                is_in_stock: true,
            }],
        },
    ]);

    await assert.rejects(
        new WooCommerceCrawler().crawl('https://shop.example', client),
        /currency_minor_unit must be a safe integer/,
    );
});

test('fails explicitly when a WooCommerce product permalink is missing', async () => {
    const product: Record<string, unknown> = { ...makeWooCommerceProduct(0) };
    delete product.permalink;
    const client = new FakeJsonHttpClient([{ status: 200, body: [product] }]);

    await assert.rejects(
        new WooCommerceCrawler(noWaitThrottle()).crawl('https://shop.example', client),
        /permalink must be a non-empty URL/,
    );
});

test('rejects a WooCommerce product permalink with a non-HTTP scheme', async () => {
    const client = new FakeJsonHttpClient([
        {
            status: 200,
            body: [{ ...makeWooCommerceProduct(0), permalink: 'javascript:example' }],
        },
    ]);

    await assert.rejects(
        new WooCommerceCrawler(noWaitThrottle()).crawl('https://shop.example', client),
        /permalink must use HTTP or HTTPS/,
    );
});
