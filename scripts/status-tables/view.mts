// The workspace view of a table - a child's `from` column and its ignored rows - and the core's row of the plugin listing. Pure.
import type { PluginRow, WorkspaceView } from './types.mts';
import { CORE_PLUGIN } from '../../stack/hooks/hook-prelude-constants.mts';

// A child's `from` column: `own` for a row the `own:` line names, `ignored` for one the `ignored:` line names, else `from root`.
export const fromOf = (view: WorkspaceView, category: string, name: string): string =>
    (view.own.has(`${category} ${name}`) ? 'own' : view.ignored.includes(`${category} ${name}`) ? 'ignored' : 'from root');
export const withFrom = (view: WorkspaceView, head: string[], rows: string[][], category: string, nameOf: (cell: string) => string = (cell) => cell): { head: string[]; rows: string[][] } =>
    (view.child ? { head: [head[0] as string, 'from', ...head.slice(1)], rows: rows.map((r) => [r[0] as string, fromOf(view, category, nameOf(r[0] as string)), ...r.slice(1)]) } : { head, rows });
// The rows a child lists though they are not installed: each `ignored:` entry of the category that no row has.
export const ignoredNames = (view: WorkspaceView, category: string, have: string[]): string[] =>
    (view.child ? view.ignored.filter((i) => i.startsWith(`${category} `)).map((i) => i.slice(category.length + 1)).filter((n) => !have.includes(n)) : []);

/** The core's row of a listing, an enabled one first, and whether any is enabled. */
export function coreOf(listing: PluginRow[]): { row: PluginRow | undefined; on: boolean }
{
    const rows = listing.filter((r) => r.name === CORE_PLUGIN);
    const enabled = rows.find((r) => r.enabled);
    return { row: enabled ?? rows[0], on: enabled !== undefined };
}
