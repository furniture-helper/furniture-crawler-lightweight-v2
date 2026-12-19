import type { Product } from '../products/Product.js';
import type { EndpointAdapter, PageCrawlProgress } from './EndpointAdapter.js';
import { isSuccessfulStatus, type JsonHttpClient } from '../http/JsonHttpClient.js';
import { RequestThrottle } from '../http/RequestThrottle.js';
import { buildEndpointUrl, getStoreDomain } from '../utils/EndpointUrl.js';
import {
    readArrayProperty,
    readBooleanProperty,
    readRecord,
    readStringProperty,
} from '../utils/JsonParsing.js';

export const SHOPIFY_PAGE_SIZE = 100;

export function buildShopifyEndpointUrl(baseUrl: string, page: number): string {
    if (!Number.isSafeInteger(page) || page < 1) {
        throw new RangeError(`Shopify page must be a positive safe integer: ${page}`);
    }
    return buildEndpointUrl(baseUrl, '/products.json', [
        ['limit', String(SHOPIFY_PAGE_SIZE)],
        ['page', String(page)],
    ]);
}

function getShopifyProducts(body: unknown, context: string): unknown[] | undefined {
    if (body === null) {
        return undefined;
    }

    const response = readRecord(body, context);
    const products = response.products;
    if (products === undefined || products === null) {
        return undefined;
    }
    if (!Array.isArray(products)) {
        throw new TypeError(`${context}.products must be an array`);
    }
    return products;
}

function buildShopifyProductUrl(handle: string, baseUrl: string, context: string): string {
    if (handle.trim().length === 0) {
        throw new TypeError(`${context}.handle must be a non-empty string`);
    }
    return new URL(`/products/${encodeURIComponent(handle)}`, baseUrl).toString();
}

function getShopifyProductUrlBase(baseUrl: string, resolvedPageUrl?: string): string {
    const base = new URL(baseUrl);
    if (resolvedPageUrl === undefined) {
        return base.origin;
    }

    const resolvedPage = new URL(resolvedPageUrl);
    const baseHostname = base.hostname.replace(/^www\./i, '');
    const resolvedHostname = resolvedPage.hostname.replace(/^www\./i, '');
    if (baseHostname !== resolvedHostname) {
        return base.origin;
    }

    if (/^www\./i.test(base.hostname) || /^www\./i.test(resolvedPage.hostname)) {
        base.hostname = `www.${baseHostname}`;
    }
    return base.origin;
}

function mapShopifyProducts(
    items: unknown[],
    context: string,
    baseUrl: string,
    domain: string,
): Product[] {
    const products: Product[] = [];
    for (const [productIndex, item] of items.entries()) {
        const productContext = `${context}.products[${productIndex}]`;
        const sourceProduct = readRecord(item, productContext);
        const title = readStringProperty(sourceProduct, 'title', productContext);
        const handle = readStringProperty(sourceProduct, 'handle', productContext);
        const productUrl = buildShopifyProductUrl(handle, baseUrl, productContext);
        const variants = readArrayProperty(sourceProduct, 'variants', productContext);
        const images = readArrayProperty(sourceProduct, 'images', productContext);
        let image = '';
        if (images.length > 0) {
            const firstImage = readRecord(images[0], `${productContext}.images[0]`);
            image = readStringProperty(firstImage, 'src', `${productContext}.images[0]`);
        }

        for (const [variantIndex, itemVariant] of variants.entries()) {
            const variantContext = `${productContext}.variants[${variantIndex}]`;
            const variant = readRecord(itemVariant, variantContext);
            products.push({
                title,
                sku: readStringProperty(variant, 'sku', variantContext),
                image,
                price: readStringProperty(variant, 'price', variantContext),
                available: readBooleanProperty(variant, 'available', variantContext),
                productUrl,
                domain,
            });
        }
    }
    return products;
}

export class ShopifyCrawler implements EndpointAdapter {
    readonly name = 'Shopify';
    constructor(private readonly requestThrottle = new RequestThrottle()) {}

    async detect(baseUrl: string, client: JsonHttpClient): Promise<boolean> {
        const url = buildShopifyEndpointUrl(baseUrl, 1);
        const response = await this.requestThrottle.run(() => client.getJson(url));
        if (!isSuccessfulStatus(response.status)) {
            return false;
        }
        return getShopifyProducts(response.body, `Shopify response from ${url}`) !== undefined;
    }

    async crawl(
        baseUrl: string,
        client: JsonHttpClient,
        onPageProgress?: (progress: PageCrawlProgress) => void,
        resolvedPageUrl?: string,
    ): Promise<Product[]> {
        const products: Product[] = [];
        const domain = getStoreDomain(baseUrl);
        const productUrlBase = getShopifyProductUrlBase(baseUrl, resolvedPageUrl);
        for (let page = 1; ; page += 1) {
            const url = buildShopifyEndpointUrl(baseUrl, page);
            const pageStartedAt = Date.now();
            onPageProgress?.({ status: 'started', page, url });
            const response = await this.requestThrottle.run(() => client.getJson(url));
            if (!isSuccessfulStatus(response.status)) {
                throw new Error(`Shopify endpoint returned HTTP ${response.status}: ${url}`);
            }

            const context = `Shopify response from ${url}`;
            const items = getShopifyProducts(response.body, context);
            if (items === undefined) {
                throw new Error(`${context} does not contain a products array`);
            }
            const productCountBeforePage = products.length;
            products.push(...mapShopifyProducts(items, context, productUrlBase, domain));
            onPageProgress?.({
                status: 'completed',
                page,
                url,
                itemCount: items.length,
                productCount: products.length - productCountBeforePage,
                elapsedMs: Date.now() - pageStartedAt,
            });

            if (items.length < SHOPIFY_PAGE_SIZE) {
                return products;
            }
        }
    }
}
