import assert from 'node:assert/strict';
import test from 'node:test';
import {
    BufferedEventsManager,
    CrawlerEventStatus,
    EventCategory,
    type EventRecord,
} from './EventsManager.js';

class RecordingEventsManager extends BufferedEventsManager {
    readonly batches: EventRecord[][] = [];
    closed = false;

    constructor(batchSize: number, flushIntervalMs = 60_000) {
        super({ batchSize, flushIntervalMs });
    }

    protected async publishBatch(events: readonly EventRecord[]): Promise<void> {
        this.batches.push([...events]);
    }

    protected async closeTransport(): Promise<void> {
        this.closed = true;
    }
}

test('publishes queued events in batches when the configured threshold is reached', async () => {
    const manager = new RecordingEventsManager(2);

    await manager.pushCrawlEvent('https://www.shop.example', 125, CrawlerEventStatus.SUCCESS);
    await manager.pushExtractionEvent('https://www.shop.example/products/chair', 'Chair', 125.5, 'image.jpg', true);

    assert.equal(manager.batches.length, 1);
    assert.deepEqual(manager.batches[0]?.map(({ category }) => category), [
        EventCategory.CRAWL,
        EventCategory.EXTRACTION,
    ]);
    assert.deepEqual(manager.batches[0]?.[0]?.event, {
        url: 'https://www.shop.example',
        domain: 'shop.example',
        duration: 125,
        status: CrawlerEventStatus.SUCCESS,
        source: 'ecs_crawler',
    });
    assert.equal(manager.batches[0]?.[1]?.event.domain, 'shop.example');

    await manager.close();
    assert.equal(manager.closed, true);
});

test('flushes the remaining events before closing the transport', async () => {
    const manager = new RecordingEventsManager(10);

    await manager.pushCrawlEvent('https://shop.example', 42, CrawlerEventStatus.FAILURE, 'request failed');
    assert.equal(manager.batches.length, 0);

    await manager.close();

    assert.equal(manager.batches.length, 1);
    assert.equal(manager.batches[0]?.[0]?.category, EventCategory.CRAWL);
    assert.deepEqual(manager.batches[0]?.[0]?.event, {
        url: 'https://shop.example',
        domain: 'shop.example',
        duration: 42,
        status: CrawlerEventStatus.FAILURE,
        source: 'ecs_crawler',
        error: 'request failed',
    });
    assert.equal(manager.closed, true);
});

test('rejects non-positive batch sizes and flush intervals', () => {
    assert.throws(() => new RecordingEventsManager(0), /batch size must be a positive safe integer/);
    assert.throws(() => new RecordingEventsManager(1, 0), /flush interval must be a positive safe integer/);
});
