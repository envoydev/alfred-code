// A seeded run: the installer's own steps in one throwaway project.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ACCOUNT_KEYS } from '../core/account-env-constants.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { MACHINE_KEYS, ROOT, SEED } from './constants.mts';
import { layStubs } from './stubs.mts';
import type { EnvOverrides, ExecFailure, SeedRunOptions, SeedRunResult, StepArgs } from './types.mts';
import { STACK_KEY_PREFIX } from '../install/settings-env-constants.mts';

// The stack's ALFRED_CODE_* names are stripped so none reaches the sandbox, in place, returning the same object.
export function scrubStackEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv
{
    for (const k of Object.keys(env)) if (k.startsWith(STACK_KEY_PREFIX)) delete env[k];
    return env;
}

// `prepare(repo)` lays the project out before the run; `inspect(repo)` reads it after, before the
// sandbox is removed. `env` adds to (or, with undefined, removes from) the run's environment -
// one object for every step, or an array with one PER STEP (a route flip between two runs).
// A tool mapped to `null` in `tools` is ABSENT: no stub, and PATH is cut to the sandbox bin, node's own dir
// and the system dirs, so a real copy on this machine cannot answer instead.
// `source: null` runs with no --source, so the seed resolves its own snapshot (the plugin cache under the
// sandbox account, which `prepare(repo, work)` can lay out). `tools` puts a stub on PATH per name (`{ npm: '<sh body>' }`), replacing the default 'no', for a case
// that needs a registry lookup to answer one fixed way. `action` may be a list - the runs share one sandbox, in order, and
// `each(repo, i)` reads (or, like the 1.2.0-stamp prune test above, mutates) the tree after run `i`
// (its answers come back as `steps`); `out` is the last run's output, `outs` every run's. `args` are
// appended to every run's command line. `source` and `args` are each either ONE value shared by
// every step (the common case - a bare array of flag strings for `args` still means that), or an
// array with one entry PER STEP, for a case whose steps need different `--source` snapshots or
// different flags (only an array of arrays switches `args` to per-step). A per-step entry may be a
// function of (repo, work), called just before its step runs - for flags built from an earlier step.
// `seed` is the installer each step runs - this tree's by default, or one per step, so an update over an older
// install runs that install with the older tree's own installer, as a real one was.
// `failOk` keeps a run that exits non-zero (a refusal) from throwing: the tree still reaches `inspect`,
// and the last run's exit status and stderr come back as `code` and `err`.
// `cwds` names each step's folder under the sandbox (`'ws/api'`), `repo` where it names none - for a tree of projects
// that `prepare(repo, work)` lays out beside the repo. `scopeDefault` is the `--scope` an install step naming none runs at; `''` leaves it out.
export function seedRun<Result = null, Step = null>(action: string | string[], selection: string, { plugins = '[]', env: extra = {}, tools = {}, source = ROOT, seed = SEED, args = [], cwds = [], prepare = () => {}, inspect = (() => null) as unknown as (repo: string) => Result, each = (() => null) as unknown as (repo: string, step: number) => Step, failOk = false, account = false, scopeDefault = 'project' }: SeedRunOptions<Result, Step> = {}): SeedRunResult<Result, Step>
{
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-sandbox-'));
    const repo = path.join(work, 'repo');
    fs.mkdirSync(repo);
    rt.execCommand('git', ['init', '-q', repo]);
    const bin = path.join(work, 'bin');
    fs.mkdirSync(bin);
    const log = path.join(work, 'claude-calls.log');
    fs.writeFileSync(path.join(work, 'plugins.json'), plugins);
    layStubs(bin, account, tools);
    const absent = Object.values(tools).some((body) => body === null);
    // A case that removes a tool runs on the system folders and node alone. node's own folder can hold a global `claude`
    // (an `npm i -g` beside node, as nvm lays it out), which would then run under this throwaway HOME with no `security`
    // stub - the keychain dialog of B48-IW-5 - so off Windows node is reached through a folder of the sandbox's own.
    const nodeDir = process.platform === 'win32' ? path.dirname(process.execPath) : path.join(work, 'node-only');
    if (absent && process.platform !== 'win32') { fs.mkdirSync(nodeDir); fs.symlinkSync(process.execPath, path.join(nodeDir, 'node')); }
    const searchPath = absent ? [bin, nodeDir, '/usr/bin', '/bin'].join(path.delimiter) : bin + path.delimiter + process.env.PATH;
    fs.writeFileSync(path.join(work, 'sel.txt'), selection);
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: work, CLAUDE_CONFIG_DIR: path.join(work, 'acct'), PATH: searchPath,
        CLAUDE_STUB_LOG: log, CLAUDE_STUB_PLUGINS: path.join(work, 'plugins.json') };
    // This runner may sit in a session whose account env carries real keys and stack settings - none
    // of them may reach the run, or land in the sandbox.
    for (const key of [...ACCOUNT_KEYS, ...MACHINE_KEYS]) delete env[key];
    scrubStackEnv(env);
    const envAt = (i: number): NodeJS.ProcessEnv =>
    {
        const out: NodeJS.ProcessEnv = { ...env };
        for (const [k, v] of Object.entries((Array.isArray(extra) ? extra[i] : extra) || {})) { if (v === undefined) delete out[k]; else out[k] = v; }
        return out;
    };
    try
    {
        prepare(repo, work);
        const outs: string[] = [];
        const steps: Step[] = [];
        const codes: number[] = [];
        const errs: string[] = [];
        let code = 0;
        let err = '';
        const actions = [action].flat();
        const sourceAt = (i: number): string | null | undefined => (Array.isArray(source) ? source[i] : source);
        // A step's args may be a function of (repo, work) - a later step built from an earlier one's output.
        const perStep = Array.isArray(args) && (Array.isArray(args[0]) || typeof args[0] === 'function');
        const argsAt = (i: number): string[] => { const a = (perStep ? args[i] : args) as StepArgs; return typeof a === 'function' ? a(repo, work) : a; };
        for (const [i, act] of actions.entries())
        {
            const src = sourceAt(i);
            try
            {
                outs.push(execFileSync(process.execPath, [(Array.isArray(seed) ? seed[i] : seed) as string, act, '--selection', path.join(work, 'sel.txt'), ...(src ? ['--source', src] : []), ...((a: string[]) => (scopeDefault && act === 'install' && !a.includes('--scope') ? [...a, '--scope', scopeDefault] : a))(argsAt(i))],
                    { cwd: path.join(work, cwds[i] || 'repo'), env: envAt(i), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
                code = 0;
                err = '';
            }
            catch (e)
            {
                if (!failOk) throw e;
                const failure = e as ExecFailure;
                outs.push(String(failure.stdout || ''));
                code = failure.status ?? 1;
                err = String(failure.stderr || '');
            }
            codes.push(code);
            errs.push(err);
            steps.push(each(repo, steps.length));
        }
        const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
        return { calls, out: outs[outs.length - 1] as string, outs, steps, codes, errs, result: inspect(repo), code, err };
    }
    finally { fs.rmSync(work, { recursive: true, force: true }); }
}

// What /alfred-code:update runs in a project a seedRun installed (call it from `inspect`): this tree's installer
// `update --installed-only` with NO --selection file, in the same sandbox account and stub `claude`. The stack's
// ALFRED_CODE_* names are scrubbed FIRST, then `extra` (a route switch) is added - scrubbing after would drop it.
// Returns the run's stdout.
export function updateInstalled(repo: string, { env: extra = {}, source = ROOT, seed = SEED, args = [] }: { env?: EnvOverrides; source?: string; seed?: string; args?: string[] } = {}): string
{
    const work = path.dirname(repo);
    const env = { ...scrubStackEnv({ ...process.env }), HOME: work, CLAUDE_CONFIG_DIR: path.join(work, 'acct'),
        PATH: path.join(work, 'bin') + path.delimiter + process.env.PATH, CLAUDE_STUB_LOG: path.join(work, 'claude-calls.log'),
        CLAUDE_STUB_PLUGINS: path.join(work, 'plugins.json'), ...extra };
    return execFileSync(process.execPath, [seed, 'update', '--installed-only', '--source', source, ...args], { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
}
