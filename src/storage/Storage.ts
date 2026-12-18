import type { Product } from '../products/Product.js';

export interface Storage {
    store(products: Product[]): Promise<void>;
    LogCrawl(domain: string, numProducts: number, crawledAt: Date): Promise<void>;
}
