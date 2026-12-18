import type { Product } from '../products/Product.js';
import type { EndpointAdapter, PageCrawlProgress } from './EndpointAdapter.js';
import { isSuccessfulStatus, type JsonHttpClient } from '../http/JsonHttpClient.js';
import { RequestThrottle } from '../http/RequestThrottle.js';
import { buildEndpointUrl, getStoreDomain } from '../utils/EndpointUrl.js';
import {
    readArrayProperty,
    readBooleanProperty,
    readIntegerProperty,
    readRecord,
    readStringProperty,
} from '../utils/JsonParsing.js';

export const WOOCOMMERCE_PAGE_SIZE = 100;

export function buildWooCommerceEndpointUrl(baseUrl: string, page: number): string {
    if (!Number.isSafeInteger(page) || page < 1) {
        throw new RangeError(`WooCommerce page must be a positive safe integer: ${page}`);
    }
    return buildEndpointUrl(baseUrl, '/wp-json/wc/store/v1/products', [
        ['per_page', String(WOOCOMMERCE_PAGE_SIZE)],
        ['page', String(page)],
    ]);
}

export function formatWooCommercePrice(amount: string, minorUnit: number): string {
    if (!Number.isSafeInteger(minorUnit) || minorUnit < 0) {
        throw new RangeError(`WooCommerce currency minor unit must be a non-negative integer: ${minorUnit}`);
    }
    if (amount.length === 0) {
        return '';
    }

    const sign = amount.startsWith('-') ? '-' : '';
    const digits = sign.length > 0 ? amount.slice(1) : amount;
    if (!/^\d+$/.test(digits)) {
        throw new TypeError(`WooCommerce price must contain only digits and an optional leading minus sign: ${amount}`);
    }
    if (minorUnit === 0) {
        return `${sign}${digits}`;
    }

    const paddedDigits = digits.padStart(minorUnit + 1, '0');
    const decimalPosition = paddedDigits.length - minorUnit;
    return `${sign}${paddedDigits.slice(0, decimalPosition)}.${paddedDigits.slice(decimalPosition)}`;
}

function getWooCommerceProducts(body: unknown, context: string): unknown[] | undefined {
    if (body === null) {
        return undefined;
    }
    if (!Array.isArray(body)) {
        throw new TypeError(`${context} must be a JSON array`);
    }
    return body;
}

function readWooCommerceProductUrl(
    sourceProduct: Record<string, unknown>,
    productContext: string,
): string {
    const permalink = readStringProperty(sourceProduct, 'permalink', productContext);
    if (permalink.trim().length === 0) {
        throw new TypeError(`${productContext}.permalink must be a non-empty URL`);
    }

    let url: URL;
    try {
        url = new URL(permalink);
    } catch (error) {
        throw new TypeError(`${productContext}.permalink must be an absolute URL`, { cause: error });
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new TypeError(`${productContext}.permalink must use HTTP or HTTPS`);
    }
    return url.toString();
}

function mapWooCommerceProducts(
    items: unknown[],
    context: string,
    domain: string,
): Product[] {
    return items.map((item, index) => {
        const productContext = `${context}[${index}]`;
        const sourceProduct = readRecord(item, productContext);
        const prices = readRecord(sourceProduct.prices, `${productContext}.prices`);
        const amount = readStringProperty(prices, 'price', `${productContext}.prices`);
        const minorUnit = readIntegerProperty(
            prices,
            'currency_minor_unit',
            `${productContext}.prices`,
        );
        const images = readArrayProperty(sourceProduct, 'images', productContext);
        let image = '';
        if (images.length > 0) {
            const firstImage = readRecord(images[0], `${productContext}.images[0]`);
            image = readStringProperty(firstImage, 'src', `${productContext}.images[0]`);
        }

        return {
            title: readStringProperty(sourceProduct, 'name', productContext),
            sku: readStringProperty(sourceProduct, 'sku', productContext),
            image,
            price: formatWooCommercePrice(amount, minorUnit),
            available: readBooleanProperty(sourceProduct, 'is_in_stock', productContext),
            productUrl: readWooCommerceProductUrl(sourceProduct, productContext),
            domain,
        };
    });
}

export class WooCommerceCrawler implements EndpointAdapter {
    readonly name = 'WooCommerce';

    constructor(private readonly requestThrottle = new RequestThrottle()) {}

    async detect(baseUrl: string, client: JsonHttpClient): Promise<boolean> {
        const url = buildWooCommerceEndpointUrl(baseUrl, 1);
        const response = await this.requestThrottle.run(() => client.getJson(url));
        if (!isSuccessfulStatus(response.status)) {
            return false;
        }
        return getWooCommerceProducts(response.body, `WooCommerce response from ${url}`) !== undefined;
    }

    async crawl(
        baseUrl: string,
        client: JsonHttpClient,
        onPageProgress?: (progress: PageCrawlProgress) => void,
    ): Promise<Product[]> {
        const products: Product[] = [];
        const domain = getStoreDomain(baseUrl);
        for (let page = 1; ; page += 1) {
            const url = buildWooCommerceEndpointUrl(baseUrl, page);
            const pageStartedAt = Date.now();
            onPageProgress?.({ status: 'started', page, url });
            const response = await this.requestThrottle.run(() => client.getJson(url));
            if (!isSuccessfulStatus(response.status)) {
                throw new Error(`WooCommerce endpoint returned HTTP ${response.status}: ${url}`);
            }

            const context = `WooCommerce response from ${url}`;
            const items = getWooCommerceProducts(response.body, context);
            if (items === undefined) {
                throw new Error(`${context} does not contain a products array`);
            }
            const productCountBeforePage = products.length;
            products.push(...mapWooCommerceProducts(items, context, domain));
            onPageProgress?.({
                status: 'completed',
                page,
                url,
                itemCount: items.length,
                productCount: products.length - productCountBeforePage,
                elapsedMs: Date.now() - pageStartedAt,
            });

            if (items.length < WOOCOMMERCE_PAGE_SIZE) {
                return products;
            }
        }
    }
}
