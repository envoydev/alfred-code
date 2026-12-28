// What the stamp says of an install: its route, its first-run mark, its checkout and its state.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { stampFile } from './brand.mts';
import { parseJson } from './json-file.mts';
import type { Manifest } from './manifest-types.mts';
import { DEFAULT_SCOPE, INIT_LINE, INIT_PENDING, INSTALL_SCOPES, LEGACY_NAMES, LEGACY_SIGNS, STACK_ENV_KEY } from './stamp-constants.mts';
import { stampText } from './stamp-text.mts';
import type { StackNamesShape } from './stamp-types.mts';
import { readStampScope } from './stamp-read.mts';

const require = createRequire(import.meta.url);

// NM1 (fix round 3): the full stamp - including this same `hooks-route:` line - is only written once,
// at the very END of a run, after installHooksAndRules has already pruned the OTHER route's copies.
// A run that dies in between (the process killed, a later fail-soft step's uncaught error) leaves the
// route line at whatever the PREVIOUS run wrote, while the files on disk already reflect the NEW
// route - so a copy-route None afterward is read from a folder the interrupted plugin-route run just
// emptied, and every hook goes off. This targeted, best-effort patch of the line ALONE - never the
// whole stamp, whose other fields (picks, library hashes) are not known yet this early - runs BEFORE
// that prune, so an interruption anywhere after it still leaves the route line in sync with the
// prune that is about to happen (or has already happened): a later full writeStamp overwrites it the
// normal way when the run completes cleanly. A run with no stamp yet (a fresh install) has nothing to
// patch - and nothing a prune could make stale either, since there is no PREVIOUS route recorded.
export function markHooksRoute(file: string, route: string)
{
    if (!file) return false;
    let text;
    try { text = fs.readFileSync(file, 'utf8'); } catch { return false; }
    const line = `hooks-route: ${route}`;
    const next = /^hooks-route: .*$/m.test(text) ? text.replace(/^hooks-route: .*$/m, line)
        : /^shipped-hooks: .*$/m.test(text) ? text.replace(/^(shipped-hooks: .*)$/m, `$1\n${line}`)
            : `${text.replace(/\n+$/, '')}\n${line}\n`;
    if (next === text) return true;
    try { fs.writeFileSync(file, next); return true; } catch { return false; }
}

// --- initialised (Task 18a I1) -------------------------------------------------------------------
export const isoSeconds = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, 'Z');

// The raw value of the stamp's `initialised:` line, or null (no stamp, or one from before the line).
export function readInitialised(file: string | null)
{
    const text = stampText(file);
    if (text === null) return null;
    const m = INIT_LINE.exec(text);
    return m ? (m[1] ?? '').trim() || null : null;
}

const isInitialised = (value: unknown) => Boolean(value) && value !== INIT_PENDING;

// What this run's stamp records: the line carried, else `pending`.
export function initialisedValue({ claudeDir }: { claudeDir: string })
{
    const { read } = stampFile(claudeDir);
    return (read && readInitialised(read)) || INIT_PENDING;
}

// The account dir - the installer's own rule (alfred-code-command.mts): CLAUDE_CONFIG_DIR, else ~/.claude.
export const accountDir = (env = process.env) => env.CLAUDE_CONFIG_DIR
    || path.join(env.HOME || env.USERPROFILE || os.homedir(), '.claude');

// The checkout that holds this directory's install record - the prelude's own record list over the
// prelude's own checkouts (the dir, its git top level, a worktree's main checkout), so the router and
// the hooks' GATE 4 can never disagree about WHETHER a tree is set up (R90 N2) - or null.
export function recordCheckout(projectRoot: string)
{
    const { INSTALL_RECORDS, checkoutsOf } = require(path.join(import.meta.dirname, '..', '..', 'stack', 'hooks', 'hook-prelude.mts')) as typeof import('../../stack/hooks/hook-prelude.mts');
    const holds = (at: string) => INSTALL_RECORDS.some((record: string[]) => fs.existsSync(path.join(at, '.claude', ...record)));
    const roots = checkoutsOf(path.resolve(projectRoot));
    return { roots, at: roots.find(holds) || null };
}

// The dir, the folders up to its git top level (a monorepo package may hold its own install record - the same folders
// `checkoutsOf` gives the hooks, seam delta 2) and the top, last - the trees a run started here reads and writes. A
// worktree's main checkout is not among them: every installer layer, the preflight and library-check read the tree
// the run is in.
function ownCheckouts(projectRoot: string)
{
    const dir = path.resolve(projectRoot);
    const between = [];
    for (let at = dir; ; )
    {
        if (fs.existsSync(path.join(at, '.git'))) return at === dir ? [dir] : [dir, ...between, at];
        const up = path.dirname(at);
        if (up === at) return [dir];
        if (at !== dir) between.push(at);
        at = up;
    }
}

// R95 (Task 18b fix round 1): the main checkout of a git worktree whose OWN tree holds no install
// record while the main checkout does - or null. The hooks count such a worktree set up (the main
// checkout's record), but no command can act on it from here: every reader after a command's gate
// reads the worktree's own `.claude`, which is empty, so update named setup and setup named update
// (measured). The commands stop on it instead, naming the checkout to run them from.
export function worktreeMain(projectRoot: string)
{
    const { at } = recordCheckout(projectRoot);
    return at && !ownCheckouts(projectRoot).includes(at) ? at : null;
}

// Task 3 (2.1.0): a legacy COPY-route install that never wrote a stamp and copied no `hooks/docs.js` holds
// no install record, so the router read it `not-installed` - setup took the fresh ladder and update sent
// it back to setup. Its signatures, each an independent hit: (a) the stack's hook files in `.claude/hooks`,
// (b) a stack env key (either prefix) in settings.json or settings.local.json, (c) three or more skill,
// seat or rule names the stack ever shipped - the catalog, a renamed item's old name, a retired one. TWO
// hits claim the tree; one never does - skills alone are the project's own as often as the stack's. The
// hooks' record list is NOT extended, so they stay down until the update writes the stamp. `manifest`
// defaults to this tree's own; an unreadable one claims nothing. M3: a name counts only when a project could
// not plausibly have it of its own (manifest.mts stackOwnName) - `typescript`, `npm`, `markdown-docs` are a
// project's as often as the stack's, and a tree an uninstall left (a changed env key kept) beside them is no
// install to take over.
export function legacySignature(root: string, { manifest }: { manifest?: Manifest | undefined } = {})
{
    let names: StackNamesShape;
    let own: (kind: 'skills' | 'agents' | 'rules' | 'hooks') => (n: string) => boolean;
    try
    {
        const layer = require('./manifest.mts') as typeof import('./manifest.mts');
        names = layer.stackNames(manifest || layer.loadManifest(path.join(import.meta.dirname, '..', '..')));
        own = (kind) => (n) => layer.stackOwnName(names, kind, n);
    }
    catch { return false; }
    const claudeDir = path.join(root, '.claude');
    const list = (dir: string, test: (d: import('node:fs').Dirent) => boolean) => { try { return fs.readdirSync(path.join(claudeDir, dir), { withFileTypes: true }).filter(test).map((d) => d.name); } catch { return []; } };
    const hooks = list('hooks', (d) => d.isFile() && d.name.endsWith('.js')).some((f) => names.hooks.has(f.replace(/\.js$/, '')));
    const envKeys = ['settings.json', 'settings.local.json'].some((file) =>
    {
        try
        {
            const env = (parseJson(fs.readFileSync(path.join(claudeDir, file), 'utf8')) || {}).env;
            return Boolean(env) && typeof env === 'object' && !Array.isArray(env) && Object.keys(env).some((k) => STACK_ENV_KEY.test(k));
        }
        catch { return false; }
    });
    const items = list('skills', (d) => d.isDirectory() || d.isSymbolicLink()).filter(own('skills')).length
        + list('agents', (d) => (d.isFile() || d.isSymbolicLink()) && d.name.endsWith('.md')).map((f) => f.replace(/\.md$/, '')).filter(own('agents')).length
        + list('rules', (d) => d.isFile() && d.name.endsWith('.md')).map((f) => f.replace(/\.md$/, '')).filter(own('rules')).length;
    return [hooks, envKeys, items >= LEGACY_NAMES].filter(Boolean).length >= LEGACY_SIGNS;
}

// No install record in this directory's checkouts, and the legacy signature in the dir or its git top level
// - the trees a run started here installs into. The router, the preflight and the installer all ask this.
export function legacyUnstamped(projectRoot: string, { manifest }: { manifest?: Manifest | undefined } = {})
{
    if (recordCheckout(projectRoot).at) return false;
    return ownCheckouts(projectRoot).some((at) => legacySignature(at, { manifest }));
}

// The router's one read: not-installed | legacy-unstamped | worktree-of-installed | installed (never
// initialised) | initialised. The stamp is read in the checkout that holds the record.
// worktree-of-installed is R95 above - the CLI prints the main checkout's path after it.
// legacy-unstamped is the record-less copy-route install above, update's to take.
export function installState(projectRoot: string)
{
    const { at } = recordCheckout(projectRoot);
    if (!at) return legacyUnstamped(projectRoot) ? 'legacy-unstamped' : 'not-installed';
    if (worktreeMain(projectRoot)) return 'worktree-of-installed';
    const claudeDir = path.join(at, '.claude');
    return isInitialised(initialisedValue({ claudeDir })) ? 'initialised' : 'installed';
}

// M5 (Task 18b fix round 1): the scope the last install used, for a command to pass back to the
// installer - a `global` line as `user` (args.mts reads the flag the same way), and anything else -
// no stamp, no line, a hand-edited value - as `project`, the floor every scope always had. Read in the
// tree the command runs in, never a worktree's main checkout (R95 stops those before this read).
export function installScope(projectRoot: string)
{
    const own = ownCheckouts(projectRoot);
    const read = stampFile(path.join(own[own.length - 1] ?? path.resolve(projectRoot), '.claude')).read;
    const raw = read ? readStampScope(read).toLowerCase() : '';
    const scope = raw === 'global' ? 'user' : raw;
    return INSTALL_SCOPES.includes(scope) ? scope : DEFAULT_SCOPE;
}

// init's mark, in place: the line replaced, or added. No stamp, nothing written (false).
export function markInitialised(claudeDir: string, now: Date = new Date())
{
    const { read } = stampFile(claudeDir);
    if (!read) return false;
    let text;
    try { text = fs.readFileSync(read, 'utf8'); } catch { return false; }
    const line = `initialised: ${isoSeconds(now)}`;
    const next = INIT_LINE.test(text) ? text.replace(INIT_LINE, line) : `${text.replace(/\n+$/, '')}\n${line}\n`;
    try { fs.writeFileSync(read, next); return true; } catch { return false; }
}
