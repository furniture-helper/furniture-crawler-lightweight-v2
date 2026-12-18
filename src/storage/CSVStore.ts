import { appendFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import type { Product } from '../products/Product.js';
import type { Storage } from './Storage.js';

const CSV_COLUMNS: (keyof Product)[] = [
    'productUrl',
    'domain',
    'title',
    'sku',
    'image',
    'price',
    'available',
];
const CSV_HEADER = CSV_COLUMNS.join(',');
const RECORD_SEPARATOR = '\r\n';

function escapeCsvValue(value: string | number | boolean): string {
    const text = String(value);
    if (!/[",\r\n]/.test(text)) {
        return text;
    }
    return `"${text.replace(/"/g, '""')}"`;
}

function serializeProduct(product: Product): string {
    return CSV_COLUMNS
        .map((column) => escapeCsvValue(product[column]))
        .join(',');
}

export class CSVStore implements Storage {
    private writeQueue: Promise<void> = Promise.resolve();
    private initialized = false;
    private crawlLogsInitialized = false;

    constructor(private readonly filePath = resolve('storage', 'products.csv')) {}

    LogCrawl(domain: string, numProducts: number, crawledAt: Date): Promise<void> {
        const logFilePath = resolve(dirname(this.filePath), 'crawl_logs.csv');
        const write = this.writeQueue.then(async () => {
            await mkdir(dirname(logFilePath), { recursive: true });
            const row = [domain, numProducts, crawledAt.toISOString()].map(escapeCsvValue).join(',');

            if (!this.crawlLogsInitialized) {
                await writeFile(logFilePath, `domain,num_products,crawled_at${RECORD_SEPARATOR}${row}${RECORD_SEPARATOR}`, 'utf8');
                this.crawlLogsInitialized = true;
                return;
            }

            await appendFile(logFilePath, `${row}${RECORD_SEPARATOR}`, 'utf8');
        });

        this.writeQueue = write.then(() => undefined, () => undefined);
        return write;
    }

    store(products: Product[]): Promise<void> {
        const write = this.writeQueue.then(async () => {
            await mkdir(dirname(this.filePath), { recursive: true });
            const rows = products.map(serializeProduct);

            if (!this.initialized) {
                const content = [CSV_HEADER, ...rows].join(RECORD_SEPARATOR) + RECORD_SEPARATOR;
                await writeFile(this.filePath, content, 'utf8');
                this.initialized = true;
                return;
            }

            if (rows.length > 0) {
                await appendFile(
                    this.filePath,
                    `${rows.join(RECORD_SEPARATOR)}${RECORD_SEPARATOR}`,
                    'utf8',
                );
            }
        });

        this.writeQueue = write.then(() => undefined, () => undefined);
        return write;
    }
}
