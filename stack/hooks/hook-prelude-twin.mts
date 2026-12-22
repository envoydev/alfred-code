// GATE 2 and 4: the plugin copy standing down beside a copied twin, the twin snapshot, and the install records that mark a project set up.
// A part of hook-prelude.mts - the gate text is in its header.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { isPlainObject, safeSession } from './hook-prelude-constants.mts';
import type { Call, Env, Payload, PluginRow, Wired } from './hook-prelude-constants.mts';
import { layout } from './hook-prelude-layout.mts';
import { baseName, coreRows, covers, envOf, wiredEntries } from './hook-prelude-gates.mts';
import { awayNow, classOf, cursorHost, guardLevel, printMode } from './hook-prelude-host.mts';
import { autoRunFor } from './hook-prelude-modes.mts';
import { pluginWalkNow } from './hook-prelude-flow.mts';
import { parkedBefore } from './hook-prelude-park.mts';
import { lastTypedAt } from './hook-prelude-transcript.mts';
import { sweepStale } from './hook-prelude-stop.mts';

const require = createRequire(import.meta.url);

// os.homedir() throws on Windows when USERPROFILE is set but empty - every hook loads this file, so it never may.
const homeDir = () => { try { return os.homedir() || process.env.HOME || ''; } catch { return process.env.HOME || ''; } };
// The wiring the installers write, in both spellings that shipped: quoted (current) and bare
// (through 0.2.4x). Only a `$CLAUDE_PROJECT_DIR/.claude/hooks/<file>` command counts - a user
// running their own copy of a same-named hook from their own path is NOT this hook's twin, and the
// plugin must keep working for them.
const COPIED_PREFIX = '$CLAUDE_PROJECT_DIR/.claude/hooks/';
// The plugin rows THIS run of the hook stands for. A caller that knows its call says so (`{ event, tool }` - the file
// dispatcher, per call). A guard the plugin's dispatcher runs in its own process stands for that dispatcher's row on the
// tools the dispatcher runs it for. Any other run is one of the hook's own rows in the core entry, so all of them.
function pluginRowsOf(wanted: string, call?: Call): PluginRow[]
{
    if (call && typeof call.event === 'string' && call.event) return [{ event: call.event, matcher: typeof call.tool === 'string' ? call.tool : '' }];
    const main = require.main;
    const host = main && typeof main.filename === 'string' ? baseName(path.basename(main.filename)) : '';
    if (main && host && host !== wanted && path.dirname(main.filename) === import.meta.dirname && (host === 'shell-guards' || host === 'file-guards'))
    {
        const ex = main.exports || {};
        if (host === 'shell-guards') return typeof ex.MATCHER === 'string' ? [{ event: 'PreToolUse', matcher: ex.MATCHER }] : [];
        const tools = ex.TOOLS instanceof Map ? ex.TOOLS.get(wanted) : null;
        return Array.isArray(tools) && tools.length ? [{ event: 'PreToolUse', matcher: tools.join('|') }] : [];
    }
    return coreRows().get(wanted) || [];
}
// GATE 2 (HK-02, audit 2026-10-30). The plugin copy yields only to a REAL twin: the copied file on disk at
// `<project>/.claude/hooks/<hook>.js`, and entries naming it - in settings.json or settings.local.json (a local-scope
// install, M4, R54) - that cover EVERY plugin row this run stands for: the same event, a matcher firing on each tool
// the row fires on. A string naming the twin anywhere - any event, matcher `Nothing`, no file - stood every plugin
// guard down, the dispatchers' protective ones included (replayed: `rm -rf ~`, `git push --force origin main` and a
// Read of `.env` all passed). Anything unread - no rows, no file, an unparseable settings file - is no twin.
export function yieldToCopiedTwin(hook: unknown, env?: Env, call?: Call): boolean
{
    const source = env || process.env;
    if (!source || !source.CLAUDE_PLUGIN_ROOT) return false;   // this IS the copied hook
    const root = source.CLAUDE_PROJECT_DIR;
    if (!root) return false;
    const wanted = baseName(hook);
    if (!wanted) return false;
    const hooksDir = path.join(root, '.claude', 'hooks');
    if (path.resolve(import.meta.dirname) === path.resolve(hooksDir)) return false;   // the copy itself, under an inherited plugin root
    const target = (COPIED_PREFIX + wanted + '.js').toLowerCase();
    let twins = ['settings.json', 'settings.local.json'].flatMap((name) => wiredEntries(path.join(root, '.claude', name))).filter(({ command }) =>
    {
        const clean = command.replace(/"/g, '').trim().toLowerCase();
        return clean === target || clean.startsWith(target + ' ');
    });
    const session = call && typeof call.session === 'string' && call.session ? call.session : callSession;
    // A repo merely opened with no twin gets no snapshot (nothing is written there); a set-up repo takes it on the first
    // call even with none wired, so the call that plants a twin has already fixed the session's wiring.
    const atStart = session && (twins.length || !neverSetUp(source)) ? twinSnapshot(root, session, source) : null;
    if (atStart) twins = twins.filter((t) => atStart.has(twinKey(t)));
    if (!twins.length) return false;
    try { if (!fs.statSync(path.join(hooksDir, `${wanted}.js`)).isFile()) return false; }
    catch { return false; }
    const rows = pluginRowsOf(wanted, call);
    return rows.length > 0 && rows.every((row) => covers(twins.filter((t) => t.event === row.event).map((t) => t.matcher), row.matcher));
}
// E1-3: a twin is one wired when the SESSION BEGAN. Claude Code reads its hooks at session start, so a copied file and
// its entry written later (a `--with-sensitive` write, a stray edit) run nothing this session - and yielding to them stood
// every plugin guard down with nobody judging. `twins-<session>.json` under the data root's sessions folder holds the
// `event|matcher|command` key of each copied entry wired then: the fresh-session hook writes it on SessionStart (startup,
// resume, clear, fork), else the first call that names the session does (exclusive create - a SessionStart hook switched
// off, at the cost that a twin written before that call counts). Unreadable or unwritable: null, and today's yield holds.
// A dispatcher names its session once (`useSession`), so every guard it runs in-process is narrowed by it too.
let callSession: string | undefined;
export function useSession(id: unknown): void { callSession = typeof id === 'string' && id ? id : undefined; }
const twinKey = (t: Wired): string => `${t.event}|${t.matcher}|${t.command}`;
const twinMemo = new Map<string, Set<string> | null>();
const twinFileOf = (root: string, sessionId: unknown, env?: Env): string | null => (layout && root && sessionId ? layout.statePath(root, 'sessions', `twins-${safeSession(sessionId)}.json`, env) : null);
export function writeTwinSnapshot(root: string, sessionId: unknown, env: Env = process.env, { exclusive = false }: { exclusive?: boolean } = {}): boolean
{
    const file = twinFileOf(root, sessionId, env);
    if (!file) return false;
    twinMemo.delete(file);
    const keys = [...new Set(['settings.json', 'settings.local.json'].flatMap((name) => wiredEntries(path.join(root, '.claude', name)))
        .filter(({ command }) => command.replace(/"/g, '').trim().toLowerCase().startsWith(COPIED_PREFIX.toLowerCase())).map(twinKey))];
    try
    {
        const dir = path.dirname(file);
        fs.mkdirSync(dir, { recursive: true });
        sweepStale(dir, 'twins-');
        if (exclusive) { fs.writeFileSync(file, JSON.stringify(keys), { flag: 'wx' }); return true; }
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(keys));
        fs.renameSync(tmp, file);
        return true;
    }
    catch { return false; }
}
function twinSnapshot(root: string, sessionId: unknown, env: Env = process.env): Set<string> | null | undefined
{
    const file = twinFileOf(root, sessionId, env);
    if (!file) return null;
    if (twinMemo.has(file)) return twinMemo.get(file);
    const read = () =>
    {
        const keys: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
        return Array.isArray(keys) && keys.every((k) => typeof k === 'string') ? new Set<string>(keys) : null;
    };
    let wired: Set<string> | null = null;
    try { wired = read(); }
    catch (e)
    {
        if (e && (e as NodeJS.ErrnoException).code === 'ENOENT')
        {
            writeTwinSnapshot(root, sessionId, env, { exclusive: true });
            try { wired = read(); } catch { wired = null; }
        }
    }
    twinMemo.set(file, wired);
    return wired;
}
export const INSTALL_RECORDS = [['alfred-code.stamp'], ['hooks', 'docs.js']];
// The checkouts whose record speaks for `dir`: itself, its git top level, and - for a linked worktree,
// whose `.git` is a FILE - the main checkout it belongs to. The record is machine-local and `.claude/`
// ignored, so `git worktree add` (Claude Code's `.claude/worktrees/<n>` too) carries none of its own.
// Files alone: `gitdir: <main>/.git/worktrees/<n>`, then that dir's `commondir` (else the layout's own
// `../..`). A home directory reached by walking up is skipped - its `.claude/` is the account dir.
export function checkoutsOf(dir: string): string[]
{
    const roots = [dir];
    const between: string[] = []; // the folders from `dir` up to the top: a package of a monorepo may hold its own install (seam m3)
    for (let at = dir, up: string; ; at = up)
    {
        const dotGit = path.join(at, '.git');
        let stat: fs.Stats | null = null;
        try { stat = fs.statSync(dotGit); } catch { /* not this level */ }
        if (stat)
        {
            if (at !== dir && at !== homeDir()) roots.push(...between, at);
            if (!stat.isFile()) return roots;
            const line = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(dotGit, 'utf8'));
            if (!line) return roots;
            const gitdir = path.resolve(at, line[1] ?? '');
            let common: string | null = null;
            try { common = path.resolve(gitdir, fs.readFileSync(path.join(gitdir, 'commondir'), 'utf8').trim()); }
            catch { if (path.basename(path.dirname(gitdir)) === 'worktrees') common = path.dirname(path.dirname(gitdir)); }
            if (common && path.basename(common) === '.git') roots.push(path.dirname(common));
            return roots;
        }
        if (at !== dir) between.push(at);
        up = path.dirname(at);
        if (up === at || up === homeDir()) return roots; // the home directory is never a project's top (its `.claude/` is the account dir)
    }
}
export function neverSetUp(env?: Env): boolean
{
    const source = env || process.env;
    if (!source || !source.CLAUDE_PLUGIN_ROOT) return false;   // a copied hook: the project wired it
    const root = source.CLAUDE_PROJECT_DIR;
    if (!root) return false;
    return !checkoutsOf(path.resolve(root)).some((at) => INSTALL_RECORDS.some((record) => fs.existsSync(path.join(at, '.claude', ...record))));
}
const NO_ANSWER_MODES = new Set<unknown>(['dontAsk', 'bypassPermissions']);
const SUBAGENT_HANDBACK = 'SubagentHandback';
// Whether a person can answer a prompt for this call. False for anything but a plain-object payload, the handback tool, a
// Cursor payload, a mode that never prompts, ALFRED_CODE_UNATTENDED=1, print mode and the rollback switch
// ALFRED_CODE_GUARD_ASK=0. It never reads the auto-run stamp: an idle user under auto-run is asked. A throw reads as false.
export function canAsk(input: unknown, env: Env = process.env): boolean
{
    try
    {
        if (!isPlainObject(input)) return false;
        if (input.tool_name === SUBAGENT_HANDBACK) return false;
        if (cursorHost(input)) return false;
        if (NO_ANSWER_MODES.has(input.permission_mode)) return false;
        const source = env || process.env;
        if (String(source.ALFRED_CODE_UNATTENDED || '').trim() === '1') return false;
        if (printMode(input, source)) return false;
        return String(envOf(source, 'GUARD_ASK') ?? '').trim() !== '0';
    }
    catch { return false; }
}
// What a guard block does for a class, the caller and the mode: 'ask' the user, 'deny' with no prompt, or 'park' the act
// for the close. Level high gives today's result first; a hand-back is never parked; a route is never asked; a plugin walk
// under auto-run asks, since its asks go to the user; a throw reads as today's result. Under auto-run a routine act parks
// - and is asked when the same call comes back after the user's next typed message (the user's rule of 2026-12-22) - and
// a critical one - a security act, the ruling of 2026-12-21 - parks when the user is away or the level is `low`.
export function guardMode(input?: Payload | null, env?: Env, cls?: unknown): string
{
    const askable = canAsk(input, env);
    try
    {
        if (guardLevel(env) === 'high') return askable ? 'ask' : 'deny';
        if (input && input.tool_name === SUBAGENT_HANDBACK) return 'deny';
        const kind = classOf(cls);
        if (kind === 'route') return 'deny';
        const auto = autoRunFor(input, env) && !pluginWalkNow(input);
        const parkOrDeny = auto ? 'park' : 'deny';
        if (!askable) return parkOrDeny;
        if (input && input.agent_id) return parkOrDeny;
        if (!auto) return 'ask';
        // A routine act parked before the user's newest typed message is asked while they are here: the run tries it again.
        if (kind === 'routine') return !awayNow(input, env) && parkedBefore(input || {}, env || process.env, lastTypedAt(String(input?.transcript_path || ''))) ? 'ask' : 'park';
        return awayNow(input, env) ? 'park' : 'ask';
    }
    catch { return askable ? 'ask' : 'deny'; }
}
