// tests/glob-runs.test.mts - a run of `**/`, or of stars, in a glob is one. A reader that gives each of them a group of its own
// backtracks through every split of the path: a rule file, a covers line or a list of paths could hold a hook past its timeout.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { globRe as docsGlob } from '../stack/hooks/docs-base.mts';
import { sourcesOf } from '../stack/hooks/guard-config-protection-helpers.mts';
import { globMatch } from '../stack/hooks/guard-data-class-pii.mts';
import { globRe as preferencesGlob } from '../stack/hooks/preferences-session-paths.mts';
import { pathGlob } from '../stack/hooks/rules-session-read.mts';
import { globRe as captureGlob, scopeOf } from '../stack/skills/capture-preferences/scripts/preferences-parse.mts';

type Reader = (glob: string, file: string) => boolean | undefined;
const FOLDERS = `src/${'**/'.repeat(11)}x.ts`;
const STARS = `src/${'**'.repeat(7)}.cs`;
const DEEP = `src/${'a/'.repeat(20)}y.ts`;
const DEEPER = `src/${'a/'.repeat(24)}y.ts`;
const QUICK_MS = 500;
// `spans` is false for a reader whose `**/` asks for one folder at least.
const READERS: Array<{ name: string, match: Reader, spans: boolean }> = [
    { name: 'the docs engine', match: (glob, file) => docsGlob(glob).test(file), spans: false },
    { name: 'preferences-session', match: (glob, file) => preferencesGlob(glob).test(file), spans: false },
    { name: 'rules-session', match: (glob, file) => pathGlob(glob)?.test(file), spans: true },
    { name: 'guard-data-class', match: globMatch, spans: true },
    { name: 'the preferences check', match: (glob, file) => captureGlob(glob).test(file), spans: true },
    { name: 'a Scope line', match: (glob, file) => scopeOf(glob)[0]?.test(file), spans: true },
];

for (const { name, match, spans } of READERS)
{
    test(`${name}: a run of **/ or of stars is judged at once`, () =>
    {
        for (const [glob, file] of [[FOLDERS, DEEP], [STARS, DEEPER]] as const)
        {
            const started = Date.now();
            assert.strictEqual(match(glob, file), false, glob);
            assert.ok(Date.now() - started < QUICK_MS, `${glob}: ${Date.now() - started} ms`);
        }
    });
    test(`${name}: a run matches what one matches`, () =>
    {
        for (const file of ['src/a.ts', 'src/x/a.ts', 'src/x/y/a.ts', 'lib/a.ts', 'src/x/b.ts'])
        {
            assert.strictEqual(match('src/**/**/a.ts', file), match('src/**/a.ts', file), file);
            assert.strictEqual(match('src/**/**', file), match('src/**', file), file);
            assert.strictEqual(match('src/****', file), match('src/**', file), file);
        }
        assert.strictEqual(match('src/**/**/a.ts', 'src/a.ts'), spans);
        assert.strictEqual(match('src/**/**/a.ts', 'src/x/a.ts'), true);
        assert.strictEqual(match('src/*.ts', 'src/x/a.ts'), false, 'one star stays in its folder');
    });
}

test('rules-session: a class no RegExp takes gives null', () => assert.strictEqual(pathGlob('src/[z-a].ts'), null));

test('guard-config-protection: a run of stars in the name of a source is one star', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glob-runs-'));
    try
    {
        const file = path.join(dir, 'a'.repeat(45));
        fs.writeFileSync(file, '');
        const started = Date.now();
        assert.deepStrictEqual(sourcesOf(path.join(dir, `${'*'.repeat(8)}x`), (word) => word ?? null), []);
        assert.ok(Date.now() - started < QUICK_MS, `${Date.now() - started} ms`);
        assert.deepStrictEqual(sourcesOf(path.join(dir, `${'*'.repeat(8)}a`), (word) => word ?? null), [file]);
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
