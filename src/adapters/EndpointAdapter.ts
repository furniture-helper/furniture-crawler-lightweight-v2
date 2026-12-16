import type { Product } from '../products/Product.js';
import type { JsonHttpClient } from '../http/JsonHttpClient.js';

export interface EndpointAdapter {
    readonly name: string;
    detect(baseUrl: string, client: JsonHttpClient): Promise<boolean>;
    crawl(baseUrl: string, client: JsonHttpClient): Promise<Product[]>;
}
