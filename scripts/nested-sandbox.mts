// The sandbox the remove-nested tests share (workspace-nested.test.mts, workspace-nested-hard.test.mts): a root install and, below it,
// a second install whose `.git` is deleted - the plain subfolder an older release left - plus the hash helpers that prove no
// byte outside that folder changed. Requiring it exports this tree to a temp folder (removed after the requiring file's tests).
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { cleanExport } from './clean-export.mts';
import * as rt from './install/runtime.mts';
import { scrubStackEnv, seedRun } from './seed-sandbox.mts';

const REPO = path.join(import.meta.dirname, '..');
export const WORKSPACE = path.join(REPO, 'scripts', 'workspace.js');
export const SELECTION = 'agent aspnet-implementer\nrule markdown-docs\n';
export const COPY_ROUTE = { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false', ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' };
export const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]);
export const EXIT_REFUSED = 2;

export const SOURCE = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-nested-source-'));
test.after(() => fs.rmSync(SOURCE, { recursive: true, force: true }));
// cleanExport throws outside a git checkout, and a module that fails to load runs no test.after: remove SOURCE first.
try { cleanExport(REPO, SOURCE); }
catch (err) { fs.rmSync(SOURCE, { recursive: true, force: true }); throw err; }

export const hashOf = (file: string): string => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const filesUnder = (dir: string, skip: (file: string) => boolean = () => false): string[] => (!fs.existsSync(dir) ? [] : fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) =>
{
    const at = path.join(dir, d.name);
    if (skip(at)) return [];
    return d.isDirectory() && !d.isSymbolicLink() ? filesUnder(at, skip) : [at];
}));
// Every file's hash under `dir` (a link by its target text), keyed by the path below `base`.
export const treeHash = (dir: string, base: string, skip?: (file: string) => boolean): Record<string, string> => Object.fromEntries(filesUnder(dir, skip).sort().map((f) =>
    [path.relative(base, f), fs.lstatSync(f).isSymbolicLink() ? `link:${fs.readlinkSync(f)}` : hashOf(f)]));

export function layOutNested(repo: string): void
{
    const pkg = path.join(repo, 'pkg');
    fs.mkdirSync(pkg);
    const init = rt.spawnCommand('git', ['init', '-q', pkg], { encoding: 'utf8' });
    if (init.status !== 0) throw new Error(`git init failed in ${pkg}`);
}

export function sandboxEnv(work: string): NodeJS.ProcessEnv
{
    const env = scrubStackEnv({ ...process.env, HOME: work, CLAUDE_CONFIG_DIR: path.join(work, 'acct'),
        PATH: `${path.join(work, 'bin')}${path.delimiter}${process.env.PATH}`,
        CLAUDE_STUB_LOG: path.join(work, 'claude-calls.log'), CLAUDE_STUB_PLUGINS: path.join(work, 'plugins.json') });
    for (const key of Object.keys(env)) if (key.startsWith('CLAUDE_CODE_')) delete env[key];
    return { ...env, ...COPY_ROUTE, ALFRED_CODE_WORKSPACE: '1' };
}

// The two installs, `repo` and `repo/pkg`; `inspect(repo, run)` sees them with pkg's `.git` gone, `run(args)` being
// workspace.js in the repo with the sandbox's environment: { code, out }.
// `args`: flags added to both installs (`--agents claude,cursor`, say).
export function withNested<Result>(inspect: (repo: string, run: (args: string[], cwd?: string) => { code: number | null; out: string; err: string }, work: string) => Result, args: string[] = []): Result
{
    return seedRun(['install', 'install'], SELECTION, {
        plugins: PLUGINS, env: COPY_ROUTE, source: SOURCE, cwds: ['repo', 'repo/pkg'], prepare: layOutNested, args,
        inspect(repo)
        {
            const work = path.dirname(repo);
            fs.rmSync(path.join(repo, 'pkg', '.git'), { recursive: true, force: true });
            const run = (args: string[], cwd: string = repo): { code: number | null; out: string; err: string } =>
            {
                const got = spawnSync(process.execPath, [WORKSPACE, ...args], { cwd, env: sandboxEnv(work), encoding: 'utf8' });
                return { code: got.status, out: String(got.stdout || ''), err: String(got.stderr || '') };
            };
            return inspect(repo, run, work);
        },
    }).result;
}

export { seedRun };
