// A stack RULE's identity across releases - the rule twin of scripts/skill-headings.mts. A rule has no frontmatter heading, so
// its identity is its OPENING: the first non-blank line after any frontmatter (what `ruleOpening` in alfred-code-copy.mts
// reads). `meta/rule-openings.json` holds, per rule the stack ships, a hash of every opening it has shipped under that
// file name - every state of `stack/rules/<name>.md` and the older `rules/` and `claude/rules/` layouts in git history,
// plus the working tree's. Append-only within a name, so a shallow clone never drops history it cannot see.
//
// M3 claims a same-named rule copy the stamp does not record when its opening is the stack's. Checking the CURRENT
// opening alone missed every copy made before the stamp recorded rules: markdown-docs.md has shipped seven openings and
// devops-conventions.md six, so an older copy read as the project's own, was never refreshed, and the report told the
// user to rename or remove it (audit 2026-10-20 C23, 5e550133, 5e550110, 5e550109, 5e550115).
//
//   node scripts/install/rule-openings.mts [--root <repo>]      writes meta/rule-openings.json
import crypto from 'node:crypto';
import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { execCommand } from './runtime.mts';   // every external command through the one Windows-safe spawn
import { NO_BLOB, OPENINGS_FILE, RULE_PATH } from './rule-openings-constants.mts';
import type { Openings } from './rule-openings-types.mts';

// The first non-blank line after any frontmatter, trailing blanks dropped; null when there is none.
export function openingOf(text: unknown): string | null
{
    const body = String(text).replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '');
    const line = body.split(/\r?\n/).find((l) => l.trim());
    return line ? line.trimEnd() : null;
}

export const openingHash = (opening: string): string => crypto.createHash('sha256').update(opening).digest('hex').slice(0, 16);

// name -> Set of past opening hashes from the source's shipped file; an empty map when it is absent or unreadable (an
// older source: the current-opening test still runs).
export function pastOpenings(sourceDir: string): Openings
{
    try
    {
        const data = JSON.parse(fs.readFileSync(path.join(sourceDir, OPENINGS_FILE), 'utf8'));
        return new Map(Object.entries<string[]>(data.rules || {}).map(([name, list]): [string, Set<string>] => [name, new Set(list)]));
    }
    catch { return new Map(); }
}

// True when `text` opens the way the stack's rule `name` opens now (`current`) or once did (the shipped file).
export function stackOpening(name: string, text: unknown, current: unknown, past: Openings): boolean
{
    const theirs = text == null ? null : openingOf(text);
    if (!theirs) return false;
    if (current != null && theirs === openingOf(current)) return true;
    const list = past.get(name);
    return Boolean(list && list.has(openingHash(theirs)));
}

// Every opening git history and the working tree hold, for the rules the stack ships now.
function collect(root: string): Openings
{
    const out: Openings = new Map();
    const add = (name: string, text: string): void =>
    {
        const opening = openingOf(text);
        if (!opening) return;
        let hashes = out.get(name);
        if (!hashes) { hashes = new Set(); out.set(name, hashes); }
        hashes.add(openingHash(opening));
    };
    const blobs = new Map<string, string>();
    let raw = '';
    try
    {
        raw = execCommand('git', ['-C', root, 'log', '--all', '--format=', '--raw', '--no-abbrev', '--no-renames', '--', 'stack/rules/*.md', 'rules/*.md', 'claude/rules/*.md'],
            { encoding: 'utf8', maxBuffer: 1 << 30, stdio: ['ignore', 'pipe', 'pipe'] });
    }
    catch { raw = ''; }   // not a git checkout: the working tree's openings alone
    for (const line of raw.split('\n'))
    {
        const m = /^:\d+ \d+ ([0-9a-f]+) ([0-9a-f]+) [A-Z]\d*\t(.+)$/.exec(line);
        if (!m) continue;
        const [, before = '', after = '', changed = ''] = m;
        const p = RULE_PATH.exec(changed);
        if (!p) continue;
        const [, ruleName = ''] = p;
        for (const blob of [before, after]) if (!NO_BLOB.test(blob)) blobs.set(blob, ruleName);
    }
    if (blobs.size)
    {
        // One cat-file process for every blob: `<sha> blob <size>\n<content>\n` per entry.
        const ids = [...blobs.keys()];
        const out = execCommand('git', ['-C', root, 'cat-file', '--batch'], { input: ids.join('\n') + '\n', maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe'] });
        const buf = Buffer.isBuffer(out) ? out : Buffer.from(out);   // no encoding asked: the bytes
        let at = 0;
        for (const id of ids)
        {
            const nl = buf.indexOf(0x0a, at);
            const head = buf.subarray(at, nl).toString('utf8').split(' ');
            const size = Number(head[2]);
            if (head[1] !== 'blob' || !Number.isFinite(size)) { at = nl + 1; continue; }
            add(blobs.get(id) ?? '', buf.subarray(nl + 1, nl + 1 + size).toString('utf8'));
            at = nl + 1 + size + 1;
        }
    }
    // Only names the stack ships now: a renamed or retired name is the rename and prune paths' (retired-rules.mts).
    const dir = path.join(root, 'stack', 'rules');
    const shipped = new Set<string>();
    for (const file of fs.existsSync(dir) ? fs.readdirSync(dir) : [])
    {
        if (!file.endsWith('.md')) continue;
        const name = file.slice(0, -3);
        shipped.add(name);
        add(name, fs.readFileSync(path.join(dir, file), 'utf8'));
    }
    for (const name of [...out.keys()]) if (!shipped.has(name)) out.delete(name);
    return out;
}

// The hashes the generated file holds already; none only where there is no file. One that cannot be read or parsed stops the run:
// read as empty, the write below would drop every opening a shallow clone's history cannot show again.
function heldOpenings(file: string): Record<string, string[]>
{
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch (err) { if ((err as NodeJS.ErrnoException).code === 'ENOENT') return {}; throw err; }
    try { return JSON.parse(text).rules || {}; }
    catch (err) { throw new Error(`${OPENINGS_FILE} does not parse, so it was not rewritten - put it back from git, then run this again`, { cause: err }); }
}

// Writes the generated file under `root`, what it held kept, and says whether it changed.
export function write(root: string): { file: string; changed: boolean; names: number; hashes: number }
{
    const file = path.join(root, OPENINGS_FILE);
    const prior = heldOpenings(file);
    const found = collect(root);
    for (const [name, list] of Object.entries(prior))
    {
        const held = found.get(name);
        if (!held) continue;   // no longer shipped
        for (const h of list) held.add(h);
    }
    const rules = Object.fromEntries([...found.keys()].sort().map((name) => [name, [...(found.get(name) ?? [])].sort()]));
    const data = {
        about: 'GENERATED by scripts/install/rule-openings.mts - never edit by hand. Per rule the stack ships, the first 16 hex of sha256 over the opening line (the first non-blank line after any frontmatter, trailing blanks dropped) of every text the stack has shipped under that file name. The installer claims a same-named rule copy the stamp does not record when its opening hashes to one of these (M3); scripts/rule-openings.test.mts fails when a current opening is missing.',
        rules,
    };
    const text = `${JSON.stringify(data, null, 2)}\n`;
    const changed = !fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text;
    if (changed) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
    return { file, changed, names: Object.keys(rules).length, hashes: Object.values(rules).reduce((n, l) => n + l.length, 0) };
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    const i = process.argv.indexOf('--root');
    const root = path.resolve(i === -1 ? path.join(import.meta.dirname, '..', '..') : process.argv[i + 1] as string);   // a `--root` with no value throws here, as it did before
    const r = write(root);
    console.log(`${r.changed ? 'wrote' : 'unchanged'} ${path.relative(root, r.file)} - ${r.names} rule names, ${r.hashes} openings`);
}
