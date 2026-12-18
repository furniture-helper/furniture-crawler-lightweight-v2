import assert from 'node:assert/strict';
import test from 'node:test';
import { Pool } from 'pg';
import type { Product } from '../products/Product.js';
import { PostgreSQLStorage } from './PostgreSQLStorage.js';

const POSTGRES_ENVIRONMENT_NAMES = [
    'PG_HOST',
    'PG_PORT',
    'PG_DATABASE',
    'PG_SCHEMA',
    'RDS_IAM_USER',
] as const;

type PostgresEnvironmentName = typeof POSTGRES_ENVIRONMENT_NAMES[number];
type PostgresEnvironment = Readonly<Partial<Record<PostgresEnvironmentName, string | undefined>>>;

async function withPostgresEnvironment(
    values: PostgresEnvironment,
    callback: () => Promise<void>,
): Promise<void> {
    const previousValues = new Map(
        POSTGRES_ENVIRONMENT_NAMES.map((name) => [name, process.env[name]]),
    );

    for (const name of POSTGRES_ENVIRONMENT_NAMES) {
        delete process.env[name];
    }

    for (const [name, value] of Object.entries(values)) {
        if (value !== undefined) {
            process.env[name] = value;
        }
    }

    try {
        await callback();
    } finally {
        for (const [name, value] of previousValues) {
            if (value === undefined) {
                delete process.env[name];
            } else {
                process.env[name] = value;
            }
        }
    }
}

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

test('stores every product using a parameterized multi-row upsert for all three tables', async (t) => {
    await withPostgresEnvironment({
        PG_HOST: 'db.example.com',
        PG_PORT: '5432',
        PG_DATABASE: 'products',
        PG_SCHEMA: 'public',
        RDS_IAM_USER: 'crawler',
    }, async () => {
        const calls: Array<{ query: string; parameters: unknown[] }> = [];
        t.mock.method(Pool.prototype, 'query', async (...args: unknown[]): Promise<object> => {
            const [query, parameters] = args;
            if (typeof query !== 'string' || !Array.isArray(parameters)) {
                throw new TypeError('Expected parameterized PostgreSQL query');
            }
            calls.push({ query, parameters });
            return {};
        });

        const products = [
            makeProduct(),
            makeProduct({
                productUrl: 'https://shop.example/products/desk',
                title: 'Oak desk',
                sku: 'DESK-1',
                image: 'https://shop.example/desk.jpg',
                price: '399.99',
                available: false,
            }),
        ];

        await new PostgreSQLStorage().store(products);

        assert.equal(calls.length, 1);
        for (const call of calls) {
            const query = call.query.replace(/\s+/g, ' ').toLowerCase();
            assert.match(query, /with incoming_products \( url, domain, product_title, product_price, product_image_url, in_stock, input_order \) as/);
            assert.match(query, /values \(\$1::text, \$2::text, \$3::text, \$4::numeric, \$5::text, \$6::boolean, 0\), \(\$7::text, \$8::text, \$9::text, \$10::numeric, \$11::text, \$12::boolean, 1\)/);
            assert.match(query, /select distinct on \(url\)/);
            assert.match(query, /insert into public\.pages \(url, domain, s3_key, is_active, updated_at\)/);
            assert.match(query, /select url, domain, 'not_crawled', true, current_timestamp from latest_products/);
            assert.match(query, /on conflict \(url\) do update set domain = excluded\.domain, is_active = true, updated_at = current_timestamp returning url/);
            assert.match(query, /insert into public\.page_classifications \(url, s3_key, type\)/);
            assert.match(query, /select url, 'not_crawled', 'product' from upserted_page/);
            assert.match(query, /on conflict \(url\) do update set type = 'product', updated_at = current_timestamp returning url/);
            assert.match(query, /insert into public\.page_inferred_labels/);
            assert.match(query, /product_title = excluded\.product_title/);
            assert.match(query, /product_price = excluded\.product_price/);
            assert.match(query, /product_image_url = excluded\.product_image_url/);
            assert.match(query, /in_stock = excluded\.in_stock/);
        }
        assert.deepEqual(
            calls.map(({ parameters }) => parameters),
            [products.flatMap((product) => [
                product.productUrl,
                product.domain,
                product.title,
                product.price,
                product.image,
                product.available,
            ])],
        );
    });
});

test('logs a completed crawl with a parameterized insert', async (t) => {
    await withPostgresEnvironment({
        PG_HOST: 'db.example.com',
        PG_PORT: '5432',
        PG_DATABASE: 'products',
        PG_SCHEMA: 'public',
        RDS_IAM_USER: 'crawler',
    }, async () => {
        let capturedQuery = '';
        let capturedParameters: unknown[] = [];
        t.mock.method(Pool.prototype, 'query', async (...args: unknown[]): Promise<object> => {
            const [query, parameters] = args;
            if (typeof query !== 'string' || !Array.isArray(parameters)) {
                throw new TypeError('Expected parameterized PostgreSQL query');
            }
            capturedQuery = query;
            capturedParameters = parameters;
            return {};
        });

        const crawledAt = new Date('2026-12-19T10:00:00.000Z');
        await new PostgreSQLStorage().LogCrawl('shop.example', 12, crawledAt);

        assert.match(capturedQuery, /INSERT INTO structured_crawler_logs \(domain, num_products, crawled_at\)/i);
        assert.match(capturedQuery, /VALUES \(\$1, \$2, \$3\)/i);
        assert.deepEqual(capturedParameters, ['shop.example', 12, crawledAt]);
    });
});

test('stores products in batches of 25', async (t) => {
    await withPostgresEnvironment({
        PG_HOST: 'db.example.com',
        PG_PORT: '5432',
        PG_DATABASE: 'products',
        PG_SCHEMA: 'public',
        RDS_IAM_USER: 'crawler',
    }, async () => {
        const calls: Array<{ query: string; parameters: unknown[] }> = [];
        t.mock.method(Pool.prototype, 'query', async (...args: unknown[]): Promise<object> => {
            const [query, parameters] = args;
            if (typeof query !== 'string' || !Array.isArray(parameters)) {
                throw new TypeError('Expected parameterized PostgreSQL query');
            }
            calls.push({ query, parameters });
            return {};
        });

        const products = Array.from({ length: 51 }, (_, index) => makeProduct({
            productUrl: `https://shop.example/products/${index}`,
            title: `Product ${index}`,
        }));

        await new PostgreSQLStorage().store(products);

        assert.deepEqual(calls.map(({ parameters }) => parameters.length), [150, 150, 6]);
        assert.deepEqual(
            calls.map(({ query }) => (query.match(/\(\$\d+::text/g) ?? []).length),
            [25, 25, 1],
        );
    });
});

test('does not connect for an empty product batch', async () => {
    await new PostgreSQLStorage().store([]);
});

test('rejects non-numeric prices before inserting and continues with valid products', async (t) => {
    await withPostgresEnvironment({
        PG_HOST: 'db.example.com',
        PG_PORT: '5432',
        PG_DATABASE: 'products',
        PG_SCHEMA: 'public',
        RDS_IAM_USER: 'crawler',
    }, async () => {
        const insertedPrices: unknown[] = [];
        t.mock.method(Pool.prototype, 'query', async (...args: unknown[]): Promise<object> => {
            const [, parameters] = args;
            if (!Array.isArray(parameters)) {
                throw new TypeError('Expected product query parameters');
            }
            insertedPrices.push(parameters[3]);
            return {};
        });

        const firstProduct = makeProduct();
        const invalidProduct = makeProduct({
            productUrl: 'https://shop.example/products/bad-price',
            price: '$99.00',
        });
        const lastProduct = makeProduct({
            productUrl: 'https://shop.example/products/table',
            title: 'Oak table',
            price: '249.95',
        });
        const products = [firstProduct, invalidProduct, lastProduct];

        await assert.rejects(
            new PostgreSQLStorage().store(products),
            (error: unknown) => {
                assert.ok(error instanceof AggregateError);
                assert.equal(
                    error.message,
                    `Failed to store 1 of 3 products: Unable to store product ${invalidProduct.productUrl}`,
                );
                const [failure] = error.errors;
                assert.ok(failure instanceof Error);
                assert.ok(failure.cause instanceof TypeError);
                assert.match(failure.cause.message, /must be a numeric value/);
                return true;
            },
        );

        assert.deepEqual(insertedPrices, [firstProduct.price, lastProduct.price]);
    });
});

test('continues after product failures and reports all failed URLs', async (t) => {
    await withPostgresEnvironment({
        PG_HOST: 'db.example.com',
        PG_PORT: '5432',
        PG_DATABASE: 'products',
        PG_SCHEMA: 'public',
        RDS_IAM_USER: 'crawler',
    }, async () => {
        const queryError = new Error('database unavailable');
        const failedUrl = 'https://shop.example/products/desk';
        const attemptedUrlBatches: string[][] = [];
        t.mock.method(Pool.prototype, 'query', async (...args: unknown[]): Promise<object> => {
            const [, parameters] = args;
            if (!Array.isArray(parameters)) {
                throw new TypeError('Expected product query parameters');
            }
            const productUrls: string[] = [];
            for (let index = 0; index < parameters.length; index += 6) {
                const url = parameters[index];
                if (typeof url !== 'string') {
                    throw new TypeError('Expected product URL query parameter');
                }
                productUrls.push(url);
            }
            attemptedUrlBatches.push(productUrls);
            if (!productUrls.includes(failedUrl)) {
                return {};
            }
            throw queryError;
        });

        const products = [
            makeProduct(),
            makeProduct({ productUrl: failedUrl, title: 'Oak desk', sku: 'DESK-1' }),
            makeProduct({
                productUrl: 'https://shop.example/products/table',
                title: 'Oak table',
                sku: 'TABLE-1',
            }),
        ];

        await assert.rejects(
            new PostgreSQLStorage().store(products),
            (error: unknown) => {
                assert.ok(error instanceof AggregateError);
                assert.equal(
                    error.message,
                    `Failed to store 1 of 3 products: Unable to store product ${failedUrl}`,
                );
                assert.equal(error.errors.length, 1);
                const [failure] = error.errors;
                assert.ok(failure instanceof Error);
                assert.equal(failure.message, `Unable to store product ${failedUrl}`);
                assert.equal(failure.cause, queryError);
                return true;
            },
        );
        assert.deepEqual(attemptedUrlBatches, [
            products.map(({ productUrl }) => productUrl),
            ...products.map(({ productUrl }) => [productUrl]),
        ]);
    });
});
