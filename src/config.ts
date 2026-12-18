import { normalizeBaseUrl } from './utils/EndpointUrl.js';
import { EventCategory, type EventStreamConfiguration } from './events/EventsManager.js';
import { createDomainSource } from './domains/DomainSource.js';
import {logger} from "./logging/JsonLogger.js";

export interface CrawlerConfig {
    seedUrls: string[];
    maxConcurrency: number;
    maxRequestsPerCrawl: number;
    navigationTimeoutSecs: number;
    requestHandlerTimeoutSecs: number;
    requestTimeoutMs: number;
    headless: boolean;
    camoufoxInstallDir?: string;
    events?: EventStreamConfiguration;
}

function readPositiveInteger(
    env: Readonly<Record<string, string | undefined>>,
    name: string,
    fallback: number,
): number {
    const raw = env[name];
    if (raw === undefined) {
        return fallback;
    }
    if (!/^[1-9]\d*$/.test(raw.trim())) {
        throw new TypeError(`${name} must be a positive integer`);
    }

    const value = Number(raw);
    if (!Number.isSafeInteger(value)) {
        throw new RangeError(`${name} must be a safe integer`);
    }
    return value;
}

function readBoolean(
    env: Readonly<Record<string, string | undefined>>,
    name: string,
    fallback: boolean,
): boolean {
    const raw = env[name];
    if (raw === undefined) {
        return fallback;
    }

    switch (raw.trim().toLowerCase()) {
        case 'true':
        case '1':
        case 'yes':
        case 'on':
            return true;
        case 'false':
        case '0':
        case 'no':
        case 'off':
            return false;
        default:
            throw new TypeError(`${name} must be a boolean (true/false, 1/0, yes/no, or on/off)`);
    }
}

async function readSeedUrls(env: Readonly<Record<string, string | undefined>>): Promise<string[]> {
    const raw = env.SEED_URLS;
    if (raw !== undefined) {
        const entries = raw.split(',').map((entry) => entry.trim()).filter(Boolean);
        if (entries.length === 0) {
            throw new TypeError('SEED_URLS must contain at least one comma-separated store URL');
        }

        return [...new Set(entries.map(normalizeBaseUrl))];
    }

    const rawSource = env.DOMAIN_SOURCE?.trim().toLowerCase() || 'file';
    if (rawSource !== 'file' && rawSource !== 'postgres') {
        throw new TypeError('DOMAIN_SOURCE must be either file or postgres');
    }
    const source = createDomainSource(rawSource, env.DOMAINS_FILE?.trim() || 'domains.txt');
    logger.info({
        event: 'Reading seed URLs from domain source',
        source: rawSource,
    });

    const domains = await source.getDomains();
    logger.info({
        event: 'Read seed URLs from domain source',
        source: rawSource,
        count: domains.length,
        domains: domains,
    })

    const seedUrls = domains.map((domain) => {
        let url: URL;
        try {
            url = new URL(`https://${domain.trim()}`);
        } catch (error) {
            throw new TypeError(`Invalid domain from ${rawSource} source: ${domain}`, { cause: error });
        }
        if (!url.hostname || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
            throw new TypeError(`Invalid domain from ${rawSource} source: ${domain}`);
        }
        return normalizeBaseUrl(url.origin);
    });
    const uniqueSeedUrls = [...new Set(seedUrls)];
    if (uniqueSeedUrls.length === 0) {
        throw new TypeError(`The ${rawSource} domain source returned no domains`);
    }

    return uniqueSeedUrls;
}

function readEventConfiguration(
    env: Readonly<Record<string, string | undefined>>,
): EventStreamConfiguration | undefined {
    const rawBrokers = env.KAFKA_BROKERS?.trim() || env.KAFKA_BROKER?.trim();
    if (!rawBrokers) {
        return undefined;
    }

    const brokers = [...new Set(rawBrokers.split(',').map((broker) => broker.trim()).filter(Boolean))];
    if (brokers.length === 0) {
        throw new TypeError('KAFKA_BROKERS must contain at least one broker');
    }
    const topics = {
        [EventCategory.CRAWL]: env.CRAWLER_EVENTS_TOPIC?.trim(),
        [EventCategory.CLASSIFICATION]: env.CLASSIFICATION_EVENTS_TOPIC?.trim(),
        [EventCategory.EXTRACTION]: env.EXTRACTION_EVENTS_TOPIC?.trim(),
    };
    for (const [category, topic] of Object.entries(topics)) {
        if (!topic) {
            throw new TypeError(`The topic environment variable for ${category} events is required with KAFKA_BROKERS`);
        }
    }

    return {
        brokers,
        topics: topics as Readonly<Record<EventCategory, string>>,
        batchSize: readPositiveInteger(env, 'EVENT_BATCH_SIZE', 100),
        flushIntervalMs: readPositiveInteger(env, 'EVENT_FLUSH_INTERVAL_MS', 1000),
    };
}

export async function loadConfig(
    env: Readonly<Record<string, string | undefined>> = process.env,
): Promise<CrawlerConfig> {
    const seedUrls = await readSeedUrls(env);
    const installDir = env.CAMOUFOX_INSTALL_DIR?.trim();
    const events = readEventConfiguration(env);

    return {
        seedUrls,
        maxConcurrency: readPositiveInteger(env, 'MAX_CONCURRENCY', 1),
        maxRequestsPerCrawl: readPositiveInteger(env, 'MAX_REQUESTS_PER_CRAWL', seedUrls.length),
        navigationTimeoutSecs: readPositiveInteger(env, 'NAVIGATION_TIMEOUT_S', 30),
        requestHandlerTimeoutSecs: readPositiveInteger(env, 'REQUEST_HANDLER_TIMEOUT_S', 600),
        requestTimeoutMs: readPositiveInteger(env, 'REQUEST_TIMEOUT_MS', 60_000),
        headless: readBoolean(env, 'HEADLESS', true),
        ...(installDir ? { camoufoxInstallDir: installDir } : {}),
        ...(events ? { events } : {}),
    };
}
