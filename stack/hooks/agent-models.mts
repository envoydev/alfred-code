// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// THE MODEL FILE: a hand-edited <project>/.alfred/agents.json names, per host, the model a seat runs on - { "claude": { "agents":
// { "aspnet-verifier": { "model": "opus" } } } }. Not a hook: a module the dispatch guard requires inside a try. The nearest file wins.
import fs from 'fs';
import path from 'path';
import * as layoutModule from './layout.mts';

type Models = Record<string, string>;
type Env = Record<string, string | undefined>;
interface FileRead { state: 'absent' | 'garbage' | 'ok'; hosts: Record<string, Record<string, Models>>; problems: string[] }
interface AppliedRow { kind: string; name: string; model: string; from: string }
interface ProblemRow { from: string; text: string }
interface Entries { applied: AppliedRow[]; problems: ProblemRow[] }
interface Member { rel: string; root: string; dataRoot: string }
// What this module calls of layout.mts, whose inferred option objects drop the keys passed here.
interface Layout
{
    workspaceOn(opts: { env: Env; projectRoot: string }): boolean;
    workspaceChain(projectRoot: string, opts: { env: Env }): { members: Member[] };
    chainProjectOf(projectRoot: string): string;
    readText(file: string): string;
}
const layout = layoutModule as unknown as Layout;

export const HOSTS: readonly string[] = ['claude', 'cursor'];
export const KINDS: readonly string[] = ['agents', 'skills'];
export const MODEL_RE = /^[A-Za-z0-9._:\[\]-]{1,100}$/;
// Measured (docs/workspace-source-evidence.md): P5 - a skill's `model:` moves no request; P6 - the Agent tool's schema takes four names, and any other model in the reply REFUSES the dispatch.
export const SKILLS_APPLY: boolean = false;
export const SKILLS_WHY: string = SKILLS_APPLY ? '' : 'a skill\'s model field does not change the request on this Claude Code release';
export const FULL_IDS: Record<string, boolean> = { agents: false, skills: false };
// A map its host or this release applies none of: its entries are checked, then it is named once and left out.
const OFF: Record<string, Record<string, string | undefined>> = { claude: { skills: SKILLS_APPLY ? '' : `not applied in this release (${SKILLS_WHY})` }, cursor: { agents: 'read, not applied - waits for the Cursor run', skills: 'no route on this host' } };
const isObject = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
// One file: { state: 'absent' | 'garbage' | 'ok', hosts: { <host>: { agents: { <name>: <model> }, skills: {} } }, problems: [<text>] }. Never throws.
export function readFile(file: string): FileRead
{
    let data: unknown;
    try { data = JSON.parse(layout.readText(file)); }
    catch (e)
    {
        const { code } = e as NodeJS.ErrnoException;
        if (code === 'ENOENT') return { state: 'absent', hosts: {}, problems: [] };
        if (code) return { state: 'garbage', hosts: {}, problems: [`cannot be read (${code}) - the file is ignored`] };
    }
    if (!isObject(data)) return { state: 'garbage', hosts: {}, problems: ['not JSON - the file is ignored'] };
    const out: FileRead = { state: 'ok', hosts: {}, problems: [] };
    const rowsOf = (value: unknown, at: string): [string, unknown][] => (isObject(value) ? Object.entries(value) : (out.problems.push(`${at}: not an object - skipped`), []));
    for (const [host, kinds] of Object.entries(data))
    {
        if (!HOSTS.includes(host)) { out.problems.push(`unknown host '${host}' skipped`); continue; }
        out.hosts[host] = { agents: {}, skills: {} };
        for (const [kind, rows] of rowsOf(kinds, host))
        {
            if (!KINDS.includes(kind)) { out.problems.push(`${host}: unknown key '${kind}' skipped`); continue; }
            const kept: Models = {};
            for (const [name, entry] of rowsOf(rows, `${host}.${kind}`))
            {
                const model = isObject(entry) ? entry.model : undefined;
                const flaw = typeof model !== 'string' || !MODEL_RE.test(model) ? 'the model must be 1 to 100 characters of letters, digits and . _ : [ ] -' : !OFF[host]?.[kind] && !FULL_IDS[kind] && !/^(sonnet|opus|haiku|fable)$/.test(model) ? 'the model must be one of sonnet, opus, haiku, fable - a full model id is not taken' : '';
                if (flaw) out.problems.push(`${host}.${kind}.${name}: ${flaw} - skipped`); else if (typeof model === 'string') kept[name.slice(name.indexOf(':') + 1)] = model;
            }
            if (!OFF[host]?.[kind]) out.hosts[host][kind] = kept;
            else if (Object.keys(kept).length) out.problems.push(`${host}.${kind}: ${OFF[host]?.[kind]}`);
        }
    }
    return out;
}
// What applies at `start`, nearest first - its own file (`here`; in a linked git worktree with none, the main checkout's), then each linked member's above, seats alone: { applied: [{ kind, name, model, from }], problems: [{ from, text }] }.
export function entries({ start, env = process.env, host }: { start: string; env?: Env | undefined; host: string }): Entries
{
    const above = layout.workspaceOn({ env, projectRoot: start }) ? layout.workspaceChain(layout.chainProjectOf(start), { env }).members : [];
    const files: { from: string; dir: string }[] = [{ from: 'here', dir: path.join([start, layout.chainProjectOf(start)].find((d) => fs.existsSync(path.join(d, '.alfred', 'agents.json'))) || start, '.alfred') }, ...above.map((m) => ({ from: m.rel, dir: path.join(m.root, ...m.dataRoot.split('/')) }))];
    const out: Entries = { applied: [], problems: [] };
    for (const { from, dir } of files)
    {
        const read = readFile(path.join(dir, 'agents.json'));
        for (const kind of from === 'here' ? KINDS : ['agents'])
            for (const [name, model] of Object.entries((read.hosts[host] || {})[kind] || {}))
                if (!out.applied.some((row) => row.kind === kind && row.name === name)) out.applied.push({ kind, name, model, from });
        out.problems.push(...read.problems.filter((text) => from === 'here' || /^([a-z]+\.agents[.:]|not JSON|cannot be read)/.test(text)).map((text) => ({ from, text })));
    }
    return out;
}
// { model, from } for a seat or a skill, its plugin prefix dropped, or null.
export const modelFor = ({ start, env, host, kind, name }: { start: string; env?: Env | undefined; host: string; kind: string; name: unknown }): { model: string; from: string } | null => entries({ start, env, host }).applied.filter((row) => row.kind === kind && row.name === String(name).slice(String(name).indexOf(':') + 1)).map(({ model, from }) => ({ model, from }))[0] || null;
