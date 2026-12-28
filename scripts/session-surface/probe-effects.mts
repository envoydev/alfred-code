// The probe of `--run-hooks`: each command hook run once on a synthetic payload, and what the runs wrote.
import { spawnSync } from 'node:child_process';
import type { SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isInside } from '../core/paths.mts';
import { scrubbed, strayRoots, strayWrites } from '../hook-env-scrub.mts';
import { spawnCommand } from '../install/runtime.mts';
import type { CommandResult } from '../install/runtime-types.mts';
import { ACCOUNT_SKIP, DOCS_ROOTS, HOOK_TIMEOUT_CAP, HOOK_TIMEOUT_DEFAULT, PROJECT_SKIP, SNAPSHOT_DEPTH } from './constants.mts';
import { answerOf, matches, startOf } from './hooks.mts';
import type { Account, Flag, Hook, HookContext, HookRun, HookStart, Injection, Install, ProbeRun, Row, Snapshot, SurfaceOptions, Writes } from './types.mts';

function start(how: HookStart, opts: SpawnSyncOptionsWithStringEncoding): CommandResult<string>
{
    if (how.how === 'node') return spawnSync(process.execPath, how.args, opts);
    // Any other command goes through the one spawn route (M6) - bash on Windows, where no sh is.
    if (how.how === 'command') return spawnCommand(how.command, how.args, opts);
    return spawnCommand(process.platform === 'win32' ? 'bash' : 'sh', ['-c', how.command], opts);
}

function runHook(hook: Hook, payload: Record<string, unknown>, ctx: HookContext): HookRun
{
    if (hook.type !== 'command') return { skipped: `type ${hook.type} - not run` };
    const env = { ...ctx.env };
    if (hook.pluginRoot) { env.CLAUDE_PLUGIN_ROOT = hook.pluginRoot; env.CLAUDE_PLUGIN_DATA = hook.pluginData; }
    const seconds = Math.min(Number(hook.timeout) || HOOK_TIMEOUT_DEFAULT, HOOK_TIMEOUT_CAP);
    const started = Date.now();
    const run = start(startOf(hook, ctx.projectRoot), { cwd: ctx.projectRoot, env, input: JSON.stringify(payload), encoding: 'utf8', timeout: seconds * 1000 });
    const ms = Date.now() - started;
    if (run.error && 'code' in run.error && run.error.code === 'ETIMEDOUT') return { timedOut: true, ms, seconds };
    return { status: run.status, ms, ...answerOf(String(run.stdout || '').trim(), String(run.stderr || '').trim(), run.status) };
}

// The probe's session: one id across every event, so state a hook keeps per session carries across like a real one.
function probeContext({ projectRoot, account, layers }: Install, options: SurfaceOptions): HookContext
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

// Every file below a folder with its time and size; the depth cap ends it, and a linked folder is not entered.
function snapshot(root: string, skip: string[] = []): Map<string, string>
{
    const out = new Map<string, string>();
    const walk = (dir: string, depth: number): void =>
    {
        if (depth > SNAPSHOT_DEPTH) return;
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

function probeWrites(before: Snapshot, projectRoot: string, account: Account, tmp: string, since: number): Writes
{
    const project = changed(before.project, snapshot(projectRoot, PROJECT_SKIP)).map((p) => path.relative(projectRoot, p));
    // The docs roots a hook falls back to when it mis-resolves the project - the suites' stray roots and the probe's
    // own temp dir's - are watched by time: none of them exists before a probe.
    const fallback = [...strayRoots(), ...DOCS_ROOTS.map((d) => path.join(tmp, d, 'docs'))];
    const stray = [...changed(before.account, snapshot(account.dir, ACCOUNT_SKIP)), ...strayWrites(since, fallback)].filter((p) => !isInside(projectRoot, p));
    return { project: [...new Set(project)].sort(), stray: [...new Set(stray)].sort() };
}

/**
 * Runs the hooks of an install as a session would meet them. Every file under the project and the account dir (its caches
 * and transcripts aside) is snapshotted before the first hook and compared after the last, so a file the fixture wrote a
 * moment earlier never reads as the probe's. A write outside the project fails the run; one inside is listed, as a session would leave it.
 * @param install - The install.
 * @param hooks - Its hooks.
 * @param runsOf - Gives the runs to make, for the session's model.
 * @param options - The model, and the account folder a hook is told of.
 * @returns A row per answer, a flag per timeout, the injected texts, the writes and the hooks that ran.
 */
export function probe(install: Install, hooks: readonly Hook[], runsOf: (model: string | undefined) => ProbeRun[], options: SurfaceOptions): { rows: Row[]; flags: Flag[]; injections: Injection[]; writes: Writes; ran: Set<Hook> }
{
    const { projectRoot, account } = install;
    const out: { rows: Row[]; flags: Flag[]; injections: Injection[] } = { rows: [], flags: [], injections: [] };
    const ran = new Set<Hook>();
    const ctx = probeContext(install, options);
    const since = Date.now();
    const before = { project: snapshot(projectRoot, PROJECT_SKIP), account: snapshot(account.dir, ACCOUNT_SKIP) };
    let writes: Writes;
    try
    {
        for (const run of runsOf(ctx.model))
            for (const hook of hooks.filter((h) => h.event === run.event && matches(h.matcher, run.value, run.event)))
            {
                ran.add(hook);
                const answer = runHook(hook, { ...ctx.base, hook_event_name: run.event, ...run.payload }, ctx);
                const where = `${run.event}${run.value ? `:${run.value}` : ''}${run.label ? ` '${run.label}'` : ''}`;
                const row = { loadPoint: run.point, owner: hook.owner, source: hook.script };
                if (answer.skipped) { out.rows.push({ ...row, chars: 0, note: `${where} - ${answer.skipped}` }); continue; }
                if (answer.timedOut) { out.flags.push({ kind: 'hook-timeout', detail: `${hook.owner} ${hook.script} on ${where} ran past ${answer.seconds}s` }); continue; }
                out.rows.push({ ...row, chars: answer.context.length, note: `${where} - exit ${answer.status}, ${answer.ms}ms${answer.decision ? `, ${answer.decision}` : ''}`, hook: true, run: where });
                if (answer.context) out.injections.push({ path: `hook:${hook.owner}:${hook.script}:${run.event}`, text: answer.context });
            }
    }
    finally
    {
        writes = probeWrites(before, projectRoot, account, ctx.tmp, since);
        fs.rmSync(ctx.tmp, { recursive: true, force: true });
    }
    return { ...out, writes, ran };
}
