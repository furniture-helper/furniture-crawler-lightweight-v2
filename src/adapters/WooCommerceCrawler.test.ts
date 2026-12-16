import assert from 'node:assert/strict';
import test from 'node:test';
import {
    WooCommerceCrawler,
    buildWooCommerceEndpointUrl,
    formatWooCommercePrice,
} from './WooCommerceCrawler.js';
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

function makeWooCommerceProduct(index: number) {
    return {
        name: `Product ${index}`,
        sku: `SKU-${index}`,
        prices: { price: '1234', currency_minor_unit: 2 },
        images: index === 0 ? [{ src: 'https://shop.example/product.jpg' }] : [],
        is_in_stock: index % 2 === 0,
    };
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

    const products = await new WooCommerceCrawler().crawl('https://shop.example', client);

    assert.equal(products.length, 101);
    assert.deepEqual(products[0], {
        title: 'Product 0',
        sku: 'SKU-0',
        image: 'https://shop.example/product.jpg',
        price: '12.34',
        available: true,
    });
    assert.deepEqual(client.urls, [
        'https://shop.example/wp-json/wc/store/v1/products?per_page=100&page=1',
        'https://shop.example/wp-json/wc/store/v1/products?per_page=100&page=2',
    ]);
});

test('detects a valid empty WooCommerce product array', async () => {
    const client = new FakeJsonHttpClient([{ status: 200, body: [] }]);

    assert.equal(await new WooCommerceCrawler().detect('https://shop.example', client), true);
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
