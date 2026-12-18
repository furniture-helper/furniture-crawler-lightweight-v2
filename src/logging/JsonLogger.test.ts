import assert from 'node:assert/strict';
import test from 'node:test';
import { JsonLogger, logger } from './JsonLogger.js';

test('returns one process-wide logger instance', () => {
    assert.equal(JsonLogger.getInstance(), JsonLogger.getInstance());
    assert.equal(logger, JsonLogger.getInstance());
});

test('writes JSON entries containing the level, timestamp, and record', (t) => {
    let output = '';
    t.mock.method(console, 'log', (message?: unknown) => {
        output = String(message);
    });

    const record = { event: 'crawl completed', productCount: 3, details: { store: 'shop.example' } };
    logger.info(record);

    const entry = JSON.parse(output) as {
        level: string;
        timestamp: string;
        record: typeof record;
    };
    assert.equal(entry.level, 'info');
    assert.match(entry.timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.deepEqual(entry.record, record);
});
