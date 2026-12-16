import { normalizeBaseUrl } from './utils/EndpointUrl.js';

const DEFAULT_DOMAINS = [
    // 'damro.lk',
    // 'singersl.com',
    'strong.lk',
    // 'singhagiri.lk',
    // 'ugreen.lk',
    // 'mysoftlogic.lk',
    // 'raesl.lk',
    // 'nanotek.lk',
    // 'lifemobile.lk',
    // 'fireworks.lk',
    // 'simplytek.lk',
    // 'agc.lk',
    // 'redlinetech.lk',
    // 'buyabans.com',
    // 'bigdeals.lk',
    // 'daraz.lk',
    // 'pettahkade.lk',
    // 'homelux.lk',
    // 'finez.lk',
    // 'dialcom.lk',
    'geniusmobile.lk',
    // 'celltronics.lk',
    // 'mansafit.com',
    // 'luxuryx.lk',
    // 'xclusive.lk',
    // 'idealz.lk',
    // 'laptop.lk',
    // 'onei.lk',
    // 'abansit.lk',
    // 'mcentre.lk',
    // 'chamacomputers.lk',
    // 'brownsdeals.com',
    // 'techzone.lk',
    // 'buyzone.lk',
    // 'xmobile.lk',
    // 'barclays.lk',
    // 'gamestreet.lk',
    // 'rooter.lk',
    // 'mstore.lk',
    // 'thundermac.com',
    // 'francium.lk',
    // 'futureworld.com.lk',
    // 'digibox.lk',
    // 'omniware.lk',
    // 'mdcomputers.lk',
    // 'pcbuilders.lk',
    // 'sltechie.lk',
    // 'tecroot.lk',
    // 'mskcomputers.lk',
    // 'pcpro.lk',
];

export const DEFAULT_SEED_URLS = DEFAULT_DOMAINS.map((domain) => `https://${domain}`);

export interface CrawlerConfig {
    seedUrls: string[];
    maxConcurrency: number;
    maxRequestsPerCrawl: number;
    navigationTimeoutSecs: number;
    requestHandlerTimeoutSecs: number;
    requestTimeoutMs: number;
    headless: boolean;
    camoufoxInstallDir?: string;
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

function readSeedUrls(env: Readonly<Record<string, string | undefined>>): string[] {
    const raw = env.SEED_URLS;
    if (raw === undefined) {
        return [...DEFAULT_SEED_URLS];
    }

    const entries = raw.split(',').map((entry) => entry.trim()).filter(Boolean);
    if (entries.length === 0) {
        throw new TypeError('SEED_URLS must contain at least one comma-separated store URL');
    }

    return [...new Set(entries.map(normalizeBaseUrl))];
}

export function loadConfig(
    env: Readonly<Record<string, string | undefined>> = process.env,
): CrawlerConfig {
    const seedUrls = readSeedUrls(env);
    const installDir = env.CAMOUFOX_INSTALL_DIR?.trim();

    return {
        seedUrls,
        maxConcurrency: readPositiveInteger(env, 'MAX_CONCURRENCY', 1),
        maxRequestsPerCrawl: readPositiveInteger(env, 'MAX_REQUESTS_PER_CRAWL', seedUrls.length),
        navigationTimeoutSecs: readPositiveInteger(env, 'NAVIGATION_TIMEOUT_S', 30),
        requestHandlerTimeoutSecs: readPositiveInteger(env, 'REQUEST_HANDLER_TIMEOUT_S', 120),
        requestTimeoutMs: readPositiveInteger(env, 'REQUEST_TIMEOUT_MS', 30_000),
        headless: readBoolean(env, 'HEADLESS', true),
        ...(installDir ? { camoufoxInstallDir: installDir } : {}),
    };
}
