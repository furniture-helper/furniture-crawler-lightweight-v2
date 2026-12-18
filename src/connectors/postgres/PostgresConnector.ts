import { Signer } from '@aws-sdk/rds-signer';
import { Pool } from 'pg';
import type { QueryResultRow } from 'pg';
import { logger } from '../../logging/JsonLogger.js';
import { RdsIamTokenProvider } from './RdsIamTokenProvider.js';

type Environment = Readonly<Record<string, string | undefined>>;

interface PostgresConfig {
    host: string;
    port: number;
    database: string;
    schema: string;
    iamUser: string;
}

function readRequiredVariable(env: Environment, name: string): string {
    const value = env[name]?.trim();
    if (!value) {
        throw new TypeError(`${name} must be set to a non-empty value`);
    }

    return value;
}

function readPostgresConfig(env: Environment): PostgresConfig {
    const host = readRequiredVariable(env, 'PG_HOST');
    const rawPort = readRequiredVariable(env, 'PG_PORT');
    if (!/^\d+$/.test(rawPort)) {
        throw new TypeError('PG_PORT must be a positive integer');
    }

    const port = Number(rawPort);
    if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
        throw new RangeError('PG_PORT must be between 1 and 65535');
    }

    return {
        host,
        port,
        database: readRequiredVariable(env, 'PG_DATABASE'),
        schema: readRequiredVariable(env, 'PG_SCHEMA'),
        iamUser: readRequiredVariable(env, 'RDS_IAM_USER'),
    };
}

let pool: Pool | undefined;

function getPool(): Pool {
    if (pool) {
        return pool;
    }

    const config = readPostgresConfig(process.env);
    const signer = new Signer({
        hostname: config.host,
        port: config.port,
        username: config.iamUser,
    });
    const iamTokenProvider = new RdsIamTokenProvider(() => signer.getAuthToken());
    const newPool = new Pool({
        host: config.host,
        port: config.port,
        database: config.database,
        user: config.iamUser,
        password: () => iamTokenProvider.getToken(),
        ssl: { rejectUnauthorized: false },
        allowExitOnIdle: true,
        onConnect: async (client) => {
            await client.query(
                "SELECT set_config('search_path', quote_ident($1), false)",
                [config.schema],
            );
        },
    });

    newPool.on('error', (error) => {
        logger.error({
            event: 'PostgreSQL pool idle client error',
            error: error.message,
        });
    });

    pool = newPool;
    return newPool;
}

export async function execute(query: string, params?: unknown[]): Promise<void> {
    await getPool().query(query, params);
}

export async function query<T extends QueryResultRow = QueryResultRow>(
    statement: string,
    params?: unknown[],
): Promise<T[]> {
    const result = await getPool().query<T>(statement, params);
    return result.rows;
}
