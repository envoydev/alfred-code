// The account instruction key (D5) and uninstall.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import * as rulesSession from '../../stack/hooks/rules-session-command.mts';
import type { WorkspaceRecord } from '../../stack/hooks/workspace-file.mts';
import { parseJson, formatOf, stringifyLike } from './json-file.mts';
import { replaceFile } from './replace-file.mts';
import * as stamp from './stamp-command.mts';
import { INSTRUCTION_IDS, INSTRUCTION_VALUE } from './workspace-constants.mts';
import { carryModes } from './workspace-modes.mts';
import type { Log, Env, AccountSettings } from './workspace-types.mts';
import { relPosix } from '../core/paths.mts';
import { addChild, setParent, setAbove, removeChild, workspaceOn, readWorkspace, writeWorkspace, realOf, realKey } from './workspace-record.mts';
import { chain, isStamped } from './workspace-chain.mts';
import { findParent } from './workspace-tree.mts';
import { keepOnLeave, copyIn } from './workspace-role-leave.mts';
import { keepRules } from './workspace-excludes.mts';
import { isPlainObject } from '../core/values.mts';
import { isDirectory, readTextOrEmpty } from '../core/disk-reads.mts';

// ------------------------------------------------------------------ D5, the account instruction key (spec 3)

// A CLAUDE.md on a child's path silences every AGENTS.md below it; Claude Code loads both only where the account says
// so. The key lives in the ACCOUNT settings.json (configDir), the project list in the account file (accountFile) - two
// paths that differ while CLAUDE_CONFIG_DIR is unset, so every function takes the pair.
export function accountPaths(env: Env = process.env): { configDir: string, accountFile: string }
{
    const home = os.homedir();
    return { configDir: env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), accountFile: path.join(env.CLAUDE_CONFIG_DIR || home, '.claude.json') };
}

// Workspace stage 4c: what keeps a rule from being sent here, one `rules:` line each - for the install run and status.
export function ruleNotes({ projectRoot, env = process.env }: { projectRoot: string, env?: Env }): string[]
{
    const r = rulesSession.rulesFor(projectRoot, env);
    const out = [...r.notes, ...rulesSession.parts(r.always, { limit: 1 }).unsent.map((u) => `not sent - ${u}`)];
    const files: [string, true?][] = [['.claude/settings.json'], ['.claude/settings.local.json'], [path.join(accountPaths(env).configDir, 'settings.json'), true]];
    const jsonOf = (f: string) => { try { return parseJson(fs.readFileSync(f, 'utf8')) || {}; } catch { return {}; } };
    const read = files.map(([f, abs]) => [f, jsonOf(abs ? f : path.join(projectRoot, f))]);
    const offList = [env.ALFRED_CODE_HOOKS_OFF, layout.hooksOffOf(projectRoot, { env }), ...read.map(([, d]) => d.env?.ALFRED_CODE_HOOKS_OFF)];
    if (offList.join(',').split(',').some((h) => /^rules-session(\.js)?$/i.test(h.trim())))
        out.push('rules-session is named in the off-list - it carries the project\'s rules and still runs; leave a rule out with ignore rule');
    for (const [f, d] of read) if (d.disableAllHooks === true) out.push(`disableAllHooks is true in ${f}`);
    return out.map((l) => `rules: ${l}`);
}

// The first CLAUDE.md, .claude/CLAUDE.md or CLAUDE.local.md in the project or a folder above it - the account dir's
// own CLAUDE.md is the user's memory, not a project file.
function claudeMdAbove(projectRoot: string, { env = process.env }: { env?: Env } = {}): string | null
{
    const account = realKey(accountPaths(env).configDir);
    let dir = realOf(projectRoot);
    for (;;)
    {
        for (const rel of ['CLAUDE.md', path.join('.claude', 'CLAUDE.md'), 'CLAUDE.local.md'])
        {
            const file = path.join(dir, rel);
            if (rel.startsWith('.claude') && realKey(path.join(dir, '.claude')) === account) continue;
            if (fs.existsSync(file)) return file;
        }
        const up = path.dirname(dir);
        if (up === dir) return null;
        dir = up;
    }
}

// The stamps of the projects the account file lists under `projects`, `except` left out - never a disk scan.
export function accountStamps({ accountFile, except }: { accountFile: string, except?: string } = ({} as { accountFile: string, except?: string })): { state: 'ok' | 'unreadable', stamps: string[] }
{
    let text;
    try { text = fs.readFileSync(accountFile, 'utf8'); }
    catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? { state: 'ok', stamps: [] } : { state: 'unreadable', stamps: [] }; }
    let data;
    try { data = parseJson(text); }
    catch { return { state: 'unreadable', stamps: [] }; }
    const projects = data && typeof data.projects === 'object' && data.projects && !Array.isArray(data.projects) ? Object.keys(data.projects) : [];
    const skip = except ? realKey(except) : null;
    const stamps: string[] = [];
    for (const root of projects)
    {
        if (skip && realKey(root) === skip) continue;
        const read = stamp.stampFiles({ projectRoot: root }).read;
        if (read && fs.existsSync(read) && !stamps.includes(read)) stamps.push(read);
    }
    return { state: 'ok', stamps };
}

const declinedIn = (file: string): boolean => stamp.readInstructionsBoth(file) === 'declined';

// What the account settings hold under either id: { state: 'ok', values, data, text } or { state: 'unreadable' }.
export function accountValue(configDir: string): AccountSettings
{
    let text;
    try { text = fs.readFileSync(path.join(configDir, 'settings.json'), 'utf8'); }
    catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? { state: 'ok', values: [] } : { state: 'unreadable' }; }
    let data;
    try { data = parseJson(text); }
    catch { return { state: 'unreadable' }; }
    const values = INSTRUCTION_IDS.map((id) => ((((data || {}).pluginConfigs || {})[id] || {}).options || {}).instructionFiles).filter((v) => v !== undefined);
    return { state: 'ok', values, data, text };
}

// ask | set | declined | not-needed | standalone | off | unreadable - asked only in a joined child with a CLAUDE.md on its
// path, while neither the account's key nor any decline on the account answers it.
export function instructionsBothState({ projectRoot, env = process.env, configDir, accountFile }: { projectRoot: string, env?: Env, configDir: string, accountFile: string }): string
{
    // The kill switch freezes the workspace and asks nothing (AC16): no account key is offered either.
    if (!workspaceOn({ env, projectRoot })) return 'off';
    if (!chain(projectRoot, { env }).members.length) return 'standalone';
    if (!claudeMdAbove(projectRoot, { env })) return 'not-needed';
    const held = accountValue(configDir);
    if (held.state === 'unreadable') return 'unreadable';
    if (held.values.includes(INSTRUCTION_VALUE)) return 'set';
    const own = stamp.stampFiles({ projectRoot }).read;
    if (own && declinedIn(own)) return 'declined';
    const listed = accountStamps({ accountFile, except: projectRoot });
    if (listed.state === 'unreadable') return 'unreadable';
    return listed.stamps.some(declinedIn) ? 'declined' : 'ask';
}

// The line init-plan and update-preflight print for a state, or null when it asks nothing and has nothing to say.
export function instructionsBothLine(state: string): string | null
{
    if (state === 'ask') return 'instructions-both: ask';
    if (state === 'unreadable') return "instructions-both: not asked - the account's settings.json or .claude.json could not be read";
    return null;
}

// The file a write through `file` lands on: `file` itself, or the end of its chain of links, each link read from its own
// folder's REAL place as the OS reads it (a relative `..` under a linked folder) - a dangling end included, which the
// write then makes. A loop throws ELOOP before anything is written.
function linkTarget(file: string): string
{
    let at = file;
    for (let hop = 0; hop < 40; hop++)
    {
        let st;
        try { st = fs.lstatSync(at); } catch { return at; }
        if (!st.isSymbolicLink()) return at;
        at = path.resolve(fs.realpathSync(path.dirname(at)), fs.readlinkSync(at));
    }
    throw Object.assign(new Error(`${file}: too many levels of symbolic links`), { code: 'ELOOP' });
}

// The file written back in its own shape (json-file.mts formatOf: its BOM, line ends and indent) - through a
// temp file beside it and a rename. A LINK is written through, never replaced (review fix pass, run B, m7: a dotfiles
// link at the account settings.json became a plain file): the temp file and the rename go to the link's real file, in
// that file's own folder. Every writer here is an account settings.json writer - D5's apply and remove, and the
// auto-update answer (marketplace-autoupdate.js).
export function writeLike(file: string, text: string, data: unknown): void
{
    replaceFile(linkTarget(file), stringifyLike(data, formatOf(text)));
}

// D5's yes: the key under the current id. A value the user set under either id is kept, a file that does not parse
// is refused - each named in `why`.
export function applyAccountInstructions({ configDir }: { configDir: string }): { written: true, hash: string } | { written: false, why: string }
{
    const file = path.join(configDir, 'settings.json');
    const held = accountValue(configDir);
    if (held.state === 'unreadable') return { written: false, why: `${file} is not valid JSON - left as it is` };
    const hash = stamp.valueHash(JSON.stringify(INSTRUCTION_VALUE));
    if (held.values.includes(INSTRUCTION_VALUE)) return { written: false, why: 'already set' };
    if (held.values.length) return { written: false, why: `the account holds instructionFiles: ${held.values[0]} - the user's value is kept` };
    const data = held.data === undefined ? {} : held.data;
    if (!isPlainObject(data) || (data.pluginConfigs !== undefined && !isPlainObject(data.pluginConfigs))) return { written: false, why: `${file}: pluginConfigs is not an object - left as it is` };
    const configs = ((data.pluginConfigs ??= {}) as Record<string, unknown>);
    const entry = ((configs[INSTRUCTION_IDS[0]] ??= {}) as Record<string, unknown>);
    if (!isPlainObject(entry) || (entry.options !== undefined && !isPlainObject(entry.options))) return { written: false, why: `${file}: ${INSTRUCTION_IDS[0]} is not an object - left as it is` };
    ((entry.options ??= {}) as Record<string, unknown>).instructionFiles = INSTRUCTION_VALUE;
    try { fs.mkdirSync(configDir, { recursive: true }); writeLike(file, held.text === undefined ? '{}' : held.text, data); }
    catch (e) { return { written: false, why: `${file} could not be written (${(e as NodeJS.ErrnoException).code || (e as Error).message})` }; }
    return { written: true, hash };
}

// Uninstall's half: the key goes only while it still hashes to what the apply wrote; the containers it emptied go too.
export function removeAccountInstructions({ configDir, hash }: { configDir: string, hash: string | undefined }): { removed: boolean, why?: string }
{
    const file = path.join(configDir, 'settings.json');
    const held = accountValue(configDir);
    if (held.state === 'unreadable') return { removed: false, why: `${file} is not valid JSON - left as it is` };
    const data = held.data;
    const configs = isPlainObject(data) && isPlainObject(data.pluginConfigs) ? data.pluginConfigs : null;
    const entry = configs ? configs[INSTRUCTION_IDS[0]] : null;
    if (!isPlainObject(data) || !configs || !isPlainObject(entry) || !isPlainObject(entry.options) || !Object.hasOwn(entry.options, 'instructionFiles')) return { removed: false, why: 'absent' };
    const options = entry.options;
    if (stamp.valueHash(JSON.stringify(options.instructionFiles)) !== hash) return { removed: false, why: 'changed since it was written - kept as the user\'s' };
    delete options.instructionFiles;
    if (!Object.keys(options).length) delete entry.options;
    if (!Object.keys(entry).length) delete configs[INSTRUCTION_IDS[0]];
    if (!Object.keys(configs).length) delete data.pluginConfigs;
    try { writeLike(file, held.text ?? '{}', data); }
    catch (e) { return { removed: false, why: `${file} could not be written (${(e as NodeJS.ErrnoException).code || (e as Error).message})` }; }
    return { removed: true };
}

// Whether this project's uninstall is the last on the account to record the key: `others` are the listed stamps that
// still carry a managed-account row. An unreadable account file is never 'last'.
export function lastHolder({ accountFile, projectRoot }: { accountFile: string, projectRoot: string }): { last: boolean, others: string[], state: string }
{
    const listed = accountStamps({ accountFile, except: projectRoot });
    if (listed.state === 'unreadable') return { last: false, others: [], state: 'unreadable' };
    const others = listed.stamps.filter((f) => /^managed-account:[ \t]*\S/m.test(readTextOrEmpty(f)));
    return { last: !others.length, others, state: 'ok' };
}

// ------------------------------------------------------------------ uninstall (spec 2.6)

// A parent's uninstall: each direct child that names it first gets every value it read through the chain written into
// its own `variables.json` (D5's keep, so nothing changes), then loses its `parent` line and its stamp's `own-picks:` /
// `own-env:` lines, so it reads as standalone and every item it holds is its own; the parent's `child` lines go
// with them. A gone child has nothing to release. Returns the released children's lines.
// W3: `only` (one project's path) releases that project alone, whichever parent its record names, from its own run - the
// holder's record untouched, its record written before its links move (a lock held there leaves every link as it was);
// `keepRules` first copies the rules the loader sent it into its own store.
export function releaseChildren({ projectRoot, env = process.env, dataRoot, log = () => {}, note = () => {}, only = null, keepRules: keep = false }: { projectRoot: string, env?: Env, dataRoot?: string | null | undefined, log?: Log, note?: Log, only?: string | null, keepRules?: boolean }): string[]
{
    const root = realOf(projectRoot);
    const released: string[] = [];
    const stale: string[] = [];
    // Under `only` the note is read inside that project's own update, so it names the retry.
    const again = only ? 'the next update retries' : 'run uninstall again';
    for (const rel of only ? [relPosix(root, realOf(only))] : readWorkspace(root, { env, dataRoot }).view.children)
    {
        const child = only ? realOf(only) : path.join(root, ...rel.split('/'));
        // A first install over a kept record that still names a parent: nothing to release yet, and the run says so.
        if (only && isDirectory(child) && !isStamped(child) && readWorkspace(child).view.parent)
            log(`workspace: ${rel} is ignored by this workspace and its record still names a parent - this first install leaves the workspace part as it is; the next update releases it`);
        if (!isDirectory(child) || !isStamped(child)) continue;
        const points = (record: WorkspaceRecord) => { const v = record.parent; return v && realKey(path.resolve(child, ...v.split('/'))) === realKey(root); };
        // A child that names another parent is that parent's: its line here is stale, and it is left as it is.
        const held = readWorkspace(child);
        if (!only && !points(held.record)) { stale.push(rel); continue; }
        const childEnv = { CLAUDE_CONFIG_DIR: env.CLAUDE_CONFIG_DIR };
        const say: Log = only ? log : (l) => log(l.replace(/^workspace: /, `workspace: ${rel}: `));
        const kept = keepOnLeave(child, { env: childEnv, log: say, ignored: only ? relPosix(child, root) : null });
        if (kept.why) { note(`workspace: ${rel} could not be released (${kept.why}) - ${again}`); continue; }
        if (keep) keepRules(child, { env: childEnv, log: say });
        // An ignored project the root holds past a nearer stamped folder (the between tree) keeps the root as `above`,
        // so ignoredBy still finds it once `parent` is gone.
        const near = only ? findParent(child, { env: childEnv }) : null;
        const past = near && realKey(near.root) !== realKey(root) ? relPosix(child, root) : null;
        const unparent = () => writeWorkspace(child, (m) => (only ? setAbove(setParent(m, null), past ?? m.above) : points(m) ? setParent(m, null) : m),
            { runRoot: root, log });
        let r: { ok: boolean, why?: string | undefined } = only ? unparent() : { ok: true };
        if (!r.ok) { note(`workspace: ${rel} could not be released (${r.why}) - ${again}`); continue; }
        copyIn(child, (l) => log(`workspace: ${rel}: ${l.trim()}`));
        if (!only) r = unparent();
        if (!r.ok) { note(`workspace: ${rel} could not be released (${r.why}) - ${again}`); continue; }
        carryModes(child, kept.carry, { log: say });
        const childStamp = stamp.stampFiles({ projectRoot: child }).read;
        // Its D2 copies stay as the user's own registrations: the rows and the parent hashes they were made from go.
        if (childStamp) for (const key of ['own-picks', 'own-env', 'workspace-mcp']) stamp.markLine(childStamp, key, null);
        if (held.file) fs.rmSync(path.join(path.dirname(held.file), 'state', 'workspace-mcp.json'), { force: true });
        log(`workspace: released ${rel} - it reads as standalone now, every item it holds its own`);
        released.push(rel);
    }
    if (!only && (released.length || stale.length)) writeWorkspace(root, (m) => { for (const rel of [...released, ...stale]) removeChild(m, rel); return m; }, { dataRoot, log });
    return released;
}

// Takes this project's `child` line out of the record of `parentRel`, its half of a leave: { removed } says whether a line went.
// A parent folder that is gone holds none. A record that cannot be changed is { why, line }, and nothing was removed.
export function unlistChild(root: string, parentRel: string, { log = () => {} }: { log?: Log } = {}): { removed: boolean, why?: string | undefined, line?: string | undefined }
{
    const parent = path.resolve(root, ...parentRel.split('/'));
    if (!isDirectory(parent)) return { removed: false };
    const childRel = relPosix(realOf(parent), root);
    const up = writeWorkspace(parent, (m) => removeChild(m, childRel), { runRoot: root, log });
    if (!up.ok) return { removed: false, why: up.why, line: `workspace: the workspace file in ${parentRel} could not be changed (${up.why}) - nothing was removed` };
    if (up.changed) log(`workspace: child ${childRel} removed from ${parentRel}`);
    return { removed: up.changed };
}

// The way back: the `child` line `unlistChild` took, put into the record of `parentRel` again. One log line, kept or not.
export function relistChild(root: string, parentRel: string, { log = () => {} }: { log?: Log } = {}): void
{
    const parent = path.resolve(root, ...parentRel.split('/'));
    const childRel = relPosix(realOf(parent), root);
    const back = writeWorkspace(parent, (m) => addChild(m, childRel), { runRoot: root, log });
    log(back.ok ? `workspace: child ${childRel} kept in ${parentRel}`
        : `!! workspace: child ${childRel} could not be put back in ${parentRel} (${back.why}) - rejoin it at the next update`);
}

// A child's uninstall, and the CLI's unregister: the parent's `child` line first, then this project's `parent` line.
// { left } or { left: false, why, line } - `why` is writeWorkspace's, `line` the sentence that names it.
export function leaveParent({ projectRoot, env = process.env, dataRoot, log = () => {}, note = () => {} }: { projectRoot: string, env?: Env, dataRoot?: string | null | undefined, log?: Log, note?: Log }): { left: boolean, why?: string | undefined, line?: string | undefined }
{
    const root = realOf(projectRoot);
    const own = readWorkspace(root, { env, dataRoot });
    if (!own.view.parent) return { left: false };
    const failed = (why: string, line: string) => { note(line); return { left: false, why, line }; };
    const up = unlistChild(root, own.view.parent, { log });
    if (up.why !== undefined) return failed(up.why, up.line ?? '');
    const here = writeWorkspace(root, (m) => setParent(m, null), { dataRoot, log });
    if (!here.ok) return failed(here.why, `workspace: this project's workspace file could not be changed (${here.why})`);
    log(`workspace: parent ${own.view.parent} removed`);
    return { left: true };
}

// Before uninstall changes anything: the path, relative to the project, of each record it would write that reads garbage -
// this project's own (and then nothing more is read), the parent's its record names, each listed child's that is a
// stamped folder. Run past one, releaseChildren would file a garbage child as stale, and leaveParent would fail on a
// garbage parent after the files were already removed.
export function garbageOnLeave({ projectRoot, env = process.env, dataRoot }: { projectRoot: string, env?: Env, dataRoot?: string | null | undefined }): string[]
{
    const root = realOf(projectRoot);
    const own = readWorkspace(root, { env, dataRoot });
    if (own.state === 'garbage') return [relPosix(root, own.file)];
    const out: string[] = [];
    const check = (dir: string) => { const r = readWorkspace(dir); if (r.state === 'garbage') out.push(relPosix(root, r.file)); };
    if (own.view.parent)
    {
        const parent = path.resolve(root, ...own.view.parent.split('/'));
        if (isDirectory(parent)) check(parent);
    }
    for (const rel of own.view.children)
    {
        const child = path.join(root, ...rel.split('/'));
        if (isDirectory(child) && isStamped(child)) check(child);
    }
    return out;
}
