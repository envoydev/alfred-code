// What a child may read of its linked members and workspace root, and the deny rows that bound it.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { parseJson } from './json-file.mts';
import * as links from './links.mts';
import { SETTINGS_FILES } from './workspace-constants.mts';
import { readRules, rulePath } from './workspace-read-rules.mts';
import { realKey } from './workspace-record.mts';
import type { AccessView, Ctx, Env, Ignore, ReadRules, RootSettings } from './workspace-types.mts';
import { isDirectory } from '../core/disk-reads.mts';
import { isPlainObject } from '../core/values.mts';

// Whether one folder key (realKey) lies under another.
const isBelow = (parentKey: string, key: string): boolean => key.startsWith(`${parentKey.replace(/\/$/, '')}/`);
const isAtOrBelow = (parentKey: string, key: string): boolean => key === parentKey || isBelow(parentKey, key);

// The rule that stops Claude's own edit tools under `p`.
export function editDenyRule(p: string, platform: NodeJS.Platform = process.platform): string
{
    return `Edit(${rulePath(p, platform)}/**)`;
}

// A folder's project settings files. One that is not there says nothing; an empty one holds no rule.
function folderSettings(dir: string): RootSettings[]
{
    return SETTINGS_FILES.flatMap((name): RootSettings[] =>
    {
        const file = path.join(dir, '.claude', name);
        try
        {
            const text = fs.readFileSync(file, 'utf8');
            const data = text.trim() ? parseJson(text) : {};
            return [{ file, dir, data: isPlainObject(data) ? data : null }];
        }
        catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' ? [] : [{ file, dir, data: null }]; }
    });
}

// A folder by its real path, or as given where it cannot be resolved.
function realFolder(dir: string): string
{
    try { return fs.realpathSync.native(dir); }
    catch { return dir; }
}

// Every folder above the child that the read row of `top` opens, nearest first: each folder from the child's parent up to
// `top`, linked or not, and each linked member's real root.
function foldersAbove(child: string, top: string, members: NonNullable<AccessView['members']>): string[]
{
    const out: string[] = [];
    const topKey = realKey(top);
    for (let dir = path.dirname(child); isBelow(topKey, realKey(dir)); dir = path.dirname(dir)) out.push(dir);
    for (const member of members) out.push(fs.realpathSync.native(member.root));
    return [...new Map(out.map((dir) => [realKey(dir), dir])).values()];
}

// The read rules of the workspace root, the topmost linked member (`members` is nearest first). Nothing where there is
// none, where it is or holds the home folder or the account folder, or where a folder cannot be resolved: each leaves
// Claude Code's own prompt. Nothing either where the settings of a folder above the child end the grant (parentDenies).
function rootReadRules(project: string, members: NonNullable<AccessView['members']>, env: Env): ReadRules
{
    const none: ReadRules = { allow: [], deny: [] };
    const top = members.at(-1);
    if (!top) return none;
    try
    {
        const real = fs.realpathSync.native(top.root);
        const key = realKey(real);
        const kept = [os.homedir(), env.HOME, env.USERPROFILE, env.CLAUDE_CONFIG_DIR].filter((folder): folder is string => Boolean(folder));
        if (path.parse(real).root === real || kept.some((folder) => isAtOrBelow(key, realKey(folder)))) return none;
        const child = fs.realpathSync.native(project);
        return readRules(real, process.platform, foldersAbove(child, real, members).flatMap(folderSettings),
            { child, home: realFolder(env.HOME || os.homedir()), platform: process.platform });
    }
    catch { return none; }
}

// Release 3 (R1, R2, R8): what a child reads of its linked members and what it may never write. Each member's docs root
// is an additional directory with an Edit deny beside it, unless `ignore docs root` here or in a nearer member drops it
// (R0); every member's memory folder is denied, but one this project shares (its own memory). A deny beats every allow,
// so no folder holding this project, its docs root or its own memory is listed: the write guard alone keeps the rest
// of such a folder (its memory branch). 2026-12-16: the folders a link of this project can point at in a member (stack
// store, `.claude/skills`, `.claude/agents`: `memberFolders`) are the same pair, since a read through a link whose target
// lies outside the allowed directories prompts (permissions docs, 'Symlinks'). They are the member's own folders - the store
// the installer fills, and a git-visible `.claude/skills` or `.claude/agents` a person may hold too - so the child reads them and never
// edits them. One is skipped where it is missing, a stat of it throws, is no folder, sits inside this project, or its
// real place lies outside its member (a link out of the workspace is never granted): each of those fails closed, to the
// prompt that was there before.
// `allow` is the one read row of the workspace root, for any file under it, and its secret denies close `deny`
// (rootReadRules). `ignore docs root` does not narrow it: it grants a read, never an edit.
export function ancestorAccess(ctx: Pick<Ctx, 'projectRoot' | 'env'>, w: AccessView): { dirs: string[], allow: string[], deny: string[], reads: string[], why?: string }
{
    const docsRootIgnored = (ignores: Ignore[] | undefined) => (ignores || []).some((i) => i.category === 'docs' && i.name === 'root');
    const ownMemory = layout.memoryDirsOf(ctx.projectRoot, { env: ctx.env });
    const own = new Set(ownMemory.map(realKey));
    const mine = [ctx.projectRoot, layout.docsRootOf(ctx.projectRoot, { env: ctx.env }), ...ownMemory].map(realKey);
    const holdsMine = (dir: string) => { const key = realKey(dir); return mine.some((k) => isAtOrBelow(key, k)); };
    const dirs: string[] = [];
    const stores: string[] = [];
    const memory: string[] = [];
    let dropped = docsRootIgnored(w.ignores);
    for (const m of w.members || [])
    {
        const docs = layout.docsRootOf(m.root, { env: ctx.env, dataRoot: m.dataRoot });
        if (!dropped && !holdsMine(docs)) dirs.push(docs);
        for (const folder of memberFolders(m.root, ctx.projectRoot)) if (!holdsMine(folder)) stores.push(folder);
        for (const dir of layout.memoryDirsOf(m.root, { env: ctx.env })) if (!own.has(realKey(dir)) && !holdsMine(dir)) memory.push(dir);
        if (docsRootIgnored(m.view && m.view.ignores)) dropped = true;
    }
    dirs.push(...stores);
    const read = rootReadRules(ctx.projectRoot, w.members || [], ctx.env);
    const deny = [...[...dirs, ...memory].map((p) => editDenyRule(p)), ...read.deny];
    return { dirs, allow: read.allow, deny, reads: read.deny, ...(read.why ? { why: read.why } : {}) };
}

// A folder of `memberRoot` that may be granted to `project`: a folder, outside the project, really inside the member's own
// folder. Any throw reads as 'not grantable'.
function grantable(dir: string, memberRoot: string, project: string): boolean
{
    if (!isDirectory(dir)) return false;
    const real = realKey(dir);
    return isBelow(realKey(memberRoot), real) && !isBelow(realKey(project), real);
}

// What a link of `project` can point at in a member: its stack store (`<data root>/stack`, links.mts storeOf) and, for
// skills and agents, the member's HOME of the kind (links.homeOf) - `<member>/.claude/<kind>` while git shows that folder,
// the store's own kind folder when git ignores it. A home inside the store adds no row of its own. Nothing is written.
function memberFolders(memberRoot: string, project: string): string[]
{
    const out: string[] = [];
    // Each folder's test is its own try: a stat the user cannot make (a mode, an ACL) skips that grant and nothing else.
    try { const store = links.storeOf(memberRoot, ''); if (grantable(store, memberRoot, project)) out.push(store); } catch { /* not grantable */ }
    for (const kind of ['skills', 'agents'])
    {
        try
        {
            const home = links.homeOf(memberRoot, kind, { write: false }).dir;
            const key = realKey(home);
            if (!out.some((d) => isAtOrBelow(realKey(d), key)) && grantable(home, memberRoot, project)) out.push(home);
        }
        catch { /* not grantable */ }
    }
    return out;
}
