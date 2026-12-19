import type { Product } from '../products/Product.js';
import type { JsonHttpClient } from '../http/JsonHttpClient.js';

export type PageCrawlProgress =
    | { status: 'started'; page: number; url: string }
    | {
        status: 'completed';
        page: number;
        url: string;
        itemCount: number;
        productCount: number;
        elapsedMs: number;
    };

export interface EndpointAdapter {
    readonly name: string;
    detect(baseUrl: string, client: JsonHttpClient): Promise<boolean>;
    crawl(
        baseUrl: string,
        client: JsonHttpClient,
        onPageProgress?: (progress: PageCrawlProgress) => void,
        resolvedPageUrl?: string,
    ): Promise<Product[]>;
}
