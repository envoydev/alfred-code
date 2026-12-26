// One item at a time: its home entry, its deny spelling, a stamp's spelling of it, what its frontmatter says. Pure.
import { frontmatterOf } from '../core/frontmatter.mts';
import type { PluginItems } from '../plugin-placement.mts';
import { DESCRIPTION_LINE, MANUAL_ONLY_LINE, SEAT_DENY } from './constants.mts';
import type { ItemKind, Place } from './types.mts';

// The scoped identifier - the address S1's dispatch finding and S3's deny measurement both used.
// `Tool(param:value)` rules exist too, but only for a direct field of the tool's input ('Match by
// input parameter', code.claude.com/docs/en/permissions) - so a plugin named like an Agent field
// (`model`, `isolation`) would be read as one; every stack entry starts `alfred-code`.
export const denySpec = (agent: string, plugin: string): string => `Agent(${plugin}:${agent})`;
export const stackSeat = (spec: unknown): string | null => (SEAT_DENY.exec(String(spec)) || [])[1] || null;
// The seats a settings `deny` list switches off, under any stack entry's spelling.
export const deniedSeats = (deny: unknown): Set<string> => new Set((Array.isArray(deny) ? deny : []).map(stackSeat).filter((seat) => seat !== null));
// The entry names of a plugin listing's `name@marketplace` rows, each once.
export const entryNames = (plugins: unknown[]): string[] => [...new Set(plugins.map((p) => String(p).split('@')[0] as string))];

// Which plugin carries each agent - the deny spelling needs the home, not just the name.
export function agentHomes(place: Place): Map<string, string>
{
    const homes = new Map<string, string>();
    for (const [plugin, items] of Object.entries(place.plugins))
        for (const agent of items.agents) if (!homes.has(agent)) homes.set(agent, plugin);
    return homes;
}

// The item's home entry under THIS release's placement, or null for a library item (copied, never carried).
export const homeOf = (place: Place, kind: ItemKind, name: string): string | null => Object.keys(place.plugins).find((p) => (place.plugins[p] as PluginItems)[kind].includes(name)) || null;

// A stamp's picked entry is `name@home` - the entry that carried it when it was stamped (plain
// `name` for a library copy, which the disk holds and no entry carries).
export const splitPick = (entry: unknown): { name: string; home: string | null } => { const [name, home = ''] = String(entry).split('@') as [string, string?]; return { name, home: home || null }; };

// The length of the description a SKILL.md or seat file lists.
export const descriptionLength = (text: string): number => (DESCRIPTION_LINE.exec(frontmatterOf(text))?.[1] ?? '').length;
// Read from the FRONTMATTER only: a body line or a code fence showing the key is not the flag.
export const manualOnlyText = (text: unknown): boolean => MANUAL_ONLY_LINE.test(frontmatterOf(text));
