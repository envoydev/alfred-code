// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// rules-session-holders.mts - the rules of one start: the project it stands in, the project's workspace chain, and the rule of
// each name the nearest of these holders keeps. The prelude, the layout and the workspace record load at a call alone: scripts
// import this file, and loading the prelude changes the process.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { LOCKED_RULES, RULE_FILES, STAMP, STORE_RULES, STORE_RULE_MAX } from './rules-session-constants.mts';
import { isDir, mdFiles, posixRelative } from './rules-session-files.mts';
import { pathGlob, pathsOf, render } from './rules-session-read.mts';
import type { FoundRule, Holder, HookPrelude, LoadedRule, Prelude, RuleSet } from './rules-session-types.mts';

const require = createRequire(import.meta.url);
export const loadPrelude = (): HookPrelude | null => { try { return require('./hook-prelude.mts') as HookPrelude; } catch { return null; } };
export const layoutModule = () => require('./layout.mts') as typeof import('./layout.mts');
export const workspaceFile = () => require('./workspace-file.mts') as typeof import('./workspace-file.mts');

// The first checkout holding `.alfred`; with no install record in them, the nearest stamped folder above; else null.
function projectOf(start: string, prelude: Prelude | null): string | null
{
    if (prelude === null) throw new TypeError("Cannot read properties of null (reading 'checkoutsOf')");   // no hook-prelude.mts beside this file
    const roots = prelude.checkoutsOf(start);
    const found = roots.find((d) => isDir(path.join(d, '.alfred')));
    if (found || roots.some((d) => prelude.INSTALL_RECORDS.some((r) => fs.existsSync(path.join(d, '.claude', ...r))))) return found || null;
    const home = os.homedir();
    for (let at = path.dirname(roots[roots.length - 1] as string); at !== path.dirname(at) && at !== home; at = path.dirname(at))
    {
        if (!fs.existsSync(path.join(at, ...STAMP))) continue;
        // W3: a folder the stamped one's record ignores (or a record nobody can read) is sent nothing.
        const file = workspaceFile();
        const { pathKey } = layoutModule();
        const read = file.readRecord(path.join(at, '.alfred'));
        if (read.state === 'garbage' || file.covered(read.record.ignoredChildren, pathKey(at), pathKey(start))) return null;
        return at;
    }
    return null;
}

// The store file that wins each name, the nearest holder first; null for a name a native `.claude/rules` file holds, which
// comes first at one holder where the host loads those itself.
function nearestRules(holders: Holder[], from: string, nativesCount: boolean, notes: string[]): Map<string, FoundRule | null>
{
    const won = new Map<string, FoundRule | null>();
    holders.forEach((holder, depth) =>
    {
        if (nativesCount) for (const f of mdFiles(path.join(holder.root, ...RULE_FILES))) if (!won.has(f)) won.set(f, null);
        for (const f of mdFiles(path.join(holder.root, ...STORE_RULES)))
        {
            const file = path.join(holder.root, ...STORE_RULES, f);
            const rel = posixRelative(from, file);
            let stat: fs.Stats;
            try { stat = fs.lstatSync(file); } catch { continue; }
            if (stat.isSymbolicLink() || stat.size > STORE_RULE_MAX) notes.push(`rule skipped: ${rel} - ${stat.isSymbolicLink() ? 'a link' : 'over 64 KB'}`);
            else if (stat.isFile() && !won.has(f)) won.set(f, { name: f.slice(0, -3), file, rel, root: holder.root, depth });
        }
    });
    return won;
}

const pickOf = (name: string): string => `rule/${name}`;
// A holder keeps lines for the holder just below it: the rules among them count as picked there, and hide that holder's own ignore of them.
const keptRules = (holder: Holder): string[] => (holder.kept || []).filter((line) => line.startsWith('rule ')).map((line) => pickOf(line.slice('rule '.length)));

// Whether the stamps let this start hear a rule: one the top holder keeps for its members reaches those that picked it, and one
// a project in no workspace keeps for others alone does not reach it. `top` is the top holder's place, -1 in no workspace.
function pickTest(holders: Holder[], top: number, from: string, notes: string[]): (rule: FoundRule) => boolean
{
    const picks = (at: number, key: string): string[] =>
    {
        const { root } = holders[at] as Holder;
        try { return (new RegExp(`^${key}: (.*)$`, 'm').exec(fs.readFileSync(path.join(root, ...STAMP), 'utf8')) || [])[1]?.split(',') || []; }
        catch { notes.push(`stamp not read: ${posixRelative(from, path.join(root, ...STAMP)) || '.'}`); return []; }
    };
    const memberPicks = top > 0 ? picks(top, 'member-picks') : [];
    const picked = memberPicks.length ? [...holders.slice(0, top).flatMap((_, at) => picks(at, 'own-picks')), ...holders.flatMap(keptRules)] : [];
    const keptOnly = top < 0 ? picks(0, 'kept-only') : [];
    return ({ name, depth }) =>
    {
        const pick = pickOf(name);
        if (depth === top && memberPicks.includes(pick) && !picked.includes(pick)) return false;
        return !(top < 0 && keptOnly.includes(pick));
    };
}

// Whether a holder below the rule's own ignores it; the ignore of a locked rule is refused, and named.
function isIgnored(rule: FoundRule, holders: Holder[], notes: string[]): boolean
{
    const ignored = holders.slice(0, rule.depth).some((holder) => !keptRules(holder).includes(pickOf(rule.name))
        && holder.ignores.some((ignore) => ignore.category === 'rule' && ignore.name === rule.name));
    if (!ignored || !LOCKED_RULES.includes(rule.name)) return ignored;
    notes.push(`ignore rule ${rule.name} not honoured: the rule is locked`);
    return false;
}

// The rule as it is sent; null where its file cannot be read.
function loadRule({ name, file, rel, root }: FoundRule, notes: string[]): LoadedRule | null
{
    let raw: string;
    try { raw = fs.readFileSync(file, 'utf8'); } catch { notes.push(`rule skipped: ${rel} - not read`); return null; }
    const globs = pathsOf(raw);
    for (const glob of globs) if (!pathGlob(glob)) notes.push(`glob not matched: ${glob} in ${rel}`);
    return { name, file, rel, root, text: render(raw), globs };
}

// The rules for a session or seat started in `start`: each holder's (the project, then its workspace members) store
// rules, the nearest holder winning by name, a native `.claude/rules` file at one holder first (Claude Code only).
// `prelude` can be handed in (W3's keepRules): the installer walks with a stub, never loading hook-prelude.mts into its process.
export function rulesFor(start: string, env: NodeJS.ProcessEnv = process.env, { host = 'claude', prelude = loadPrelude() }: { host?: string; prelude?: Prelude | null } = {}): RuleSet
{
    const layout = layoutModule();
    let from = path.resolve(start);
    try { from = fs.realpathSync.native(from); } catch { /* as given */ }
    const out: RuleSet = { project: projectOf(from, prelude), hasStore: false, always: [], scoped: [], natives: [], notes: [] };
    if (!out.project) return out;
    const chain = layout.workspaceChain(out.project, { env });   // the switch off freezes the chain, never cuts it (4c review I3)
    const holders: Holder[] = out.holders = [{ root: out.project, ignores: chain ? chain.ignores : [] }, ...(chain ? chain.members : [])];
    out.hasStore = holders.some((holder) => isDir(path.join(holder.root, ...STORE_RULES)));
    if (!out.hasStore) return out;
    const won = nearestRules(holders, from, host === 'claude', out.notes);
    const isPicked = pickTest(holders, holders.length > 1 ? holders.length - 1 : -1, from, out.notes);
    for (const [f, found] of won)
    {
        if (!found) { out.natives.push(f.slice(0, -3)); continue; }
        if (isIgnored(found, holders, out.notes) || !isPicked(found)) continue;
        const rule = loadRule(found, out.notes);
        if (rule) (rule.globs.length ? out.scoped : out.always).push(rule);
    }
    const nameOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
    out.always.sort((a, b) => nameOrder(a.name, b.name));
    out.scoped.sort((a, b) => nameOrder(a.name, b.name));
    out.natives.sort(nameOrder);
    return out;
}
