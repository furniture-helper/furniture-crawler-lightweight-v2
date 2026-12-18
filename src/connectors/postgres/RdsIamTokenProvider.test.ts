import assert from 'node:assert/strict';
import test from 'node:test';
import { RdsIamTokenProvider } from './RdsIamTokenProvider.js';

const REFRESH_INTERVAL_MS = 10 * 60 * 1000;

function waitForScheduledWork(): Promise<void> {
    return new Promise((resolve) => setImmediate(resolve));
}

test('refreshes the IAM token five minutes before expiry and repeats', async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });

    let tokenCount = 0;
    const provider = new RdsIamTokenProvider(async () => {
        tokenCount += 1;
        return `token-${tokenCount}`;
    });

    assert.equal(await provider.getToken(), 'token-1');
    assert.equal(await provider.getToken(), 'token-1');
    assert.equal(tokenCount, 1);

    t.mock.timers.tick(REFRESH_INTERVAL_MS - 1);
    await waitForScheduledWork();
    assert.equal(tokenCount, 1);

    t.mock.timers.tick(1);
    await waitForScheduledWork();
    assert.equal(tokenCount, 2);
    assert.equal(await provider.getToken(), 'token-2');

    t.mock.timers.tick(REFRESH_INTERVAL_MS);
    await waitForScheduledWork();
    assert.equal(tokenCount, 3);
    assert.equal(await provider.getToken(), 'token-3');
});

test('surfaces refresh errors instead of using a cached IAM token', async (t) => {
    t.mock.timers.enable({ apis: ['Date', 'setTimeout'] });
    t.mock.method(console, 'error', () => undefined);

    let tokenCount = 0;
    let shouldFail = false;
    const refreshError = new Error('AWS credential lookup failed');
    const provider = new RdsIamTokenProvider(async () => {
        tokenCount += 1;
        if (shouldFail) {
            throw refreshError;
        }
        return `token-${tokenCount}`;
    });

    assert.equal(await provider.getToken(), 'token-1');

    shouldFail = true;
    t.mock.timers.tick(REFRESH_INTERVAL_MS);
    await waitForScheduledWork();
    assert.equal(tokenCount, 2);

    await assert.rejects(provider.getToken(), (error: unknown) => error === refreshError);
    assert.equal(tokenCount, 3);
});
