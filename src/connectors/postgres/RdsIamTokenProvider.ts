import { logger } from '../../logging/JsonLogger.js';

const IAM_TOKEN_VALIDITY_MS = 15 * 60 * 1000;
const TOKEN_REFRESH_LEAD_MS = 5 * 60 * 1000;
const TOKEN_REFRESH_RETRY_MS = 60 * 1000;

type TokenFactory = () => Promise<string>;

interface CachedToken {
    value: string;
    expiresAt: number;
}

export class RdsIamTokenProvider {
    private token: CachedToken | undefined;
    private refreshPromise: Promise<string> | undefined;
    private refreshTimer: ReturnType<typeof setTimeout> | undefined;
    private refreshFailed = false;

    constructor(private readonly createToken: TokenFactory) {}

    getToken(): Promise<string> {
        if (this.token && Date.now() < this.token.expiresAt && !this.refreshFailed) {
            return Promise.resolve(this.token.value);
        }

        return this.refresh();
    }

    private refresh(): Promise<string> {
        if (this.refreshPromise) {
            return this.refreshPromise;
        }

        const requestedAt = Date.now();
        const refreshPromise = Promise.resolve()
            .then(() => this.createToken())
            .then((value) => {
                if (typeof value !== 'string' || value.length === 0) {
                    throw new TypeError('RDS IAM signer returned an empty token');
                }

                const expiresAt = requestedAt + IAM_TOKEN_VALIDITY_MS;
                this.token = { value, expiresAt };
                this.refreshFailed = false;
                this.scheduleRefresh(expiresAt - Date.now() - TOKEN_REFRESH_LEAD_MS);
                return value;
            })
            .catch((error: unknown) => {
                this.refreshFailed = true;
                throw error;
            });

        this.refreshPromise = refreshPromise;
        const clearRefreshPromise = (): void => {
            if (this.refreshPromise === refreshPromise) {
                this.refreshPromise = undefined;
            }
        };
        void refreshPromise.then(clearRefreshPromise, clearRefreshPromise);

        return refreshPromise;
    }

    private scheduleRefresh(delayMs: number): void {
        this.clearRefreshTimer();
        this.refreshTimer = setTimeout(() => {
            this.refreshTimer = undefined;
            void this.refresh().catch((error: unknown) => {
                logger.error({
                    event: 'RDS IAM token refresh failed; retrying',
                    error: error instanceof Error ? error.message : String(error),
                });
                this.scheduleRefresh(TOKEN_REFRESH_RETRY_MS);
            });
        }, Math.max(0, delayMs));
        this.refreshTimer.unref();
    }

    private clearRefreshTimer(): void {
        if (this.refreshTimer !== undefined) {
            clearTimeout(this.refreshTimer);
            this.refreshTimer = undefined;
        }
    }
}
