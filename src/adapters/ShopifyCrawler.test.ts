import assert from 'node:assert/strict';
import test from 'node:test';
import {
    ShopifyCrawler,
    SHOPIFY_PAGE_SIZE,
    buildShopifyEndpointUrl,
} from './ShopifyCrawler.js';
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

function noWaitThrottle(): RequestThrottle {
    return new RequestThrottle(DEFAULT_REQUEST_GAP_MS, async () => {});
}

test('builds Shopify pagination URLs', () => {
    assert.equal(
        buildShopifyEndpointUrl('https://shop.example/store', 2),
        'https://shop.example/products.json?limit=100&page=2',
    );
});

test('detects a valid empty Shopify product array', async () => {
    const client = new FakeJsonHttpClient([
        { status: 200, body: { products: [] } },
    ]);

    assert.equal(await new ShopifyCrawler().detect('https://shop.example', client), true);
});

test('preserves www in Shopify product URLs when either same-store URL uses it', async () => {
    const cases = [
        {
            baseUrl: 'https://shop.example',
            resolvedPageUrl: 'https://www.shop.example/',
            expectedUrl: 'https://www.shop.example/products/chair',
        },
        {
            baseUrl: 'https://www.shop.example',
            resolvedPageUrl: 'https://shop.example/',
            expectedUrl: 'https://www.shop.example/products/chair',
        },
        {
            baseUrl: 'https://shop.example',
            resolvedPageUrl: 'https://shop.example/',
            expectedUrl: 'https://shop.example/products/chair',
        },
        {
            baseUrl: 'https://shop.example',
            resolvedPageUrl: 'https://www.other.example/',
            expectedUrl: 'https://shop.example/products/chair',
        },
    ];

    for (const { baseUrl, resolvedPageUrl, expectedUrl } of cases) {
        const client = new FakeJsonHttpClient([
            {
                status: 200,
                body: {
                    products: [{
                        title: 'Chair',
                        handle: 'chair',
                        variants: [{ sku: 'CHAIR-1', price: '125.00', available: true }],
                        images: [],
                    }],
                },
            },
        ]);

        const products = await new ShopifyCrawler(noWaitThrottle()).crawl(
            baseUrl,
            client,
            undefined,
            resolvedPageUrl,
        );

        assert.equal(products[0]?.productUrl, expectedUrl);
    }
});

test('maps each variant and continues after a full page', async () => {
    const firstPage = Array.from({ length: SHOPIFY_PAGE_SIZE }, (_, index) => ({
        title: `Product ${index}`,
        handle: index === 0 ? 'chair' : `product-${index}`,
        variants: index === 0
            ? [
                { sku: 'CHAIR-RED', price: '125.00', available: true },
                { sku: 'CHAIR-BLUE', price: '130.00', available: false },
            ]
            : [],
        images: index === 0 ? [{ src: 'https://shop.example/chair.jpg' }] : [],
    }));
    const client = new FakeJsonHttpClient([
        { status: 200, body: { products: firstPage } },
        {
            status: 200,
            body: {
                products: [{
                    title: 'Desk',
                    handle: 'desk',
                    variants: [{ sku: 'DESK-1', price: '400.00', available: true }],
                    images: [],
                }],
            },
        },
    ]);
    const pageProgress: PageCrawlProgress[] = [];

    const products = await new ShopifyCrawler(noWaitThrottle()).crawl(
        'https://shop.example',
        client,
        (progress) => pageProgress.push(progress),
    );

    assert.deepEqual(products, [
        {
            title: 'Product 0',
            sku: 'CHAIR-RED',
            image: 'https://shop.example/chair.jpg',
            price: '125.00',
            available: true,
            productUrl: 'https://shop.example/products/chair',
            domain: 'shop.example',
        },
        {
            title: 'Product 0',
            sku: 'CHAIR-BLUE',
            image: 'https://shop.example/chair.jpg',
            price: '130.00',
            available: false,
            productUrl: 'https://shop.example/products/chair',
            domain: 'shop.example',
        },
        {
            title: 'Desk',
            sku: 'DESK-1',
            image: '',
            price: '400.00',
            available: true,
            productUrl: 'https://shop.example/products/desk',
            domain: 'shop.example',
        },
    ]);
    assert.deepEqual(client.urls, [
        'https://shop.example/products.json?limit=100&page=1',
        'https://shop.example/products.json?limit=100&page=2',
    ]);
    assert.deepEqual(
        pageProgress.map(({ status, page, url }) => ({ status, page, url })),
        [
            { status: 'started', page: 1, url: 'https://shop.example/products.json?limit=100&page=1' },
            { status: 'completed', page: 1, url: 'https://shop.example/products.json?limit=100&page=1' },
            { status: 'started', page: 2, url: 'https://shop.example/products.json?limit=100&page=2' },
            { status: 'completed', page: 2, url: 'https://shop.example/products.json?limit=100&page=2' },
        ],
    );
    assert.deepEqual(
        pageProgress
            .filter((progress) => progress.status === 'completed')
            .map(({ itemCount, productCount }) => ({ itemCount, productCount })),
        [
            { itemCount: 100, productCount: 2 },
            { itemCount: 1, productCount: 1 },
        ],
    );
});

test('fails explicitly when a Shopify product handle is missing', async () => {
    const client = new FakeJsonHttpClient([
        {
            status: 200,
            body: {
                products: [{
                    title: 'Chair',
                    variants: [{ sku: 'CHAIR-1', price: '125.00', available: true }],
                    images: [],
                }],
            },
        },
    ]);

    await assert.rejects(
        new ShopifyCrawler(noWaitThrottle()).crawl('https://shop.example', client),
        /handle must be a non-empty string/,
    );
});

test('waits 10 seconds between Shopify JSON requests', async () => {
    let clock = 0;
    const waits: number[] = [];
    const client: JsonHttpClient = {
        async getJson() {
            clock += 1;
            return { status: 200, body: { products: [] } };
        },
    };
    const crawler = new ShopifyCrawler(new RequestThrottle(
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

test('treats a non-success status as unsupported during detection', async () => {
    const client = new FakeJsonHttpClient([{ status: 404, body: null }]);

    assert.equal(await new ShopifyCrawler().detect('https://shop.example', client), false);
});
