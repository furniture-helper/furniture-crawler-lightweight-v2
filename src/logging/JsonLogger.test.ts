import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import test from 'node:test';
import { JsonLogger, logger } from './JsonLogger.js';

test('returns one process-wide logger instance', () => {
    assert.equal(JsonLogger.getInstance(), JsonLogger.getInstance());
    assert.equal(logger, JsonLogger.getInstance());
});

test('writes JSON entries with log fields at the top level', (t) => {
    const previousLogLevel = process.env.LOG_LEVEL;
    process.env.LOG_LEVEL = 'debug';
    t.after(() => {
        if (previousLogLevel === undefined) {
            delete process.env.LOG_LEVEL;
        } else {
            process.env.LOG_LEVEL = previousLogLevel;
        }
    });

    let output = '';
    t.mock.method(console, 'log', (message?: unknown) => {
        output = String(message);
    });

    const record = { event: 'crawl completed', productCount: 3, details: { store: 'shop.example' } };
    logger.info(record);

    const entry = JSON.parse(output) as {
        level: string;
        timestamp: string;
        event: string;
        productCount: number;
        details: typeof record.details;
    };
    assert.equal(entry.level, 'info');
    assert.match(entry.timestamp, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
    assert.deepEqual(Object.keys(entry).slice(0, 2), ['level', 'timestamp']);
    assert.equal('record' in entry, false);
    assert.equal(entry.event, record.event);
    assert.equal(entry.productCount, record.productCount);
    assert.deepEqual(entry.details, record.details);
});

test('uses LOG_LEVEL to filter messages below the configured severity', () => {
    const output = execFileSync(
        process.execPath,
        [
            '--import',
            'tsx',
            '--input-type=module',
            '-e',
            "import { logger } from './src/logging/JsonLogger.ts'; logger.debug({ event: 'hidden' }); logger.warn({ event: 'visible' });",
        ],
        {
            cwd: process.cwd(),
            encoding: 'utf8',
            env: { ...process.env, LOG_LEVEL: ' WARN ' },
        },
    );

    const entries = output.trim().split(/\r?\n/).map((line) =>
        JSON.parse(line) as { level: string; event: string; timestamp: string },
    );
    assert.equal(entries.length, 1);
    assert.equal(entries[0]?.level, 'warn');
    assert.equal(entries[0]?.event, 'visible');
    assert.match(entries[0]?.timestamp ?? '', /^\d{4}-\d{2}-\d{2}T/);
});
