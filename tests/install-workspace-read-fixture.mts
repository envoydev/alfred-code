// TEST HELPER (not shipped): the expected spellings and readers the read-grant suites share. Nothing here asserts.
import path from 'node:path';
import { SECRET_DENY } from '../scripts/install/alfred-code-lists.mts';
import { json } from './install-workspace-fixture.mts';

// `p` as a POSIX or Windows host spells it in a rule - the expected side, written out by hand.
export const spelledOf = (p: string): string => (process.platform === 'win32'
    ? `//${p.replace(/\\/g, '/').replace(/^([A-Za-z]):/, (_, d: string) => d.toLowerCase())}` : `/${p}`);
// The stack's secret reads, spelled from the root: `<root>` in the rule's path form.
export const secretRows = (spelled: string): string[] => SECRET_DENY.map((r) => `Read(${spelled}/**/${r.slice('Read('.length, -1)})`);
export const allowRow = (p: string): string => `Read(${spelledOf(p)}/**)`;

export interface Grant { allow: string[], reads: string[], edits: string[] }
// A project's permission rows: the allow list, the Read denies that name a path from the file system root or the home
// folder, and the Edit denies.
export function grantOf(dir: string): Grant
{
    const perms = ((json(path.join(dir, '.claude', 'settings.local.json')) || {}).permissions || {}) as { allow?: string[], deny?: unknown };
    const deny = Array.isArray(perms.deny) ? perms.deny as string[] : [];
    return { allow: perms.allow || [], reads: deny.filter((d) => d.startsWith('Read(/') || d.startsWith('Read(~/')), edits: deny.filter((d) => d.startsWith('Edit(')) };
}
