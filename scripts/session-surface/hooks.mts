import { spawnSync } from 'node:child_process';
import type { SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { scrubbed, strayRoots, strayWrites } from '../hook-env-scrub.mts';
import { spawnCommand } from '../install/runtime.mts';
import type { Account, Json, Layer, SurfaceOptions } from './inventory.mts';

// Where hooks come from (a settings layer or a plugin), and one hook as the map lists it.
export interface HookSource { owner: string; label: string; map: Json; pluginRoot?: string | undefined; pluginData?: string | undefined }
export interface Hook
{
    event: string; matcher: Json; owner: string; label: string; type: string; command: string; args: string[] | null; timeout: Json;
    script: string; pluginRoot: string | undefined; pluginData: string | undefined;
}
interface HookContext { tmp: string; env: NodeJS.ProcessEnv; projectRoot: string; base: Record<string, string>; model: string | undefined }
// What one hook run answered: skipped, timed out, or its status, time, injected text and decision.
type HookRun =
    | { skipped: `type ${string} - not run`; timedOut?: undefined }
    | { skipped?: undefined; timedOut: true; ms: number; seconds: number }
    | { skipped?: undefined; timedOut?: undefined; status: number | null; ms: number; context: string; decision: string };
interface Snapshot { project: Map<string, string>; account: Map<string, string> }
export interface Writes { project: string[]; stray: string[] }

const HOOK_TIMEOUT_CAP = 30;   // seconds - a probe never waits out the 600-second default of an untimed hook

// Events whose matcher is silently ignored - they fire on every occurrence (code.claude.com/docs/en/hooks, the matcher
// table, read 2026-10-16).
const NO_MATCHER = new Set(['UserPromptSubmit', 'PostToolBatch', 'Stop', 'TeammateIdle', 'TaskCreated', 'TaskCompleted', 'WorktreeCreate', 'WorktreeRemove', 'MessageDisplay', 'CwdChanged']);

// The docs' three rules (hooks, the matcher table): `*`, empty or none match all; only letters, digits, `_`, `-`,
// spaces, `,` and `|` is an exact name or a list split on `|` or `,`; anything else is an UNANCHORED regex. An event
// with no matcher support ignores the field. FileChanged and StopFailure take a narrower exact set - letters, digits,
// `_` and `|`, split on `|` alone - so a `-`, a space or a `,` keeps their matcher a regex (hooks page, re-read
// 2026-11-19).
const NARROW_MATCHER = new Set(['FileChanged', 'StopFailure']);
export function matches(matcher: Json, value: string, event = ''): boolean
{
    if (NO_MATCHER.has(event) || matcher === undefined || matcher === null || matcher === '' || matcher === '*') return true;
    const m = String(matcher);
    const narrow = NARROW_MATCHER.has(event);
    if (narrow ? /^[A-Za-z0-9_|]+$/.test(m) : /^[A-Za-z0-9_\- ,|]+$/.test(m)) return m.split(narrow ? /\|/ : /[|,]/).map((x) => x.trim()).includes(value);
    try { return new RegExp(m).test(value); } catch { return false; }
}

export function collectHooks(sources: readonly HookSource[]): Hook[]
{
    const out: Hook[] = [];
    for (const { owner, label, map, pluginRoot, pluginData } of sources)
        for (const [event, groups] of Object.entries(map || {}))
            for (const g of Array.isArray(groups) ? groups : [])
                for (const h of (g && Array.isArray(g.hooks) ? g.hooks : []))
                {
                    const args = Array.isArray(h.args) ? h.args.map(String) : null;
                    const script = /([^/\\"'\s]+\.(?:js|mjs|cjs|sh|ps1|py))/.exec([h.command || '', ...(args || [])].join(' '));
                    out.push({ event, matcher: g.matcher, owner, label, type: h.type || 'command', command: h.command || '', args,
                        timeout: h.timeout, script: script ? (script[1] ?? '') : (h.type || 'command'), pluginRoot, pluginData });
                }
    return out;
}

export function runHook(hook: Hook, payload: Record<string, unknown>, ctx: HookContext): HookRun
{
    if (hook.type !== 'command') return { skipped: `type ${hook.type} - not run` };
    const env = { ...ctx.env };
    if (hook.pluginRoot) { env.CLAUDE_PLUGIN_ROOT = hook.pluginRoot; env.CLAUDE_PLUGIN_DATA = hook.pluginData; }
    const fill = (s: unknown): string => String(s)
        .replace(/\$\{CLAUDE_PLUGIN_ROOT\}/g, hook.pluginRoot || '')
        .replace(/\$\{CLAUDE_PLUGIN_DATA\}/g, hook.pluginData || '')
        .replace(/\$\{?CLAUDE_PROJECT_DIR\}?/g, ctx.projectRoot);
    const command = fill(hook.command);
    const seconds = Math.min(Number(hook.timeout) || 600, HOOK_TIMEOUT_CAP);
    const started = Date.now();
    // A plain `node "<script>" [args]` line - every hook the stack ships - starts node itself: on Windows a timeout kills
    // only the shell, and the node child it started holds the pipes open until it ends on its own (the gate's Windows leg,
    // 2026-10-16). Any other line is a shell line, through the one spawn route (M6) - bash on Windows, where no sh is.
    const opts: SpawnSyncOptionsWithStringEncoding = { cwd: ctx.projectRoot, env, input: JSON.stringify(payload), encoding: 'utf8', timeout: seconds * 1000 };
    const plain = /^node\s+("[^"]+"|\S+)((?:\s+(?:"[^"]*"|\S+))*)\s*$/.exec(command.trim());
    const argv = plain && !/[|&;<>$`]/.test(command) ? [...command.trim().slice(4).matchAll(/"([^"]*)"|(\S+)/g)].map((m) => (m[1] === undefined ? m[2] : m[1]) ?? '') : null;
    // Exec form (`args` set) spawns its command directly with the args as the vector, no shell (code.claude.com/docs/en/hooks,
    // 'Exec form and shell form') - `node` is this node, any other command goes through the one spawn route (M6).
    const exec = Array.isArray(hook.args) ? hook.args.map(fill) : null;
    const r = exec && command === 'node' ? spawnSync(process.execPath, exec, opts)
        : exec ? spawnCommand(command, exec, opts)
            : argv ? spawnSync(process.execPath, argv, opts) : spawnCommand(process.platform === 'win32' ? 'bash' : 'sh', ['-c', command], opts);
    const ms = Date.now() - started;
    if (r.error && (r.error as NodeJS.ErrnoException).code === 'ETIMEDOUT') return { timedOut: true, ms, seconds };
    const stdout = String(r.stdout || '').trim();
    let context = '';
    let decision = '';
    try
    {
        const j = JSON.parse(stdout);
        const spec = j.hookSpecificOutput || {};
        context = [spec.additionalContext, j.systemMessage].filter(Boolean).join('\n');
        decision = spec.permissionDecision || j.decision || '';
    }
    catch { context = stdout; }
    if (r.status === 2) { decision = decision || 'block'; context = [context, String(r.stderr || '').trim()].filter(Boolean).join('\n'); }
    return { status: r.status, ms, context, decision };
}

// The probe's session: one id across every event, so state a hook keeps per session carries across like a real one.
export function probeContext(projectRoot: string, account: Account, layers: readonly Layer[], options: SurfaceOptions): HookContext
{
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'session-surface-')));
    const settingsEnv = Object.assign({}, ...layers.map((l) => (l.value && l.value.env) || {}));
    const env: NodeJS.ProcessEnv = { ...scrubbed(process.env), ...settingsEnv, CLAUDE_PROJECT_DIR: projectRoot, TMPDIR: tmp, TEMP: tmp, TMP: tmp };
    if (options.configDir) env.CLAUDE_CONFIG_DIR = account.dir;
    const transcript = path.join(tmp, 'transcript.jsonl');
    fs.writeFileSync(transcript, '');
    const base = { session_id: `surface-${process.pid}`, cwd: projectRoot, transcript_path: transcript, permission_mode: 'default' };
    return { tmp, env, projectRoot, base, model: options.model };
}

// What the probe wrote: every file under the project and the account dir (its caches and transcripts aside) is
// snapshotted before the first hook and compared after the last, so a file the fixture wrote a moment earlier never
// reads as the probe's. A write outside the project fails the run; one inside is listed, as a session would leave it.
export const ACCOUNT_SKIP = ['projects', path.join('plugins', 'cache'), path.join('plugins', 'marketplaces'), 'backups', 'statsig', 'todos', 'shell-snapshots'];
export function snapshot(root: string, skip: string[] = []): Map<string, string>
{
    const out = new Map<string, string>();
    const walk = (dir: string, depth: number): void =>
    {
        if (depth > 8) return;
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries)
        {
            const p = path.join(dir, e.name);
            if (skip.includes(path.relative(root, p))) continue;
            if (e.isDirectory()) walk(p, depth + 1);
            else { try { const st = fs.statSync(p); out.set(p, `${st.mtimeMs}:${st.size}`); } catch { /* gone */ } }
        }
    };
    walk(root, 0);
    return out;
}
const changed = (before: Map<string, string>, after: Map<string, string>): string[] => [...after].filter(([p, sig]) => before.get(p) !== sig).map(([p]) => p);

export function probeWrites(before: Snapshot, projectRoot: string, account: Account, tmp: string, since: number): Writes
{
    const inProject = (p: string): boolean => !path.relative(projectRoot, p).startsWith('..');
    const project = changed(before.project, snapshot(projectRoot, ['.git'])).map((p) => path.relative(projectRoot, p));
    // The docs roots a hook falls back to when it mis-resolves the project - the suites' stray roots and the probe's
    // own temp dir's - are watched by time: none of them exists before a probe.
    const fallback = [...strayRoots(), ...['.alfred', '.claude'].map((d) => path.join(tmp, d, 'docs'))];
    const stray = [...changed(before.account, snapshot(account.dir, ACCOUNT_SKIP)), ...strayWrites(since, fallback)].filter((p) => !inProject(p));
    return { project: [...new Set(project)].sort(), stray: [...new Set(stray)].sort() };
}
