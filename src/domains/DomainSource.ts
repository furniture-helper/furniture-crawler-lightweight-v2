import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { query } from '../connectors/postgres/PostgresConnector.js';

export interface DomainSource {
    getDomains(): Promise<string[]>;
}

export class FileDomainSource implements DomainSource {
    constructor(private readonly filePath: string) {}

    async getDomains(): Promise<string[]> {
        let contents: string;
        try {
            contents = await readFile(resolve(this.filePath), 'utf8');
        } catch (error) {
            throw new Error(`Unable to read domains file: ${this.filePath}`, { cause: error });
        }

        return contents
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter((line) => line.length > 0 && !line.startsWith('#'));
    }
}

export class PostgresDomainSource implements DomainSource {
    async getDomains(): Promise<string[]> {
        const rows = await query<{ domain: string | null }>(
            'SELECT DISTINCT(domain) FROM pages',
        );
        return rows
            .map(({ domain }) => domain?.trim() ?? '')
            .filter(Boolean);
    }
}

export function createDomainSource(
    source: 'file' | 'postgres',
    filePath: string,
): DomainSource {
    return source === 'file' ? new FileDomainSource(filePath) : new PostgresDomainSource();
}
