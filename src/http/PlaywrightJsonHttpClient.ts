import type { APIRequestContext, APIResponse } from 'playwright';
import type { JsonHttpClient, JsonHttpResponse } from './JsonHttpClient.js';

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
}

export class PlaywrightJsonHttpClient implements JsonHttpClient {
    constructor(
        private readonly request: APIRequestContext,
        private readonly timeoutMs: number,
    ) {}

    async getJson(url: string): Promise<JsonHttpResponse> {
        let response: APIResponse;
        try {
            response = await this.request.get(url, {
                headers: { Accept: 'application/json' },
                timeout: this.timeoutMs,
            });
        } catch (error) {
            throw new Error(`GET ${url} failed: ${errorMessage(error)}`, { cause: error });
        }

        try {
            const status = response.status();
            if (!response.ok()) {
                return { status, body: null };
            }

            try {
                const body: unknown = await response.json();
                return { status, body };
            } catch (error) {
                throw new Error(`Invalid JSON response from ${url}: ${errorMessage(error)}`, { cause: error });
            }
        } finally {
            await response.dispose();
        }
    }
}
