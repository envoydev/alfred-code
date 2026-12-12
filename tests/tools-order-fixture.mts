// The order each actor is told at its start: the tools doc's ranks - or the adapter table's defaults - resolved against
// what this machine reaches (the enabled stack plugins, the project's registrations, the inventory) and, for a seat,
// against what its tools grant. A rank that cannot be reached is named once and left out.
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as layoutLib from '../stack/hooks/layout.mts';
import * as tools from '../stack/skills/capture-preferences/scripts/tools-command.mts';

export const TOOLS = path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-preferences', 'scripts', 'tools.js');
// The data root and docs root are read from the process env as the hooks read them; this machine's own must not leak in.
delete process.env.ALFRED_CODE_DATA_PATH;
delete process.env.ALFRED_CODE_DOCS_PATH;
// So is its docs versioning, which the memory-docs plan line reads (memory P3).
delete process.env.ALFRED_CODE_DOCS_VERSIONING;
// And the workspace switch, whose 0 turns off the chain the workspace cases read.
delete process.env.ALFRED_CODE_WORKSPACE;
export const MEMORY_LINE = 'ToolSearch select:mcp__plugin_alfred-memory_alfred-memory__memory_store,mcp__plugin_alfred-memory_alfred-memory__memory_search,mcp__plugin_alfred-memory_alfred-memory__memory_list'; // mcp-fixture
export const DOC_REL = '.alfred/docs/preferences/TOOLS-PREFERENCES.md';
export const STACK = { 'alfred-navigation@envoydev': true, 'alfred-documentation@envoydev': true, 'alfred-memory@envoydev': true };
export interface Sandbox
{
    work: string;
    root: string;
    config: string;
    env: NodeJS.ProcessEnv;
    write: (file: string, value: unknown) => void;
    doc: (lines: string[]) => void;
    inventory: (servers: Record<string, unknown>) => void;
    line: (extra?: Record<string, unknown>) => string;
    done: () => void;
}
export interface DocsSandbox extends Sandbox
{
    vars: (text: string) => void;
    want: string;
    local: (value: unknown) => void;
    stampRow: (value: unknown) => void;
    defaultPlace: string;
    memory: (dir: string, files: Record<string, string>) => void;
    lines: (memory?: string | null) => string[];
    rows: () => string[];
}
export function sandbox(): Sandbox
{
    const work = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tools-order-')));
    const root = path.join(work, 'repo');
    const config = path.join(work, 'config');
    fs.mkdirSync(config, { recursive: true });
    const write = (file: string, value: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value)); };
    write(path.join(root, '.claude', 'settings.json'), { enabledPlugins: STACK });
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: config };
    // A session that exported the stack's own keys would steer the memory mode and the data root (fix-pass review).
    delete env.ALFRED_CODE_MEMORY;
    delete env.ALFRED_CODE_DATA_PATH;
    const s: Sandbox = {
        work, root, config, env, write,
        doc: (lines: string[]) => write(path.join(root, DOC_REL), ['# Tools preferences', '', 'Updated: 2026-10-24', '', ...lines, ''].join('\n')),
        inventory: (servers: Record<string, unknown>) => write(path.join(root, '.alfred', 'state', 'tools-inventory.json'), { version: 1, captured: '2026-10-24', servers }),
        line: (extra: Record<string, unknown> = {}) => tools.toolsLine({ projectRoot: root, env, seat: null, suggest: false, ...extra }),
        done: () => fs.rmSync(work, { recursive: true, force: true }),
    };
    return s;
}
export const server = (prefix: string, type: string, names: string[], extra: Record<string, unknown> = {}) => ({ [prefix]: { name: prefix.slice(5, -2), prefix, scope: 'user', type, version: null, registration: null, listed: 'exchange',
    tools: Object.fromEntries(names.map((n: string) => [n, { readOnly: true, destructive: null, target: null }])), ...extra } });
export const NAV_ENTRY = ['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: own:jetbrains find_usages > serena find_symbol > LSP > Grep'];
// The stack's order fills in a job whose own ranks reach nothing (spec N1, N3): a seat keeps the job's line, the main
// session is told the stack's order stands in and why.
export const SERENA_ONLY = ['## T1 - Code navigation', '<!-- id: t1 -->', '- Job: navigation', '- Order: serena find_symbol'];
export const NO_PLUGINS = (s: Sandbox) => s.write(path.join(s.root, '.claude', 'settings.json'), { enabledPlugins: {} });
export const MEM_DEFAULT = "memory: default - Claude Code's own memory, at its default place";
export const settingsAt = (s: Sandbox, value: unknown, name = 'settings.json') => s.write(path.join(s.root, '.claude', name), value);
// An absolute place outside the project on every OS, and the 8.3-free spelling Claude Code's default place is named from.
export const OLD = path.resolve('/old/place/memory');
// A place as the lines show it: resolved natively (an 8.3 temp parent long, windows-2025), its missing tail re-attached.
export const nativeOf = (p: string): string => { try { return fs.realpathSync.native(p); } catch { const up = path.dirname(p); return up === p ? p : path.join(nativeOf(up), path.basename(p)); } };
export const shownAt = (p: string) =>
{
    const at = nativeOf(p);
    const rel = path.relative(fs.realpathSync.native(os.homedir()), at);
    return rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? `~/${rel.split(path.sep).join('/')}` : at.split(path.sep).join('/');
};
export const rowHashOf = (value: unknown) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');
// The sandbox's env without any stack key the runner carries, so the mode and versioning are the sandbox's own.
export const bareEnv = (env: NodeJS.ProcessEnv): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(env).filter(([k]) => !k.startsWith('ALFRED_CODE_')));
// A git repo on docs (or another mode), with the stack's row in place unless `row` is false.
export function docsSandbox({ mode = 'docs', row = true, versioning = null }: { mode?: string; row?: boolean; versioning?: string | null } = {}): DocsSandbox
{
    const base = sandbox();
    spawnSync('git', ['init', '-q', base.root]);
    base.env = bareEnv(base.env);
    const vars = (text: string) => base.write(path.join(base.root, '.alfred', '.variables'), text);
    vars(`ALFRED_CODE_MEMORY=${mode}\n${versioning ? `ALFRED_CODE_DOCS_VERSIONING=${versioning}\n` : ''}`);
    const want = layoutLib.docsMemoryDir(base.root, { env: base.env });
    const local = (value: unknown) => settingsAt(base, value, 'settings.local.json');
    const stampRow = (value: unknown) => base.write(path.join(base.root, '.claude', 'alfred-code.stamp'), `managed-settings: settings.local.json:autoMemoryDirectory=${rowHashOf(value)}\n`);
    const defaultPlace = path.join(base.config, 'projects', fs.realpathSync.native(base.root).replace(/[^A-Za-z0-9]/g, '-'), 'memory');
    const memory = (dir: string, files: Record<string, string>) => { for (const [name, text] of Object.entries(files)) base.write(path.join(dir, name), text); };
    const lines = (memoryArg: string | null = null): string[] => tools.modeLines({ projectRoot: base.root, env: base.env, memory: memoryArg });
    const rows = (): string[] => tools.validateRows(base.root, base.env).filter((r: string) => r.startsWith('!! memory'));
    if (row) { local({ autoMemoryDirectory: want }); stampRow(want); }
    return Object.assign(base, { vars, want, local, stampRow, defaultPlace, memory, lines, rows });
}
export const CAN_GIT = 'memory-docs: can be written - .alfred/docs/memory/, committed with the docs';
