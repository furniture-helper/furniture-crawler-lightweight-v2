import type { EndpointAdapter } from '../adapters/EndpointAdapter.js';
import { UnsupportedStoreError } from '../errors/UnsupportedStoreError.js';
import type { JsonHttpClient } from '../http/JsonHttpClient.js';

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export class CrawlerRegistry {
    private readonly adapters: readonly EndpointAdapter[];

    constructor(adapters: readonly EndpointAdapter[]) {
        this.adapters = [...adapters];
    }

    async select(baseUrl: string, client: JsonHttpClient): Promise<EndpointAdapter> {
        for (const adapter of this.adapters) {
            let supported: boolean;
            try {
                supported = await adapter.detect(baseUrl, client);
            } catch (error) {
                throw new Error(
                    `${adapter.name} endpoint detection failed for ${baseUrl}: ${errorMessage(error)}`,
                    { cause: error },
                );
            }

            if (supported) {
                return adapter;
            }
        }

        throw new UnsupportedStoreError(baseUrl);
    }
}
