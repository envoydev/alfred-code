// layout-docs-memory.mts - memory P3 (Claude Code's own memory in the docs root) and the workspace members a touched file belongs to. Part of
// the layout engine, copied beside layout.mts (HOOK_ENGINES); layout.mts re-exports every name.
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { dirKey, holdsRecord, realpathOrSelf } from './layout-plans.mts';
import type { Env, IgnoreEntry } from './layout-plans.mts';
import { docsRootOf, localSettingsFile, managedSettingsFile, memoryDirSetting, memoryDirsOf } from './layout-memory.mts';
import type { MemoryOpts } from './layout-memory.mts';
import { SWITCH_KEY, csvOf, hooksOffOf, mainCounterpart, readText, variablesOf, workspaceOn } from './layout-variables.mts';
import { isPlainObject, workspaceChain, wsDir, wsRead, wsReal, wsRel } from './layout-chain.mts';
import type { Member } from './layout-chain.mts';

// ---- memory P3: Claude Code's own memory in the docs root (ALFRED_CODE_MEMORY=docs) ----------------------------------
// The installer (scripts/install/memory-dir.mts), the capture-preferences tools-command.mts and the session start read the place, the setting and the
// refusal from here alone, so the three never disagree. Nothing here spawns: the git tracked check is the caller's.

// `<docs root>/memory` of the MAIN checkout, absolute and real: one folder for a checkout and each linked worktree.
export function docsMemoryDir(root: string, { env = process.env }: { env?: Env | undefined } = {}): string
{
    return realpathOrSelf(path.join(docsRootOf(mainCounterpart(path.resolve(root)) || path.resolve(root), { env }), 'memory'));
}
// Why docs mode cannot be written here, verbatim in the installer's `!!` line, the plan line and the validate row.
export const DOCS_MEMORY_REFUSAL = Object.freeze({
    symlink: '.claude is a symlink, so Claude Code reads its settings.local.json as the repository\'s',
    elsewhere: 'this project is below its repository root: Claude Code reads this project\'s .claude/settings.local.json only as a leftover beside the root\'s, for sessions started here, and the root\'s value wins - docs mode is written at a repository root only',
    tracked: '.claude/settings.local.json is tracked in git, so Claude Code reads it as the repository\'s - untrack it (git rm --cached .claude/settings.local.json, then add it to .gitignore) to allow docs mode',
    garbage: '.claude/settings.local.json is not valid JSON - fix it, then run /alfred-code:update again',
    unreadable: '.claude/settings.local.json cannot be read - give it read access, then run /alfred-code:update again',
    own: '.claude/settings.local.json sets its own autoMemoryDirectory - yours, so it stays',
});
// R4 and the plan's two more causes (D2), first match wins: a symlinked `.claude`; a project below its repository root
// outside Windows (Claude Code reads the root's file, and this one only as a leftover the root's value outranks); the
// file tracked (`tracked(file)`, the caller's git check, asked whether or not the file is on disk); not a JSON object; an `autoMemoryDirectory` of the user's own -
// one equal to `wanted` is accepted (D3), and one `ours(value)` vouches for is the stack's. Null: docs mode can be written.
export function docsMemoryRefusal(root: string, { wanted, tracked = () => false, ours = () => false, home = os.homedir(), platform = process.platform }: { wanted?: string | undefined, tracked?: ((file: string) => boolean) | undefined, ours?: ((value: unknown) => boolean) | undefined, home?: string | undefined, platform?: string | undefined } = {}): { why: keyof typeof DOCS_MEMORY_REFUSAL, text: string } | null
{
    const at = path.resolve(root);
    const claude = path.join(at, '.claude');
    const file = path.join(claude, 'settings.local.json');
    const refuse = (why: keyof typeof DOCS_MEMORY_REFUSAL) => ({ why, text: DOCS_MEMORY_REFUSAL[why] });
    let link = false;
    try { link = fs.lstatSync(claude).isSymbolicLink(); } catch { /* no .claude yet */ }
    if (link) return refuse('symlink');
    const read = localSettingsFile(at, { home, platform });
    if (read)
    {
        const counterpart = mainCounterpart(at);
        const allowed = [file, ...(counterpart ? [path.join(counterpart, '.claude', 'settings.local.json')] : [])].map(dirKey);
        if (!allowed.includes(dirKey(read))) return refuse('elsewhere');
    }
    // Asked before the file is read: one git still indexes after the update removed it is tracked too (D11).
    if (tracked(file)) return refuse('tracked');
    if (!fs.existsSync(file)) return null;
    // An empty file reads as {} (settings.mts readSettings, the 2026-10-20 ruling); one that cannot be read is no JSON error.
    let text;
    try { text = readText(file); } catch { return refuse('unreadable'); }
    if (!text.trim()) return null;
    let data: unknown;
    try { data = JSON.parse(text); } catch { return refuse('garbage'); }
    if (!isPlainObject(data)) return refuse('garbage');
    if (!Object.hasOwn(data, 'autoMemoryDirectory')) return null;
    const value = data.autoMemoryDirectory;
    if (ours(value)) return null;
    if (typeof value === 'string' && wanted)
    {
        const v = value.trim();
        const dir = /^~[\\/]/.test(v) ? path.join(home, v.slice(2)) : path.isAbsolute(v) ? path.resolve(v) : null;
        if (dir && dirKey(dir) === dirKey(wanted)) return null;
    }
    return refuse('own');
}
// The stamp's row for the stack's own `autoMemoryDirectory`: the folder named by its place under the project
// (`<project>/.alfred/docs/memory`), never by this machine's absolute path - a stamp committed with `.claude/` reaches
// teammates whose checkouts sit elsewhere, and an absolute hash read their stack-written value as their own (P3 review,
// finding 1). A folder outside the project keeps its absolute form. `root` is the checkout the value was computed from.
const memoryRowText = (form: unknown) => createHash('sha256').update(JSON.stringify(form)).digest('hex');
export function memoryRowHash(value: unknown, root: string): string
{
    const v = String(value);
    const rel = path.relative(realpathOrSelf(path.resolve(root)), realpathOrSelf(path.resolve(v)));
    return memoryRowText(rel && !rel.startsWith('..') && !path.isAbsolute(rel) ? `<project>/${rel.split(path.sep).join('/')}` : v);
}
// Whether a value is the one a row was recorded for: its absolute form (a row outside the project, or one an earlier
// build recorded), else any trailing part of it as a place under the project - so a moved folder, a data-root move
// and another machine's checkout all still read as the stack's.
const MEMORY_ROW_DEPTH = 12;
export function memoryRowMatches(value: unknown, hash: unknown): boolean
{
    if (typeof value !== 'string' || !value.trim() || typeof hash !== 'string' || !hash) return false;
    if (memoryRowText(value) === hash) return true;
    const parts = value.trim().split(/[\\/]+/).filter(Boolean);
    for (let n = 1; n <= Math.min(parts.length, MEMORY_ROW_DEPTH); n++)
        if (memoryRowText(`<project>/${parts.slice(-n).join('/')}`) === hash) return true;
    return false;
}
// The top-level `.md` files of a memory folder, sorted; [] when it is absent or cannot be read.
export function memoryFiles(dir: string): string[]
{
    try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && /\.md$/.test(e.name)).map((e) => e.name).sort(); }
    catch { return []; }
}
// OD5: a workspace child in the same repository that reads `docs` from a member, and whose effective setting is already
// that member's docs memory (Claude Code reads the repository root's settings.local.json, the member's row): it shares
// it, so nothing is written here. { member: <rel>, dir } or null. The chain starts where variablesOf starts it, and the
// mode's source is read from the files and the members alone: a hook's or a script's loader has already applied the
// members' values to its process env (applyVariables), where they would read as a launch value of the child's own.
export function docsMemoryShare(root: string, { env = process.env, home = os.homedir(), managed = managedSettingsFile(process.platform, env), platform = process.platform }: MemoryOpts = {}): { member: string, dir: string } | null
{
    const at = path.resolve(root);
    const chainEnv = Object.fromEntries(['CLAUDE_CONFIG_DIR', SWITCH_KEY].filter((k) => env[k] !== undefined).map((k) => [k, env[k]]));
    const { values, from } = variablesOf(at, { env: chainEnv });
    if (values.ALFRED_CODE_MEMORY !== 'docs') return null;
    const member = workspaceChain(mainCounterpart(at) || at, { env: chainEnv }).members.find((m) => m.rel === from.ALFRED_CODE_MEMORY);
    if (!member) return null;
    const setting = memoryDirSetting(at, { env, home, managed, platform });
    const dir = docsMemoryDir(member.root, { env });
    return setting && dirKey(setting) === dirKey(dir) ? { member: member.rel, dir } : null;
}
// The folder a checkout's workspace chain is read from: a linked worktree's main counterpart, whose workspace file the
// worktree lacks (it is gitignored), as resolveVariables reads it.
export const chainProjectOf = (projectRoot: string): string => mainCounterpart(projectRoot) || projectRoot;
// The joined member a touched file belongs to when it is outside the start's own chain: { root, rel, key, chain } - `chain`
// its own members the start's chain lacks, top first, itself last, each { root, rel, key }; else null (workspace stage 5).
export function memberOf(file: string, start: string, { env = process.env }: { env?: Env | undefined } = {}): { root: string, rel: string, key: string, chain: { root: string, rel: string, key: string }[] } | null
{
    const from = chainProjectOf(realpathOrSelf(start));
    if (!workspaceOn({ env, projectRoot: from })) return null;
    const own = [from, ...workspaceChain(from, { env }).members.map((m) => m.root)].map(dirKey);
    const top = (own[own.length - 1] as string);
    let at = path.dirname(path.resolve(file));
    at = realpathOrSelf(mainCounterpart(at) || at);
    for (; ; at = path.dirname(at))
    {
        const rel = path.relative(top, dirKey(at));
        if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
        if (holdsRecord(at)) break;
    }
    if (own.includes(dirKey(at))) return null;
    const up = [at, ...workspaceChain(at, { env }).members.map((m) => m.root)];
    const meet = up.findIndex((r, i) => i > 0 && own.includes(dirKey(r)));
    if (meet < 0 || dirKey((up[up.length - 1] as string)) !== top) return null;
    const hash = (rel: string) => createHash('sha256').update(rel).digest('hex').slice(0, 12);
    const chain = up.slice(0, meet).reverse().map((root) => { const rel = wsRel(top, dirKey(root)); return { root, rel, key: hash(rel) }; });
    return { ...(chain[chain.length - 1] as { root: string, rel: string, key: string }), chain };
}
// Stage 6: whether the start's chain lists a member outside it - the test made before memberOf, never its verdict. A start
// whose own record names no parent and no child costs that one read; any throw is false.
export function hasMembers(start: string, { env = process.env }: { env?: Env | undefined } = {}): boolean
{
    try
    {
        const from = chainProjectOf(realpathOrSelf(start));
        const { view } = wsRead(wsDir(wsReal(from), env));
        if (!view.parent && !view.children.length) return false;
        if (!workspaceOn({ env, projectRoot: from })) return false;
        const roots = [from, ...workspaceChain(from, { env }).members.map((m) => m.root)];
        const own = new Set(roots.map(dirKey));
        return roots.some((r) => wsRead(wsDir(r, env)).view.children.some((c) => !own.has(dirKey(path.join(r, ...c.split('/'))))));
    }
    catch { return false; }
}
// Stage 6: the env a member's hold reads - its docs root and its off-list after the session's; undo() puts both back.
export function enterMember(root: string, env: Env = process.env): () => void
{
    const keys = ['ALFRED_CODE_DOCS_PATH', 'ALFRED_CODE_HOOKS_OFF'];
    const was = keys.map((key): [string, boolean, string | undefined] => [key, Object.hasOwn(env, key), env[key]]);
    const off = [...new Set([...csvOf(env.ALFRED_CODE_HOOKS_OFF), ...csvOf(hooksOffOf(root, { env }))])].join(',');
    env.ALFRED_CODE_DOCS_PATH = docsRootOf(root, { env });
    if (off) env.ALFRED_CODE_HOOKS_OFF = off;
    return () => { for (const [k, had, v] of was) { if (had) env[k] = v; else delete env[k]; } };
}
// R3: each linked member's preferences folder, nearest first, read-only, while the switch is on. `skip` holds the files an
// `ignore doc <file>` here or in a nearer member drops for THAT member (R0); `ignore docs root` drops the member and every
// one past it, as it drops their docs roots.
export function ancestorPrefsDirs(projectRoot: string, { env = process.env }: { env?: Env | undefined } = {}): { dir: string, skip: Set<string>, role: string }[]
{
    if (!workspaceOn({ env, projectRoot })) return [];
    const chain = workspaceChain(chainProjectOf(projectRoot), { env });
    const skip = new Set<string>();
    let dropped = false;
    const take = (ignores: IgnoreEntry[] | undefined) =>
    {
        for (const i of ignores || [])
        {
            if (i.category === 'doc') { skip.add(i.name); if (i.name.startsWith('preferences/')) skip.add(i.name.slice('preferences/'.length)); }
            else if (i.category === 'docs' && i.name === 'root') dropped = true;
        }
    };
    take(chain.ignores);
    const out: { dir: string, skip: Set<string>, role: string }[] = [];
    // F25: each entry names its member's role - the chain's last member is the workspace root, its first the parent.
    const top = chain.members.length - 1;
    chain.members.forEach((m, i) =>
    {
        if (dropped) return;
        const role = i === top ? 'root' : i === 0 ? 'parent' : 'ancestor';
        out.push({ dir: path.join(docsRootOf(m.root, { env, dataRoot: m.dataRoot }), 'preferences'), skip: new Set(skip), role });
        take(m.ignores);
    });
    return out;
}
// The workspace root (D3's 'root'): the chain's last linked member, null with no parent. The switch is the caller's.
export function topMember(projectRoot: string, { env = process.env }: { env?: Env | undefined } = {}): Member | null
{
    const { members } = workspaceChain(chainProjectOf(projectRoot), { env });
    return members.length ? (members[members.length - 1] as Member) : null;
}
// R6: the workspace root's (the top member's) memory folder, read-only to a child. Null at a root or with the switch at 0,
// past an `ignore memory root` here or in a nearer member (R0), and unless exactly one of the root's folders is not one of
// the child's own (a shared account-level value is the child's own memory, not the root's to show).
export function workspaceMemoryOf(projectRoot: string, { env = process.env, home = os.homedir(), managed = managedSettingsFile(process.platform, env), platform = process.platform }: MemoryOpts = {}): string | null
{
    if (!workspaceOn({ env, projectRoot })) return null;
    const chain = workspaceChain(chainProjectOf(projectRoot), { env });
    const { members } = chain;
    if (!members.length) return null;
    const ignored = (ignores: IgnoreEntry[] | undefined) => (ignores || []).some((i) => i.category === 'memory' && i.name === 'root');
    if (ignored(chain.ignores) || members.slice(0, -1).some((m) => ignored(m.ignores))) return null;
    // The child's own folders come off first: on Windows past 200 the root's listing holds the child's folder too.
    const own = new Set(memoryDirsOf(projectRoot, { env, home, managed, platform }).map(dirKey));
    const found = memoryDirsOf((members[members.length - 1] as Member).root, { env, home, managed, platform }).filter((d) => !own.has(dirKey(d)));
    return found.length === 1 ? (found[0] as string) : null;
}
