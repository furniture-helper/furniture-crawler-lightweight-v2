import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CSVStore } from './CSVStore.js';
import type { Product } from '../products/Product.js';

function makeProduct(overrides: Partial<Product> = {}): Product {
    return {
        productUrl: 'https://shop.example/products/chair',
        domain: 'shop.example',
        title: 'Oak chair',
        sku: 'CHAIR-1',
        image: 'https://shop.example/chair.jpg',
        price: '125.00',
        available: true,
        ...overrides,
    };
}

test('writes escaped product fields and creates the output directory', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'csv-store-'));
    const filePath = join(directory, 'nested', 'products.csv');

    try {
        const store = new CSVStore(filePath);
        await store.store([
            makeProduct({
                title: 'Oak, "Lounge"\r\nchair',
                sku: 'CHAIR-1',
                available: false,
            }),
        ]);

        assert.equal(
            await readFile(filePath, 'utf8'),
            'productUrl,domain,title,sku,image,price,available\r\n'
                + 'https://shop.example/products/chair,shop.example,"Oak, ""Lounge""\r\nchair",'
                + 'CHAIR-1,https://shop.example/chair.jpg,125.00,false\r\n',
        );
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('replaces existing output once and appends concurrent product batches in order', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'csv-store-'));
    const filePath = join(directory, 'products.csv');

    try {
        await writeFile(filePath, 'stale data\r\n', 'utf8');
        const store = new CSVStore(filePath);
        const firstProduct = makeProduct();
        const secondProduct = makeProduct({
            productUrl: 'https://shop.example/product/desk',
            title: 'Desk',
            sku: 'DESK-1',
        });

        await Promise.all([
            store.store([]),
            store.store([firstProduct]),
            store.store([secondProduct]),
        ]);

        const contents = await readFile(filePath, 'utf8');
        assert.equal(
            contents,
            'productUrl,domain,title,sku,image,price,available\r\n'
                + 'https://shop.example/products/chair,shop.example,Oak chair,CHAIR-1,'
                + 'https://shop.example/chair.jpg,125.00,true\r\n'
                + 'https://shop.example/product/desk,shop.example,Desk,DESK-1,'
                + 'https://shop.example/chair.jpg,125.00,true\r\n',
        );
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('writes crawl records to crawl_logs.csv and replaces stale output on first log', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'csv-store-'));
    const filePath = join(directory, 'products.csv');
    const logFilePath = join(directory, 'crawl_logs.csv');
    const firstCrawledAt = new Date('2026-12-19T10:00:00.000Z');
    const secondCrawledAt = new Date('2026-12-19T10:05:00.000Z');

    try {
        await writeFile(logFilePath, 'stale data\r\n', 'utf8');
        const store = new CSVStore(filePath);
        await Promise.all([
            store.logCrawl('shop.example', 12, firstCrawledAt),
            store.logCrawl('second.example', 0, secondCrawledAt),
        ]);

        assert.equal(
            await readFile(logFilePath, 'utf8'),
            'domain,num_products,crawled_at\r\n'
                + 'shop.example,12,2026-12-19T10:00:00.000Z\r\n'
                + 'second.example,0,2026-12-19T10:05:00.000Z\r\n',
        );
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});
