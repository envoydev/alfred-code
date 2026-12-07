#!/usr/bin/env node
// Writes meta/skill-headings.json: per skill the stack ships, a hash of every SKILL.md heading (frontmatter `name` +
// `description`) it has shipped under that folder name - every state of `stack/skills/<name>/SKILL.md` and the older
// top-level `skills/<name>/SKILL.md` in git history, plus the working tree's. The installer's M3 test reads it to know
// an older stack copy from a project's own skill (scripts/install/skill-headings.mts). Only names the stack ships now: a
// renamed or retired name's copy is the rename and prune paths' (the manifest's `renamed` / `retired` rows), and its
// old name stays out of shipped text. Append-only within a name: a hash already in the file stays, so a shallow clone
// never drops history it cannot see.
//
//   node scripts/skill-headings.mts [--root <repo>]      (npm run skill-headings)
import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import * as rt from './install/runtime.mts';   // every external command through the one Windows-safe spawn (M6)
import { FILE, headingOf, headingHash } from './install/skill-headings.mts';

const SKILL_PATH = /^(?:stack\/)?skills\/([^/]+)\/SKILL\.md$/;
const ZERO = /^0+$/;

function collect(root: string): Map<string, Set<string>>
{
    const out = new Map<string, Set<string>>();
    const add = (name: string, text: string): void =>
    {
        const heading = headingOf(text);
        if (!heading) return;
        let hashes = out.get(name);
        if (!hashes) { hashes = new Set(); out.set(name, hashes); }
        hashes.add(headingHash(heading));
    };
    // Every blob either side of each change to a SKILL.md, keyed by its folder name.
    const blobs = new Map<string, string>();
    let raw = '';
    try
    {
        raw = rt.execCommand('git', ['-C', root, 'log', '--all', '--format=', '--raw', '--no-abbrev', '--no-renames', '--', 'stack/skills/*/SKILL.md', 'skills/*/SKILL.md'],
            { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] });
    }
    catch { raw = ''; }   // not a git checkout: the working tree's headings alone
    for (const line of raw.split('\n'))
    {
        const m = /^:\d+ \d+ ([0-9a-f]+) ([0-9a-f]+) [A-Z]\d*\t(.+)$/.exec(line);
        const [, before, after, changed] = m ?? [];
        const p = changed === undefined ? null : SKILL_PATH.exec(changed);
        const name = p?.[1];
        if (before === undefined || after === undefined || name === undefined) continue;
        for (const blob of [before, after]) if (!ZERO.test(blob)) blobs.set(blob, name);
    }
    if (blobs.size)
    {
        // One cat-file process for every blob: `<sha> blob <size>\n<content>\n` per entry.
        const ids = [...blobs.keys()];
        const out = rt.execCommand('git', ['-C', root, 'cat-file', '--batch'], { input: ids.join('\n') + '\n', maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe'] });
        const buf = Buffer.isBuffer(out) ? out : Buffer.from(out);
        let at = 0;
        for (const [, name] of blobs)
        {
            const nl = buf.indexOf(0x0a, at);
            const head = buf.subarray(at, nl).toString('utf8').split(' ');
            const size = Number(head[2]);
            if (head[1] !== 'blob' || !Number.isFinite(size)) { at = nl + 1; continue; }
            add(name, buf.subarray(nl + 1, nl + 1 + size).toString('utf8'));
            at = nl + 1 + size + 1;
        }
    }
    const dir = path.join(root, 'stack', 'skills');
    const shipped = new Set<string>();
    for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    {
        const file = path.join(dir, name, 'SKILL.md');
        if (fs.existsSync(file)) { shipped.add(name); add(name, fs.readFileSync(file, 'utf8')); }
    }
    for (const name of [...out.keys()]) if (!shipped.has(name)) out.delete(name);
    return out;
}

/**
 * The hashes the file already holds, per skill name.
 * @returns No entry where the file is absent or holds no `skills`.
 * @throws Error where the file is not JSON, or its `skills` is not an object of hash lists: rewritten from history
 * alone it would drop what a shallow clone cannot see.
 */
function readPrior(file: string): [string, string[]][]
{
    if (!fs.existsSync(file)) return [];
    const text = fs.readFileSync(file, 'utf8');
    let data: unknown;
    try { data = JSON.parse(text); }
    catch (err) { throw new Error(`${FILE} is not valid JSON - fix or delete it, then run again`, { cause: err }); }
    const skills = typeof data === 'object' && data !== null && 'skills' in data ? data.skills : undefined;
    if (skills === undefined || skills === null) return [];
    if (typeof skills !== 'object' || Array.isArray(skills)) throw new Error(`${FILE}: 'skills' is not an object of hash lists - fix or delete it, then run again`);
    const entries: [string, unknown][] = Object.entries(skills);
    return entries.map(([name, list]): [string, string[]] =>
    {
        if (!Array.isArray(list) || !list.every((hash): hash is string => typeof hash === 'string')) throw new Error(`${FILE}: skills.${name} is not a list of hashes - fix or delete it, then run again`);
        return [name, list];
    });
}

export function write(root: string): { file: string; changed: boolean; names: number; hashes: number }
{
    const file = path.join(root, FILE);
    const prior = readPrior(file);
    const found = collect(root);
    for (const [name, list] of prior)
    {
        const hashes = found.get(name);
        if (!hashes) continue;   // no longer shipped
        for (const h of list) hashes.add(h);
    }
    const skills = Object.fromEntries([...found].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([name, hashes]) => [name, [...hashes].sort()]));
    const data = {
        about: 'GENERATED by scripts/skill-headings.mts (npm run skill-headings) - never edit by hand. Per skill the stack ships, the first 16 hex of sha256 over `name\\ndescription` (frontmatter values as written) of every SKILL.md heading the stack has shipped. The installer claims a same-named copy the stamp does not record when its heading hashes to one of these (M3, scripts/install/skill-headings.mts); lint check 64 fails when a current heading is missing.',
        skills,
    };
    const text = `${JSON.stringify(data, null, 2)}\n`;
    const changed = !fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text;
    if (changed) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
    return { file, changed, names: Object.keys(skills).length, hashes: Object.values(skills).reduce((n, l) => n + l.length, 0) };
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    const flagAt = process.argv.indexOf('--root');
    const rootArg = flagAt === -1 ? path.join(import.meta.dirname, '..') : process.argv[flagAt + 1];
    if (rootArg === undefined) throw new Error('skill-headings: --root needs a path');
    const root = path.resolve(rootArg);
    const r = write(root);
    console.log(`${r.changed ? 'wrote' : 'unchanged'} ${path.relative(root, r.file)} - ${r.names} skill names, ${r.hashes} headings`);
}
