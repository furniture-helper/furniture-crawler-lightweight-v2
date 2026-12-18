import { getStoreDomain } from '../utils/EndpointUrl.js';
import { logger } from '../logging/JsonLogger.js';

export enum CrawlerEventStatus {
    SUCCESS = 'success',
    FAILURE = 'failure',
}

export interface EventData {
    url: string;
    domain: string;
}

export type CrawlEventData = EventData & {
    duration: number;
    status: CrawlerEventStatus;
    source: string;
    error?: string;
};

export type ClassificationEventData = EventData & {
    classification: string;
    confidence: number;
    source: string;
};

export type ExtractionEventData = EventData & {
    productTitle: string;
    productPrice: number;
    productImageUrl: string;
    inStock: boolean;
    source: string;
};

export enum EventCategory {
    CRAWL = 'crawl',
    CLASSIFICATION = 'classification',
    EXTRACTION = 'extraction',
}

export interface EventMetadata {
    host: string;
    region: string;
}

export interface EventRecord {
    category: EventCategory;
    event: EventData;
    metadata: EventMetadata;
}

export interface EventStreamConfiguration {
    brokers: string[];
    topics: Readonly<Record<EventCategory, string>>;
    batchSize: number;
    flushIntervalMs: number;
}

export interface EventsManager {
    pushCrawlEvent(
        url: string,
        duration: number,
        status: CrawlerEventStatus,
        error?: string,
    ): Promise<void>;
    pushClassificationEvent(url: string, classification: string): Promise<void>;
    pushExtractionEvent(
        url: string,
        productTitle: string,
        productPrice: number,
        productImageUrl: string,
        inStock: boolean,
    ): Promise<void>;
    flush(): Promise<void>;
    close(): Promise<void>;
}

export abstract class BufferedEventsManager implements EventsManager {
    private readonly batchSize: number;
    private readonly flushIntervalMs: number;
    private readonly queue: EventRecord[] = [];
    private readonly activePushes = new Set<Promise<void>>();
    private hostPromise: Promise<string> | undefined;
    private flushTimer: ReturnType<typeof setTimeout> | undefined;
    private flushPromise: Promise<void> | undefined;
    private closePromise: Promise<void> | undefined;
    private closing = false;

    protected constructor(configuration: Pick<EventStreamConfiguration, 'batchSize' | 'flushIntervalMs'>) {
        if (!Number.isSafeInteger(configuration.batchSize) || configuration.batchSize < 1) {
            throw new RangeError('Event batch size must be a positive safe integer');
        }
        if (!Number.isSafeInteger(configuration.flushIntervalMs) || configuration.flushIntervalMs < 1) {
            throw new RangeError('Event flush interval must be a positive safe integer');
        }
        this.batchSize = configuration.batchSize;
        this.flushIntervalMs = configuration.flushIntervalMs;
    }

    protected abstract publishBatch(events: readonly EventRecord[]): Promise<void>;
    protected abstract closeTransport(): Promise<void>;

    public async pushCrawlEvent(
        url: string,
        duration: number,
        status: CrawlerEventStatus,
        error?: string,
    ): Promise<void> {
        const event: CrawlEventData = {
            url,
            domain: getStoreDomain(url),
            duration,
            status,
            source: 'ecs_lightweight_crawler',
            ...(error === undefined ? {} : { error }),
        };
        await this.enqueueEvent(event, EventCategory.CRAWL);
    }

    public async pushClassificationEvent(url: string, classification: string): Promise<void> {
        const event: ClassificationEventData = {
            url,
            domain: getStoreDomain(url),
            classification,
            confidence: 1.0,
            source: 'ecs_lightweight_crawler',
        };
        await this.enqueueEvent(event, EventCategory.CLASSIFICATION);
    }

    public async pushExtractionEvent(
        url: string,
        productTitle: string,
        productPrice: number,
        productImageUrl: string,
        inStock: boolean,
    ): Promise<void> {
        const event: ExtractionEventData = {
            url,
            domain: getStoreDomain(url),
            productTitle,
            productPrice,
            productImageUrl,
            inStock,
            source: 'ecs_lightweight_crawler',
        };
        await this.enqueueEvent(event, EventCategory.EXTRACTION);
    }

    public async flush(): Promise<void> {
        if (this.flushPromise !== undefined) {
            await this.flushPromise;
            if (this.queue.length > 0) {
                await this.flush();
            }
            return;
        }
        if (this.queue.length === 0) {
            return;
        }

        this.clearFlushTimer();
        const flushPromise = (async () => {
            while (this.queue.length > 0) {
                const batch = this.queue.splice(0, this.batchSize);
                try {
                    await this.publishBatch(batch);
                } catch (error) {
                    logger.error({
                        event: 'Failed to publish event batch',
                        error: errorMessage(error),
                        eventCount: batch.length,
                    });
                }
            }
        })();
        this.flushPromise = flushPromise;
        try {
            await flushPromise;
        } finally {
            this.flushPromise = undefined;
            if (this.queue.length > 0) {
                await this.flush();
            }
        }
    }

    public close(): Promise<void> {
        if (this.closePromise !== undefined) {
            return this.closePromise;
        }
        this.closing = true;
        this.clearFlushTimer();
        this.closePromise = (async () => {
            try {
                await Promise.all(this.activePushes);
                await this.flush();
            } catch (error) {
                logger.error({ event: 'Failed to flush crawler events during shutdown', error: errorMessage(error) });
            }
            try {
                await this.closeTransport();
            } catch (error) {
                logger.error({ event: 'Failed to close event transport', error: errorMessage(error) });
            }
        })();
        return this.closePromise;
    }

    private enqueueEvent(event: EventData, category: EventCategory): Promise<void> {
        if (this.closing) {
            return Promise.resolve();
        }
        const push = this.addEvent(event, category);
        this.activePushes.add(push);
        void push.then(
            () => this.activePushes.delete(push),
            () => this.activePushes.delete(push),
        );
        return push;
    }

    private async addEvent(event: EventData, category: EventCategory): Promise<void> {
        try {
            const metadata: EventMetadata = {
                host: await this.getHost(),
                region: process.env.AWS_REGION || 'unknown',
            };
            this.queue.push({ category, event, metadata });
            if (this.queue.length >= this.batchSize) {
                await this.flush();
            } else {
                this.scheduleFlush();
            }
        } catch (error) {
            logger.error({ event: 'Failed to queue crawler event', error: errorMessage(error) });
        }
    }

    private getHost(): Promise<string> {
        this.hostPromise ??= this.resolveHost();
        return this.hostPromise;
    }

    private async resolveHost(): Promise<string> {
        const runningMode = process.env.RUNNING_MODE;
        if (runningMode === 'ecs') {
            const metadataUri = process.env.ECS_CONTAINER_METADATA_URI_V4;
            if (metadataUri) {
                try {
                    const response = await fetch(`${metadataUri}/task`);
                    if (!response.ok) {
                        throw new Error(`ECS task metadata request failed: ${response.status} ${response.statusText}`);
                    }
                    const data = (await response.json()) as { TaskARN?: string };
                    const taskId = data.TaskARN?.split('/').pop();
                    if (taskId) {
                        return taskId;
                    }
                } catch (error) {
                    logger.warn({ event: 'Unable to resolve ECS task id', error: errorMessage(error) });
                }
            }
        }
        return runningMode || 'unknown';
    }

    private scheduleFlush(): void {
        if (this.flushTimer !== undefined || this.closing) {
            return;
        }
        this.flushTimer = setTimeout(() => {
            this.flushTimer = undefined;
            void this.flush();
        }, this.flushIntervalMs);
        this.flushTimer.unref?.();
    }

    private clearFlushTimer(): void {
        if (this.flushTimer !== undefined) {
            clearTimeout(this.flushTimer);
            this.flushTimer = undefined;
        }
    }
}

function errorMessage(error: unknown): string {
    return error instanceof Error ? error.stack || error.message : String(error);
}
