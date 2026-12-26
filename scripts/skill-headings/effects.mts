// The headings git history and the working tree hold, and the file they are written to.
import fs from 'node:fs';
import path from 'node:path';
import * as rt from '../install/runtime.mts';   // every external command through the one Windows-safe spawn (M6)
import { headingHash, headingOf } from '../install/skill-headings.mts';
import { FILE } from '../install/skill-headings-constants.mts';
import { AGENT_PATH, HISTORY_MAX_BYTES, RAW_CHANGE, SKILL_PATH } from './constants.mts';
import { heldIn, merged } from './merge.mts';
import type { Collected, Kind } from './types.mts';
import { NO_BLOB } from '../install/rule-openings-constants.mts';

const listed = (dir: string): string[] => (fs.existsSync(dir) ? fs.readdirSync(dir) : []);
const SKILLS: Kind = {
    specs: ['stack/skills/*/SKILL.md', 'skills/*/SKILL.md'], pattern: SKILL_PATH,
    current: (root) => listed(path.join(root, 'stack', 'skills')).map((n): [string, string] => [n, path.join(root, 'stack', 'skills', n, 'SKILL.md')]),
};
const SEATS: Kind = {
    specs: ['stack/agents/*.md', 'agents/*.md', 'claude/agents/*.md'], pattern: AGENT_PATH,
    current: (root) => listed(path.join(root, 'stack', 'agents')).filter((f) => f.endsWith('.md')).map((f): [string, string] => [f.slice(0, -3), path.join(root, 'stack', 'agents', f)]),
};

// The blobs either side of each change to an item's file, by blob id its name. A folder that is no git checkout has none.
function historyBlobs(root: string, kind: Kind): Map<string, string>
{
    const blobs = new Map<string, string>();
    let raw = '';
    try
    {
        raw = rt.execCommand('git', ['-C', root, 'log', '--all', '--format=', '--raw', '--no-abbrev', '--no-renames', '--', ...kind.specs],
            { encoding: 'utf8', maxBuffer: HISTORY_MAX_BYTES, stdio: ['ignore', 'pipe', 'pipe'] });
    }
    catch { return blobs; }   // not a git checkout: the working tree's headings alone
    for (const line of raw.split('\n'))
    {
        const [, before, after, changed] = RAW_CHANGE.exec(line) ?? [];
        const name = changed === undefined ? undefined : kind.pattern.exec(changed)?.[1];
        if (before === undefined || after === undefined || name === undefined) continue;
        for (const blob of [before, after]) if (!NO_BLOB.test(blob)) blobs.set(blob, name);
    }
    return blobs;
}

// The text of every blob, through one cat-file process: `<sha> blob <size>\n<content>\n` per entry. A blob a shallow clone lacks has no text.
function blobTexts(root: string, ids: string[]): (string | null)[]
{
    if (!ids.length) return [];
    const got = rt.execCommand('git', ['-C', root, 'cat-file', '--batch'], { input: ids.join('\n') + '\n', maxBuffer: HISTORY_MAX_BYTES, stdio: ['pipe', 'pipe', 'pipe'] });
    const buf = Buffer.isBuffer(got) ? got : Buffer.from(got);
    let at = 0;
    return ids.map(() =>
    {
        const nl = buf.indexOf(0x0a, at);
        const head = buf.subarray(at, nl).toString('utf8').split(' ');
        const size = Number(head[2]);
        if (head[1] !== 'blob' || !Number.isFinite(size)) { at = nl + 1; return null; }
        at = nl + 1 + size + 1;
        return buf.subarray(nl + 1, nl + 1 + size).toString('utf8');
    });
}

function collect(root: string, kind: Kind): Collected
{
    const found = new Map<string, Set<string>>();
    const add = (name: string, text: string): void =>
    {
        const heading = headingOf(text);
        if (heading) found.set(name, (found.get(name) ?? new Set<string>()).add(headingHash(heading)));
    };
    const blobs = historyBlobs(root, kind);
    const texts = blobTexts(root, [...blobs.keys()]);
    [...blobs.values()].forEach((name, i) => { const text = texts[i]; if (typeof text === 'string') add(name, text); });
    const shipped = new Set<string>();
    for (const [name, file] of kind.current(root))
        if (fs.existsSync(file)) { shipped.add(name); add(name, fs.readFileSync(file, 'utf8')); }
    return { found, shipped };
}

/** Writes the headings file of a checkout where it differs from what history, the tree and the file itself give. */
export function write(root: string): { file: string; changed: boolean; names: number; hashes: number }
{
    const file = path.join(root, FILE);
    const before = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : null;
    const data = merged(heldIn(before), collect(root, SKILLS), collect(root, SEATS));
    const text = `${JSON.stringify(data, null, 2)}\n`;
    const changed = before !== text;
    if (changed) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
    return { file, changed, names: Object.keys(data.skills).length, hashes: Object.values(data.skills).reduce((n, l) => n + l.length, 0) };
}
