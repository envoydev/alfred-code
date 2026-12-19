// Renamed items and former plugins read under their new names.
import { splitPick, stackSeat } from '../derive-state-command.mts';
import type { Logger } from './plugins-command.mts';
import { nameOfPlugin } from './selection-lines.mts';
import type { Renamed, RenameOptions, Picked, Settings, DenyOptions } from './selection-types.mts';

// R109: plugins the stack once offered and no longer does, each with the release that dropped it. NOT a
// retirement: each belongs to another marketplace, so no run installs, refreshes, disables or
// uninstalls one - an installed copy is the user's own. A pick of one (a selection line, an --add) is
// dropped with ONE line; the listed copy an older install picked is named on the first update past
// that release only (the retired-MCP pattern, mcp.dueRetired), and is silent after it. `said` carries
// the names already told across the run's calls, so one run says each once.
export const FORMER_PLUGINS = { superpowers: '2.0.0' };
export function dropFormerPicks({ lines = [], listing = [], lastVersion = '', compare, log = () => {}, said = new Set() }: { lines?: string[] | undefined; listing?: { name?: string | undefined }[] | undefined; lastVersion?: string | undefined; compare?: ((a: string, b: string) => number) | undefined; log?: Logger | undefined; said?: Set<string> | undefined } = {}): string[]
{
    const former = (l: unknown): string | null =>
    {
        const m = /^plugin\s+(\S+)$/.exec(String(l).trim());
        const name = m && nameOfPlugin(m[1]);
        return name && Object.hasOwn(FORMER_PLUGINS, name) ? name : null;
    };
    const named = new Set(lines.map(former).filter((name): name is string => name !== null));
    for (const r of listing)
    {
        const name = r && nameOfPlugin(r.name || '');
        if (Object.hasOwn(FORMER_PLUGINS, name) && lastVersion && compare && compare(lastVersion, FORMER_PLUGINS[name as keyof typeof FORMER_PLUGINS]) < 0) named.add(name);
    }
    for (const name of named)
    {
        if (said.has(name)) continue;
        said.add(name);
        log(`plugin ${name}: no longer a stack pick (${FORMER_PLUGINS[name as keyof typeof FORMER_PLUGINS]}) - dropped from the picks; an installed copy stays as your own, never refreshed, disabled or uninstalled`);
    }
    return lines.filter((l) => !former(l));
}

// A skill or seat a release RENAMED (meta/stack-manifest.json `renamed`, old -> new). An older
// install names it the old way in the stamp's picks, a copy on disk, a seat deny and a selection line
// (--selection, --add, --drop); each is read under the new name here, so a pick is carried and a
// switch-off holds, and the old copy goes with the retired list. `said` makes it one line per rename
// per run, whichever of those places names it first.
const RENAMED_KIND: { skill: 'skills'; agent: 'agents'; rule: 'rules'; mcp: 'mcps'; hook: 'hooks' } = { skill: 'skills', agent: 'agents', rule: 'rules', mcp: 'mcps', hook: 'hooks' };
export type ItemWord = keyof typeof RENAMED_KIND;
export function renamedTo({ renamed, kind, name, log = () => {}, said = new Set(), owed }: { renamed?: Renamed | null | undefined; kind: ItemWord; name: string; log?: Logger | undefined; said?: Set<string> | undefined; owed?: Map<string, string> | undefined }): string
{
    const to = ((renamed && renamed[RENAMED_KIND[kind]]) || {})[name];
    // A hook renamed to a PART (B-m6) keeps its name: a part is no item a selection line can carry.
    if (!to || (kind === 'hook' && String(to).includes(':'))) return name;
    // An owed rename is the prune's or the flush's to say, once per file (D5.3); `said` is theirs to read, so it is not touched here.
    if (owed) { owed.set(`${kind} ${name}`, to); return to; }
    if (!said.has(`${kind} ${name}`)) { said.add(`${kind} ${name}`); log(`renamed: ${kind} ${name} -> ${to}`); }
    return to;
}

/** The `renamed:` line of each owed rename no prune has said, then marks it said. A rename whose file the prune removed or kept is said already. */
export function flushOwed({ owed, said, log }: { owed: Map<string, string>; said: Set<string>; log: Logger }): void
{
    for (const [key, to] of owed)
    {
        if (said.has(key)) continue;
        said.add(key);
        log(`renamed: ${key} -> ${to}`);
    }
}

export function renameLines(lines: string[] = [], opts: RenameOptions = {}): string[]
{
    return lines.map((l) =>
    {
        const m = /^\s*(skill|agent|rule|mcp|hook)\s+(\S+)\s*$/.exec(String(l));
        return m ? `${m[1]} ${renamedTo({ ...opts, kind: m[1] as ItemWord, name: m[2] as string })}` : l;
    });
}

// The stamp's picks keep their `@home`: a later read-back decides from it whether the item moved.
export function renamePicked(picked: Picked | null | undefined, opts: RenameOptions = {}): Picked | null | undefined
{
    if (!picked) return picked;
    const each = (kind: ItemWord) => (entry: unknown): string => { const { name, home } = splitPick(entry); const to = renamedTo({ ...opts, kind, name }); return home ? `${to}@${home}` : to; };
    // A merge maps several old picks to one name (the three awareness captures, 2026-10-16): it is one pick.
    const unique = (list: string[]): string[] => [...new Set(list)];
    return { ...picked, skills: unique((picked.skills || []).map(each('skill'))), agents: unique((picked.agents || []).map(each('agent'))) };
}

// The read-back's VIEW of the settings: a stack seat deny under any stack spelling reads under the
// new seat. The file itself is re-spelled by the writer (settings.mts `renamed`). M1: `sharedOnly` -
// at local scope, the entries only settings.json holds - is a file that run never writes, so no
// rename happens there: each gets a note, never a `renamed:` line.
export function renameDeny(settings: Settings, opts: DenyOptions = {}): Settings
{
    const deny = settings && settings.permissions && Array.isArray(settings.permissions.deny) ? settings.permissions.deny : null;
    if (!deny) return settings;
    const untouched = new Set(opts.sharedOnly || []);
    const mapped = deny.map((entry) =>
    {
        const seat = stackSeat(entry);
        const held = untouched.has(entry);
        const to = seat ? renamedTo({ ...opts, kind: 'agent', name: seat, ...(held ? { log: () => {}, said: new Set(), owed: undefined } : {}) }) : seat;
        if (held && to !== seat) (opts.log || (() => {}))(`installed-only: settings.json still names ${entry} - read as ${to}; a local-scope run never writes that file, a project-scope update re-spells it`);
        return to && to !== seat ? String(entry).replace(new RegExp(`:${seat}\\)$`), `:${to})`) : entry;
    });
    return { ...settings, permissions: { ...settings.permissions, deny: mapped } };
}
