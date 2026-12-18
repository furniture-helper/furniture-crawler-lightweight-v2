import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { FileDomainSource } from './DomainSource.js';

test('reads non-empty domains from a file and ignores blank/comment lines', async () => {
    const directory = await mkdtemp(join(tmpdir(), 'domain-source-'));
    const filePath = join(directory, 'domains.txt');
    try {
        await writeFile(filePath, '# comment\r\nshop.example\r\n\r\nsecond.example  \r\n', 'utf8');
        const source = new FileDomainSource(filePath);

        assert.deepEqual(await source.getDomains(), ['shop.example', 'second.example']);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('reports a useful error when the domain file cannot be read', async () => {
    const source = new FileDomainSource(join(tmpdir(), 'missing-domain-list.txt'));
    await assert.rejects(source.getDomains(), /Unable to read domains file/);
});
