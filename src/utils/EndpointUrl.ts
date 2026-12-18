export function normalizeBaseUrl(baseUrl: string): string {
    let url: URL;
    try {
        url = new URL(baseUrl);
    } catch (error) {
        throw new TypeError(`Invalid absolute store URL: ${baseUrl}`, { cause: error });
    }

    if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.hostname.length === 0) {
        throw new TypeError(`Store URL must use HTTP or HTTPS and include a hostname: ${baseUrl}`);
    }
    if (url.search.length > 0 || url.hash.length > 0) {
        throw new TypeError(`Store URL must not include a query string or fragment: ${baseUrl}`);
    }

    return url.origin;
}

export function getStoreDomain(baseUrl: string): string {
    return new URL(normalizeBaseUrl(baseUrl)).hostname.replace(/^www\./i, '');
}

export function buildEndpointUrl(
    baseUrl: string,
    endpointPath: string,
    parameters: ReadonlyArray<readonly [string, string]>,
): string {
    const url = new URL(normalizeBaseUrl(baseUrl));
    url.pathname = endpointPath;
    for (const [name, value] of parameters) {
        url.searchParams.set(name, value);
    }
    return url.toString();
}
