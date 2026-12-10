// awareness-chain.mts - the --state mode: one line per part, for the chain ask.
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { DocKind, DocState, MapHome } from './awareness-types.mts';
import { AWARENESS_DIR, INFO_DOC, RELATED_DOC, RESOURCES_DOC } from './awareness-constants.mts';
import { readDir, readText, runBookOf, statOf } from './awareness-io.mts';
import { docsRoot } from './awareness-project.mts';

// ---------------------------------------------------------------- --state: one line per part, for the chain ask

// The map's home as the docs engine reads it (docs-command.mts mapDomain): architecture/ while only it holds the map or its block,
// else awareness/ - so a provisional ORIENTATION.md alone leaves the map absent at the old home.
const MAP_HOMES: Record<MapHome, string[]> = { awareness: ['ARCHITECTURE-AWARENESS.md', 'ARCHITECTURE-ORIENTATION-AWARENESS.md'], architecture: ['ARCHITECTURE.md', 'ORIENTATION.md'] };
function mapHome(docsDir: string): MapHome
{
    const holds = (d: MapHome) => MAP_HOMES[d].some((n) => statOf(path.join(docsDir, d, n)));
    return holds('architecture') && !holds('awareness') ? 'architecture' : 'awareness';
}
// The router table's rows and each part's docs (its Writes column, the generated rules and the user's own file aside).
function stateParts(docsDir: string): [string, string[], MapHome?][]
{
    const home = mapHome(docsDir);
    return [
        ['project', [INFO_DOC, runBookOf(docsDir), RESOURCES_DOC].map((n) => `${AWARENESS_DIR}/${n}`)],
        ['related-projects', [`${AWARENESS_DIR}/${RELATED_DOC}`]],
        ['project-code-style', ['preferences/PROJECT-CODE-PREFERENCES.md']],
        ['architecture', [`${home}/${MAP_HOMES[home][0]}`], home],
    ];
}
// The top stamp's branch and sha, markup around it allowed (capture-quality's quality-state-command.mts reads it the same way).
function capturedStamp(text: unknown): string | null
{
    const m = /^[ \t>*_`]*Captured:[ \t*_`]*([^\s@`*,]+)@([0-9a-f]{4,40})/m.exec(String(text).replace(/\r\n/g, '\n'));
    return m ? `${m[1]}@${(m[2] as string).slice(0, 7)}` : null;
}
// The engine's drift signal, one `docs.js stale` run: each row's file key counted. null when the engine is absent or
// failed - the lines then read by presence alone.
function staleKeys(projectRoot: string): { counts: Map<string, number> | null; why: string | null }
{
    const engine = path.join(projectRoot, '.claude', 'hooks', 'docs.js');
    if (!statOf(engine)) return { counts: null, why: 'no docs engine' };
    const r = spawnSync(process.execPath, [engine, 'stale'], { cwd: projectRoot, env: { ...process.env, CLAUDE_PROJECT_DIR: projectRoot }, encoding: 'utf8', timeout: 30000 });
    if (r.error || r.status !== 0) return { counts: null, why: 'docs engine failed' };
    const counts = new Map<string, number>();
    for (const m of String(r.stdout).matchAll(/^([^#\s]+)#\S+ - \d+ covered file/gm)) counts.set(m[1] as string, (counts.get(m[1] as string) || 0) + 1);
    return { counts, why: null };
}
const RANK: Record<DocKind, number> = { current: 0, stale: 1, unstamped: 2, absent: 3 };
function partLine(docsDir: string, docs: string[], home: MapHome | undefined, counts: Map<string, number> | null, why: string | null): string
{
    const name = (rel: string) => path.posix.basename(rel);
    const key = (rel: string) => name(rel).replace(/\.md$/, '');
    // the map's references/ and history/ sections are the architecture part's too, by their file key
    const refKeys = home ? ['references', 'history'].flatMap((d) => readDir(path.join(docsDir, home, d)).filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => e.name.slice(0, -3))) : [];
    const each = docs.map((rel, i): DocState =>
    {
        const st = statOf(path.join(docsDir, rel));
        if (!st) return { rel, kind: 'absent' };
        const stamp = st.isFile() ? capturedStamp(readText(path.join(docsDir, rel)) || '') : null;
        // no engine at all (the docs hook deselected): presence alone; a failed one loses only the stale signal
        if (!stamp) return { rel, kind: why === 'no docs engine' ? 'current' : 'unstamped' };
        const n = counts ? [key(rel), ...(i === 0 ? refKeys : [])].reduce((sum, k) => sum + (counts.get(k) || 0), 0) : 0;
        return { rel, kind: n ? 'stale' : 'current', stamp, n };
    });
    const worst = each.reduce((a, b) => (RANK[b.kind] > RANK[a.kind] ? b : a));
    const tail = why ? ` (${why})` : '';
    if (worst.kind === 'absent') return why === 'no docs engine' ? `absent${tail}` : `absent (no ${name(worst.rel)})${tail}`;
    if (worst.kind === 'unstamped') return `unstamped (${name(worst.rel)})${tail}`;
    if (worst.kind === 'stale')
    {
        const stale = each.filter((d) => d.kind === 'stale');
        const n = stale.reduce((sum, d) => sum + (d.n ?? 0), 0);
        return `stale ${(stale[0] as DocState).stamp} (${n} sections stale${docs.length > 1 ? ` in ${stale.map((d) => name(d.rel)).join(', ')}` : ''})`;
    }
    return `current${(each[0] as DocState).stamp ? ` ${(each[0] as DocState).stamp}` : ''}${tail}`;
}
// --state reads, never writes, and always exits 0: the chain ask is put whatever this prints.
export function printState(projectRoot: string): number
{
    try
    {
        const docsDir = path.resolve(projectRoot, String(docsRoot(projectRoot).value));
        const { counts, why } = staleKeys(projectRoot);
        for (const [part, docs, home] of stateParts(docsDir)) console.log(`${part}: ${partLine(docsDir, docs, home, counts, why)}`);
        console.log('agents: run');
    }
    catch (err) { console.log(`awareness-state: failed (${(err as Error).message})`); }
    return 0;
}
