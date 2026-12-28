// The plan's project rows as text. Pure.
import { field } from './arguments.mts';
import { TABLE_HEAD } from './constants.mts';
import type { PlanEntry } from './types.mts';

export const csv = (lines: string[]): string => (lines.length ? lines.join(',') : '-');
export const entryLine = (entry: PlanEntry): string => `project: ${field(entry.rel)}\tscope=${entry.scope}\tversion=${entry.version}\tadd=${entry.add}\tdrop=${entry.drop}`;

// F24 (the 2026-10-28 workspace run): update-workspace.md asked for the project rows as one table and the model built it
// by hand. The plan prints it, ending on a `total:` line the paste gate (guard-layer-table.js) proves before update asks.
export function renderPlanTable(entries: PlanEntry[]): string[]
{
    const rows = [TABLE_HEAD, ...entries.map((e) => [e.rel, e.scope, e.version, e.add, e.drop, e.asks.length ? e.asks.join('; ') : '-'])];
    const widths = TABLE_HEAD.map((_, column) => Math.max(...rows.map((row) => (row[column] ?? '').length)));
    return [...rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column] ?? 0)).join(' | ').trimEnd()), `total: ${entries.length} projects`];
}
