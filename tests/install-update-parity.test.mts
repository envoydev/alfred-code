// An update from an older release equals a fresh install of this tree (plugin route). `/alfred-code:update` is
// `update --installed-only` with no --selection; whatever it leaves different from a fresh install of the same picks - a file,
// a settings key, a stamp line - is a leftover the next reader trips on (an empty .claude/settings.json was the first).
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { realLong } from '../scripts/test-paths.mts';
import { readVariables } from '../stack/hooks/layout.mts';
import { present, releaseExport, seedRun, skipWithout, updateInstalled } from '../scripts/seed-sandbox.mts';

const SELECTION = 'agent aspnet-implementer\nrule markdown-docs\n';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]);
const TAGS = ['v3.0.0', 'v3.14.2'];
const SKIPPED_PATH = /(^|\/)(state|statistics)(\/|$)|\.stamp$|\.lock$/;
// Until the update converts an older install's dotenv .variables (the conversion step), an update leaves it as the held file while a fresh install
// writes variables.json: the two files are one entry here, compared by the values the hooks read from either and by how many files stand
// (both present is a difference), and the data root's .gitignore is compared without the re-include of the old name only in a snapshot
// that holds a `.variables` (an unconverted install keeps it).
const VARIABLES_FILES = ['.alfred/.variables', '.alfred/variables.json'];
const VARIABLES_ENTRY = '.alfred/<the variables file>';
const OLD_REINCLUDE = '!/.variables';
const DATA_IGNORE = '.alfred/.gitignore';
const STAMP_FILE = '.claude/alfred-code.stamp';
const STAMP_KEYS_IGNORED = new Set(['source', 'installed', 'installed-ms', 'version', 'initialised', 'commit', 'action']);

// A JSON value with its object keys sorted, so key order never counts.
const sorted = (value: unknown): unknown => (Array.isArray(value) ? value.map(sorted)
    : value && typeof value === 'object' ? Object.fromEntries(Object.keys(value).sort().map((k) => [k, sorted((value as Record<string, unknown>)[k])])) : value);

// Every file under .claude/ and .alfred/ as { relative path -> comparable text }; the sandbox's own paths are named, not compared.
function snapshotOf(repo: string): Map<string, string>
{
    const roots = [repo, realLong(repo), path.dirname(repo), realLong(path.dirname(repo))];
    const neutral = (text: string): string => roots.reduce((out, root) => out.split(root).join('<sandbox>'), text);
    const files = new Map<string, string>();
    const held: string[] = [];
    const walk = (dir: string): void =>
    {
        for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [])
        {
            const at = path.join(dir, entry.name);
            const rel = path.relative(repo, at).split(path.sep).join('/');
            if (SKIPPED_PATH.test(rel)) continue;
            if (entry.isSymbolicLink()) { files.set(rel, `link -> ${neutral(fs.readlinkSync(at))}`); continue; }
            if (entry.isDirectory()) { walk(at); continue; }
            const text = neutral(fs.readFileSync(at, 'utf8'));
            if (VARIABLES_FILES.includes(rel)) { held.push(rel); files.set(`${VARIABLES_ENTRY} (${rel})`, JSON.stringify(sorted(readVariables(at)?.values ?? {}))); }
            else if (rel === DATA_IGNORE) files.set(rel, text);
            else if (rel.endsWith('.json')) { try { files.set(rel, JSON.stringify(sorted(JSON.parse(text)))); continue; } catch { /* compared as text */ } files.set(rel, text); }
            else files.set(rel, text);
        }
    };
    for (const top of ['.claude', '.alfred']) walk(path.join(repo, top));
    return interim(files, held, repo);
}
// The interim normalisation of snapshotOf (Task 14 removes it): the variables files become one entry that carries the count of files that
// stand, and the old re-include leaves the data root's .gitignore only where a `.variables` stands.
function interim(files: Map<string, string>, held: string[], repo: string): Map<string, string>
{
    const entries = VARIABLES_FILES.filter((rel) => held.includes(rel)).map((rel) => files.get(`${VARIABLES_ENTRY} (${rel})`)!);
    for (const rel of VARIABLES_FILES) files.delete(`${VARIABLES_ENTRY} (${rel})`);
    files.set(VARIABLES_ENTRY, JSON.stringify({ files: entries.length, values: entries.map((e) => JSON.parse(e)) }));
    if (files.has(DATA_IGNORE) && held.includes('.alfred/.variables'))
        files.set(DATA_IGNORE, files.get(DATA_IGNORE)!.split(/\r?\n/).filter((line) => line !== OLD_REINCLUDE).join('\n'));
    const stamp = fs.existsSync(path.join(repo, STAMP_FILE)) ? fs.readFileSync(path.join(repo, STAMP_FILE), 'utf8') : '';
    for (const line of stamp.split(/\r?\n/))
    {
        const key = /^([a-z-]+): /.exec(line);
        const name = key?.[1];
        if (name !== undefined && !STAMP_KEYS_IGNORED.has(name)) files.set(`stamp line ${line}`, 'present');
    }
    return files;
}

function differences(fresh: Map<string, string>, updated: Map<string, string>): string[]
{
    const out: string[] = [];
    for (const key of new Set([...fresh.keys(), ...updated.keys()]).values())
    {
        if (fresh.get(key) === updated.get(key)) continue;
        const show = (v: string | undefined): string => (v === undefined ? 'absent' : String(v).slice(0, 160));
        out.push(`${key}: fresh install ${show(fresh.get(key))} | update ${show(updated.get(key))}`);
    }
    return out.sort();
}

let freshInstall: Map<string, string> | null = null;
const fresh = (): Map<string, string> => { freshInstall ||= seedRun(['install'], SELECTION, { plugins: PLUGINS, inspect: snapshotOf }).result; return freshInstall; };

for (const tag of TAGS)
{
    test(`an update from ${tag} leaves what a fresh install of this tree leaves (plugin route)`, skipWithout(tag), () =>
    {
        const old = present(releaseExport(tag), `the ${tag} export`);
        const { result } = seedRun(['install'], SELECTION, { plugins: PLUGINS, source: old, seed: path.join(old, 'scripts', 'install', 'alfred-code.js'),
            inspect: (repo) => { updateInstalled(repo); return snapshotOf(repo); } });
        const found = differences(fresh(), result);
        assert.deepStrictEqual(found, [], `${found.length} differences between an update from ${tag} and a fresh install:\n${found.join('\n')}`);
    });
}

// The interim normalisation must not hide a leftover: both variables files standing, or an old re-include in a snapshot with no `.variables`.
test('the interim compare tells both variables files from one, and keeps an old re-include where no .variables stands', () =>
{
    const base = (names: string[], ignore: string): Map<string, string> =>
    {
        const files = new Map<string, string>([[DATA_IGNORE, ignore]]);
        for (const rel of names) files.set(`${VARIABLES_ENTRY} (${rel})`, '{"A":"1"}');
        return interim(files, names, os.tmpdir());
    };
    const one = base(['.alfred/variables.json'], '/*\n!/variables.json');
    const both = base(['.alfred/variables.json', '.alfred/.variables'], '/*\n!/variables.json');
    assert.strictEqual(differences(one, both).length, 1, 'a second file is a difference');
    assert.strictEqual(differences(one, base(['.alfred/.variables'], '/*\n!/variables.json\n!/.variables')).length, 0, 'an unconverted install may keep its re-include');
    assert.strictEqual(differences(one, base(['.alfred/variables.json'], '/*\n!/variables.json\n!/.variables')).length, 1, 'a re-include of .variables beside only variables.json is a difference');
});
