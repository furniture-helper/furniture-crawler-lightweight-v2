export interface JsonHttpResponse {
    status: number;
    body: unknown;
}

export interface JsonHttpClient {
    getJson(url: string): Promise<JsonHttpResponse>;
}

export function isSuccessfulStatus(status: number): boolean {
    return status >= 200 && status < 300;
}
