import assert from 'node:assert/strict';
import test from 'node:test';
import { Pool } from 'pg';
import { execute, query as queryRows } from './PostgresConnector.js';

const POSTGRES_ENVIRONMENT_NAMES = [
    'PG_HOST',
    'PG_PORT',
    'PG_DATABASE',
    'PG_SCHEMA',
    'RDS_IAM_USER',
] as const;

type PostgresEnvironmentName = typeof POSTGRES_ENVIRONMENT_NAMES[number];
type PostgresEnvironment = Readonly<Partial<Record<PostgresEnvironmentName, string | undefined>>>;

async function withPostgresEnvironment(
    values: PostgresEnvironment,
    callback: () => Promise<void>,
): Promise<void> {
    const previousValues = new Map(
        POSTGRES_ENVIRONMENT_NAMES.map((name) => [name, process.env[name]]),
    );

    for (const name of POSTGRES_ENVIRONMENT_NAMES) {
        delete process.env[name];
    }

    for (const [name, value] of Object.entries(values)) {
        if (value !== undefined) {
            process.env[name] = value;
        }
    }

    try {
        await callback();
    } finally {
        for (const [name, value] of previousValues) {
            if (value === undefined) {
                delete process.env[name];
            } else {
                process.env[name] = value;
            }
        }
    }
}

test('requires PostgreSQL environment variables and validates the port', async () => {
    await withPostgresEnvironment({}, async () => {
        await assert.rejects(
            execute('INSERT INTO products (sku) VALUES ($1)', ['CHAIR-1']),
            /PG_HOST must be set/,
        );

        process.env.PG_HOST = 'db.example.com';
        process.env.PG_PORT = '0';
        process.env.PG_DATABASE = 'products';
        process.env.PG_SCHEMA = 'public';
        process.env.RDS_IAM_USER = 'crawler';

        await assert.rejects(
            execute('INSERT INTO products (sku) VALUES ($1)', ['CHAIR-1']),
            /PG_PORT must be between 1 and 65535/,
        );
    });
});

test('executes parameterized SQL, returns void, and propagates query errors', async (t) => {
    await withPostgresEnvironment({
        PG_HOST: 'db.example.com',
        PG_PORT: '5432',
        PG_DATABASE: 'products',
        PG_SCHEMA: 'store data',
        RDS_IAM_USER: 'crawler',
    }, async () => {
        const calls: unknown[][] = [];
        let queryError: Error | undefined;

        t.mock.method(Pool.prototype, 'query', async (...args: unknown[]): Promise<object> => {
            calls.push(args);
            if (queryError) {
                throw queryError;
            }
            return { rows: [{ domain: 'shop.example' }] };
        });

        const query = 'INSERT INTO products (sku, title) VALUES ($1, $2)';
        const params = ['CHAIR-1', 'Oak chair'];
        const result = await execute(query, params);

        assert.equal(result, undefined);
        assert.deepEqual(calls, [[query, params]]);

        const rows = await queryRows<{ domain: string }>('SELECT DISTINCT(domain) FROM pages');
        assert.deepEqual(rows, [{ domain: 'shop.example' }]);
        assert.deepEqual(calls[1], ['SELECT DISTINCT(domain) FROM pages', undefined]);

        queryError = new Error('database unavailable');
        await assert.rejects(
            execute(query, params),
            (error: unknown) => error === queryError,
        );
    });
});
