// The one file of the apply chain that touches the outside world (scripts/apply-plan/): it reads each mode's files, calls the logic and writes the one file a mode writes.
import fs from 'node:fs';
import path from 'node:path';
import { delta } from '../derive-state-command.mts';
import { categoryOf, closeSelection, detectBasics, emitSelectionFile, prereqLines, unknownLine, type Graph } from '../stack-select-command.mts';
import { GRAPH_FILE } from '../stack-select/effects.mts';
import { instructionsFacts } from '../update-preflight/project-lines.mts';
import { applyAccepted, parseAccepted } from './final.mts';
import { groupedLines } from './grouped.mts';
import { keptLogLines } from './report.mts';
import { deltaLines, instructionsChange, planLines, refuseBadAgents } from './run-line.mts';
import type { Accepted } from './final-types.mts';
import type { CheckOptions, FinalOptions, PlanOptions, ReportOptions } from './types.mts';
import { isPlainObject, errorCode } from '../core/values.mts';

const cannotRead = (what: string, file: string, err: unknown): Error =>
    new Error(`cannot read ${what} ${file}: ${errorCode(err) ?? (err instanceof Error ? err.message : String(err))}`, { cause: err });

function readText(what: string, file: string): string
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch (err) { throw cannotRead(what, file, err); }
}
function readJson(what: string, file: string): unknown
{
    const text = readText(what, file);
    try { return JSON.parse(text); }
    catch (err) { throw cannotRead(what, file, err); }
}
function readObject(what: string, file: string): Record<string, unknown>
{
    const value = readJson(what, file);
    if (!isPlainObject(value)) throw new Error(`cannot read ${what} ${file}: not a JSON object`);
    return value;
}

/** Closes the selection, writes `selection.txt` beside its input and returns the prerequisite report with a `blocker:` line per unmet blocker. */
export function check(opts: CheckOptions): { report: string; blockers: string[]; selectionTxt: string }
{
    const graph = readJson('graph', opts.graph ?? path.join(opts.repo, 'meta', 'stack-graph.json')) as Graph;
    const { raw, unknown, closure } = closeSelection(graph, readObject('selection', opts.selection));
    const selectionTxt = path.join(path.dirname(path.resolve(opts.selection)), 'selection.txt');
    fs.writeFileSync(selectionTxt, emitSelectionFile(closure, { hooksAnswered: opts.hooksAnswered }));
    const required = Object.entries(closure.reasons).map(([name, why]) => `required: ${categoryOf(closure, name)} ${name} - ${why}`);
    const prereqs = prereqLines(closure, opts.detected ?? { ...detectBasics(), forgeCli: null });
    const blockers = prereqs.blockers.map((blocker) => blocker.need);
    const grouped = opts.grouped === true ? groupedLines(closure, raw) : [];
    return { report: [...unknown.map(unknownLine), ...required, ...prereqs.lines, ...blockers.map((need) => `blocker: ${need}`), ...grouped].join('\n'), blockers, selectionTxt };
}

// The `instructions-file:` and `instructions:` lines of `update-preflight --offers`; '' where the project has none to read, which makes any answer a change.
function instructionsText(root: string | undefined): string
{
    if (root === undefined || root === '') return '';
    try { return instructionsFacts(root).join('\n'); }
    catch { return ''; }
}

/** Derives the delta, writes its raw lines to `deltaOut` and returns the lines to print. A bad agents answer is refused before anything is written. */
export function plan(opts: PlanOptions): { lines: string[] }
{
    refuseBadAgents(opts.answers);
    const installed = readJson('installed', opts.installed) as Parameters<typeof delta>[0]['installed'];
    const picked = readJson('picked', opts.picked) as Parameters<typeof delta>[0]['picked'];
    const derived = delta({ installed, selectionText: readText('selection', opts.selectionTxt), picked });
    fs.writeFileSync(opts.deltaOut, `${deltaLines(derived).join('\n')}\n`);
    return { lines: planLines(derived, opts.scope, opts.answers, instructionsChange(instructionsText(opts.root), opts.answers)) };
}

// A run that accepted no add or remove writes no file: that is an empty list, not a failed read.
function readAccepted(file: string): string
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch (err)
    {
        if (errorCode(err) === 'ENOENT') return '';
        throw cannotRead('accepted', file, err);
    }
}

/** Validate's final selection: the read-back plus each accepted `+` line, minus each `-` line, written to `out`. Nothing is written when a line is malformed. */
export function final(opts: FinalOptions): { notes: string[]; added: number; removed: number }
{
    const accepted = parseAccepted(readAccepted(opts.accepted));
    const { selection, notes, added, removed } = applyAccepted(readObject('installed', opts.installed), accepted);
    const back = backLines(selection, accepted, opts.graph ?? GRAPH_FILE);
    fs.writeFileSync(opts.out, `${JSON.stringify(selection, null, 2)}\n`);
    return { notes: [...notes, ...back], added, removed };
}

// A removed row the closure of the result brings back: the run goes on, and says it. Without the graph the lines are left out, and that is said.
function backLines(selection: Record<string, unknown>, accepted: readonly Accepted[], graphFile: string): string[]
{
    const gone = accepted.filter((a) => a.sign === '-' && a.category !== 'mcp');
    if (gone.length === 0) return [];
    let closure: ReturnType<typeof closeSelection>['closure'];
    try { closure = closeSelection(readObject('graph', graphFile) as unknown as Graph, selection).closure; }
    catch (err) { return [`back: not checked - ${err instanceof Error ? err.message : String(err)}`]; }
    const held = (a: Accepted): boolean => ((closure as unknown as Record<string, string[] | undefined>)[`${a.category}s`] ?? []).includes(a.name);
    return gone.filter(held).map((a) => `back: ${a.category} ${a.name} - ${closure.reasons[a.name] ?? 'every install carries it'}`);
}

const readLines = (what: string, file: string): string[] => readText(what, file).split(/\r?\n/);

export const report = (opts: ReportOptions): string[] => keptLogLines(readLines('log', opts.log), readLines('delta', opts.delta), opts.for);
