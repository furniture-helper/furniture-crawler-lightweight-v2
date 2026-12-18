export const DEFAULT_REQUEST_GAP_MS = 2_000;

type Sleep = (milliseconds: number) => Promise<void>;

function sleep(milliseconds: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export class RequestThrottle {
    private requestQueue: Promise<void> = Promise.resolve();
    private lastRequestCompletedAt: number | undefined;

    constructor(
        private readonly minimumGapMs: number = DEFAULT_REQUEST_GAP_MS,
        private readonly wait: Sleep = sleep,
        private readonly now: () => number = Date.now,
    ) {
        if (!Number.isSafeInteger(minimumGapMs) || minimumGapMs < 0) {
            throw new RangeError(`Request gap must be a non-negative safe integer: ${minimumGapMs}`);
        }
    }

    async run<T>(request: () => Promise<T>): Promise<T> {
        const previousRequest = this.requestQueue;
        let releaseRequest: () => void = () => {};
        this.requestQueue = new Promise<void>((resolve) => {
            releaseRequest = resolve;
        });

        await previousRequest;
        try {
            if (this.lastRequestCompletedAt !== undefined) {
                const elapsedMs = this.now() - this.lastRequestCompletedAt;
                const bufferRemainingMs = this.minimumGapMs - elapsedMs;
                if (bufferRemainingMs > 0) {
                    await this.wait(bufferRemainingMs);
                }
            }

            try {
                return await request();
            } finally {
                this.lastRequestCompletedAt = this.now();
            }
        } finally {
            releaseRequest();
        }
    }
}
