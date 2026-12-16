export class UnsupportedStoreError extends Error {
    constructor(baseUrl: string) {
        super(`No registered crawler supports the store: ${baseUrl}`);
        this.name = 'UnsupportedStoreError';
    }
}
