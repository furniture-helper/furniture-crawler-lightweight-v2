import assert from 'node:assert/strict';
import test from 'node:test';
import { ShopifyCrawler, buildShopifyEndpointUrl } from './ShopifyCrawler.js';
import type { JsonHttpClient, JsonHttpResponse } from '../http/JsonHttpClient.js';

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

test('builds Shopify pagination URLs', () => {
    assert.equal(
        buildShopifyEndpointUrl('https://shop.example/store', 2),
        'https://shop.example/products.json?limit=10&page=2',
    );
});

test('detects a valid empty Shopify product array', async () => {
    const client = new FakeJsonHttpClient([
        { status: 200, body: { products: [] } },
    ]);

    assert.equal(await new ShopifyCrawler().detect('https://shop.example', client), true);
});

test('maps each variant and continues after a full page', async () => {
    const firstPage = Array.from({ length: 10 }, (_, index) => ({
        title: `Product ${index}`,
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
                    variants: [{ sku: 'DESK-1', price: '400.00', available: true }],
                    images: [],
                }],
            },
        },
    ]);

    const products = await new ShopifyCrawler().crawl('https://shop.example', client);

    assert.deepEqual(products, [
        {
            title: 'Product 0',
            sku: 'CHAIR-RED',
            image: 'https://shop.example/chair.jpg',
            price: '125.00',
            available: true,
        },
        {
            title: 'Product 0',
            sku: 'CHAIR-BLUE',
            image: 'https://shop.example/chair.jpg',
            price: '130.00',
            available: false,
        },
        {
            title: 'Desk',
            sku: 'DESK-1',
            image: '',
            price: '400.00',
            available: true,
        },
    ]);
    assert.deepEqual(client.urls, [
        'https://shop.example/products.json?limit=10&page=1',
        'https://shop.example/products.json?limit=10&page=2',
    ]);
});

test('treats a non-success status as unsupported during detection', async () => {
    const client = new FakeJsonHttpClient([{ status: 404, body: null }]);

    assert.equal(await new ShopifyCrawler().detect('https://shop.example', client), false);
});
