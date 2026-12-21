// The fixture of the Cursor rule pass tests (tests/cursor-rules-sync*.test.mts): a temp project, a store folder and a `run` that fills every input the pass wants.
import type { TestContext } from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mdcText } from './install/cursor-rules/text.mts';
import { syncCursorRules } from './install/cursor-rules/effects.mts';
import type { SyncInput, SyncResult } from './install/cursor-rules/types.mts';

export const RAW = '---\npaths: ["**/*.ts"]\n---\n\n# TS\n\nBody.\n';
export const MOVED_RAW = RAW.replace('Body.', 'Moved body.');
export const COMMA_RAW = '---\npaths: ["a,b"]\n---\n\nBody.\n';
export const WANT = mdcText(RAW, 'ts') as string;
export const POSIX = { skip: process.platform === 'win32' && 'POSIX file modes and links' };
const NOT_ROOT = { skip: (process.platform === 'win32' || process.getuid?.() === 0) && 'needs a non-root POSIX user' };
export const POSIX_NOT_ROOT = { skip: POSIX.skip || NOT_ROOT.skip };
export const OTHER_HASH = 'b'.repeat(64);

export interface StoreRule { name: string; file: string }
export interface Env
{
    dir: string;
    project: string;
    lines: string[];
    held: StoreRule[];
    addStore: (name: string, raw: string) => StoreRule;
    run: (over?: Partial<SyncInput>) => SyncResult;
}

export function setup(t: TestContext, rules: Record<string, string> = { ts: RAW }): Env
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cursor-sync-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const project = path.join(dir, 'project');
    const store = path.join(dir, 'store');
    fs.mkdirSync(project);
    fs.mkdirSync(store);
    const lines: string[] = [];
    const addStore = (name: string, raw: string): StoreRule =>
    {
        const file = path.join(store, `${name}.md`);
        fs.writeFileSync(file, raw);
        return { name, file };
    };
    const held = Object.entries(rules).map(([name, raw]) => addStore(name, raw));
    const run = (over: Partial<SyncInput> = {}) => syncCursorRules({ projectRoot: project, mode: 'picked', rules: held, record: Object.create(null) as Record<string, string>, told: [], created: [], tracked: () => false, log: (line) => lines.push(line), ...over });
    return { dir, project, lines, held, addStore, run };
}

export const rulesDir = (env: Env) => path.join(env.project, '.cursor', 'rules');
export const fileAt = (env: Env, name = 'ts') => path.join(rulesDir(env), `${name}.mdc`);
export const read = (file: string) => fs.readFileSync(file, 'utf8');
// The names in the rules folder; none where the folder is gone (a pass removes a folder it made once it is empty).
export const rulesIn = (env: Env) => (fs.existsSync(rulesDir(env)) ? fs.readdirSync(rulesDir(env)).sort() : []);
export const seedFile = (env: Env, name: string, text: string) =>
{
    fs.mkdirSync(rulesDir(env), { recursive: true });
    fs.writeFileSync(fileAt(env, name), text);
};
