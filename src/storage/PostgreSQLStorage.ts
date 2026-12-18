import { execute } from '../connectors/postgres/PostgresConnector.js';
import type { Product } from '../products/Product.js';
import type { Storage } from './Storage.js';
import { logger } from '../logging/JsonLogger.js';

const PRODUCT_BATCH_SIZE = 25;
const PRODUCT_PARAMETER_COUNT = 6;
const NUMERIC_PRICE_PATTERN = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

function validateProductPrice(price: string, productUrl: string): string {
    const normalizedPrice = typeof price === 'string' ? price.trim() : '';
    if (!NUMERIC_PRICE_PATTERN.test(normalizedPrice)) {
        throw new TypeError(`Price for product ${productUrl} must be a numeric value`);
    }

    return normalizedPrice;
}

function buildUpsertProductsQuery(products: readonly Product[]): {
    query: string;
    parameters: unknown[];
} {
    const valueRows = products.map((_, index) => {
        const firstParameter = index * PRODUCT_PARAMETER_COUNT + 1;
        const parameter = (offset: number, type: 'text' | 'numeric' | 'boolean' = 'text'): string =>
            `$${firstParameter + offset}::${type}`;

        return `(${parameter(0)}, ${parameter(1)}, ${parameter(2)}, ${parameter(3, 'numeric')}, ${parameter(4)}, ${parameter(5, 'boolean')}, ${index})`;
    });

    return {
        query: `
WITH incoming_products (
    url,
    domain,
    product_title,
    product_price,
    product_image_url,
    in_stock,
    input_order
) AS (
    VALUES
        ${valueRows.join(',\n        ')}
),
latest_products AS (
    SELECT DISTINCT ON (url)
        url,
        domain,
        product_title,
        product_price,
        product_image_url,
        in_stock
    FROM incoming_products
    ORDER BY url, input_order DESC
),
upserted_page AS (
    INSERT INTO public.pages (url, domain, s3_key, is_active, updated_at)
    SELECT url, domain, 'NOT_CRAWLED', TRUE, CURRENT_TIMESTAMP
    FROM latest_products
    ON CONFLICT (url) DO UPDATE
    SET domain = EXCLUDED.domain,
        is_active = TRUE,
        updated_at = CURRENT_TIMESTAMP
    RETURNING url
),
upserted_classification AS (
    INSERT INTO public.page_classifications (url, s3_key, type)
    SELECT url, 'NOT_CRAWLED', 'product'
    FROM upserted_page
    ON CONFLICT (url) DO UPDATE
    SET type = 'product',
        updated_at = CURRENT_TIMESTAMP
    RETURNING url
)
INSERT INTO public.page_inferred_labels (
    url,
    product_title,
    product_price,
    product_image_url,
    in_stock,
    last_inferred_at,
    updated_at
)
SELECT
    upserted_classification.url,
    latest_products.product_title,
    latest_products.product_price,
    latest_products.product_image_url,
    latest_products.in_stock,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM upserted_classification
JOIN latest_products USING (url)
ON CONFLICT (url) DO UPDATE
SET product_title = EXCLUDED.product_title,
    product_price = EXCLUDED.product_price,
    product_image_url = EXCLUDED.product_image_url,
    in_stock = EXCLUDED.in_stock,
    last_inferred_at = CURRENT_TIMESTAMP,
    updated_at = CURRENT_TIMESTAMP
`,
        parameters: products.flatMap((product) => [
            product.productUrl,
            product.domain,
            product.title,
            validateProductPrice(product.price, product.productUrl),
            product.image,
            product.available,
        ]),
    };
}

async function upsertProducts(products: readonly Product[]): Promise<void> {
    const { query, parameters } = buildUpsertProductsQuery(products);
    await execute(query, parameters);
}

export class PostgreSQLStorage implements Storage {
    async logCrawl(domain: string, numProducts: number, crawledAt: Date): Promise<void> {
        await execute(
            `INSERT INTO structured_crawler_logs (domain, num_products, crawled_at)
             VALUES ($1, $2, $3)`,
            [domain, numProducts, crawledAt],
        );
    }

    async store(products: Product[]): Promise<void> {
        const failures: Error[] = [];

        const recordFailure = (product: Product, error: unknown): void => {
            logger.error({
                event: 'Product storage failed',
                productUrl: product.productUrl,
                error: error instanceof Error ? error.message : String(error),
            });
            failures.push(new Error(
                `Unable to store product ${product.productUrl}`,
                { cause: error },
            ));
        };

        const recordSuccess = (product: Product): void => {
            logger.debug({ event: 'Product stored', productUrl: product.productUrl });
        };

        for (let offset = 0; offset < products.length; offset += PRODUCT_BATCH_SIZE) {
            const batch = products.slice(offset, offset + PRODUCT_BATCH_SIZE);

            for (const product of batch) {
                logger.debug({ event: 'Product storage started', productUrl: product.productUrl });
            }

            try {
                await upsertProducts(batch);
                batch.forEach(recordSuccess);
            } catch (batchError) {
                if (batch.length === 1) {
                    for (const product of batch) {
                        recordFailure(product, batchError);
                    }
                    continue;
                }

                for (const product of batch) {
                    try {
                        await upsertProducts([product]);
                        recordSuccess(product);
                    } catch (error) {
                        recordFailure(product, error);
                    }
                }
            }
        }

        if (failures.length > 0) {
            const failureDetails = failures.map(({ message }) => message).join('; ');
            throw new AggregateError(
                failures,
                `Failed to store ${failures.length} of ${products.length} products: ${failureDetails}`,
            );
        }
    }
}
