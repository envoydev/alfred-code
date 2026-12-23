#!/usr/bin/env node
// The shared apply chain of `/alfred-code:configure` (steps 10 and 11) and `/alfred-code:validate` (steps 10 and 11), as script calls.
//
//   node scripts/apply-plan.js check --repo <snapshot> --selection <raw.json|final.json> [--hooks-answered] [--graph <file>] [--grouped]
//   node scripts/apply-plan.js plan  --repo <snapshot> --installed <installed.json> --selection <selection.txt> --picked <final.json>
//        --scope <scope> --delta-out <file> [--root <project>] [answer flags]
//   node scripts/apply-plan.js report --for configure|validate --log <install.log> --delta <delta.out>
//   node scripts/apply-plan.js final --installed <installed.json> --accepted <accepted.txt> --out <final.json>
//
// `check` closes the selection as `stack-select --emit --check` does, writes `selection.txt` beside its input (nothing else) and prints the
// prerequisite report, then a `blocker:` line per unmet blocker; `--grouped` adds, after those, the closed selection by category with each closure add marked `(added: <reason>)`. `plan` runs the `derive-state --delta` derivation, writes the raw delta
// lines to `--delta-out` (nothing else) and prints `nothing to apply`, or `run:` with the one installer argv quoted for Bash, then the
// `kept-off` and `keep-parked` lines. The argv keeps its `$TMP` unexpanded, in the one literal form the run-dir gate matches.
// The answers the argv rests on are flags of the one `plan` call; `--keep-pins`, `--memory-copy` alone and `--kept-for-child` never make the run.
// `report` prints the post-check lines of the installer's log that each body's grep read, each with its own pattern set.
import fs from 'node:fs';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseAgents, shownAgents } from '../stack/hooks/layout.mts';
import { AGENTS_VALUES } from '../stack/hooks/layout-variables.mts';
import { AGENTS_MINE_TEAM } from './install/agents-mine.mts';
import { delta } from './derive-state-command.mts';
import { instructionsFacts } from './update-preflight-command.mts';
import { applyAccepted, parseAccepted } from './apply-plan/final.mts';
import { AcceptedLineError } from './apply-plan/final-types.mts';
import { GROUPED_FLAG } from './apply-plan/grouped-constants.mts';
import { groupedLines } from './apply-plan/grouped.mts';
import { categoryOf, closeSelection, detectBasics, emitSelectionFile, prereqLines, unknownLine, type Detected, type Graph } from './stack-select-command.mts';

const require = createRequire(import.meta.url);
const ENTRY_FILE = fileURLToPath(new URL('./apply-plan.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

export interface Answers
{
    keepPins: boolean; scopeOf: string[]; docsVersioning?: string; instructionsFile?: string; instructionsAt?: string;
    memory?: string; memoryCopy: boolean; seatsRoute?: string; agents?: string; agentsMine?: string; keptForChild: string[]; otherChanges: number;
}
export interface CheckOptions { repo: string; selection: string; hooksAnswered: boolean; graph?: string; detected?: Detected; grouped?: boolean }
export interface ReportOptions { log: string; delta: string; for: 'configure' | 'validate' }
export interface FinalOptions { installed: string; accepted: string; out: string }
export interface PlanOptions { repo: string; installed: string; selectionTxt: string; picked: string; scope: string; root?: string; deltaOut: string; answers: Answers }

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const readJson = (what: string, file: string): unknown =>
{
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (err) { throw new Error(`cannot read ${what} ${file}: ${(err as NodeJS.ErrnoException).code || (err as Error).message}`); }
};

/** One word or value for Bash: single quotes, a quote inside it as `'\''`. */
export const quoteForBash = (text: string): string => `'${text.replace(/'/g, `'\\''`)}'`;
// A flag value the template shows bare stays bare while it is plain; anything else is quoted.
const bare = (text: string): string => (/^[A-Za-z0-9_@%+=:,./-]+$/.test(text) ? text : quoteForBash(text));

export function check(opts: CheckOptions): { report: string; blockers: string[]; selectionTxt: string }
{
    const graphPath = opts.graph ?? path.join(opts.repo, 'meta', 'stack-graph.json');
    const graph = readJson('graph', graphPath) as Graph;
    const parsed = readJson('selection', opts.selection);
    // A selection is an object of picks: null would fail on its first key, and an array or a scalar would emit the baseline alone.
    if (!isRecord(parsed)) throw new Error(`cannot read selection ${opts.selection}: not a JSON object`);
    const { raw, unknown, closure } = closeSelection(graph, parsed);
    const selectionTxt = path.join(path.dirname(path.resolve(opts.selection)), 'selection.txt');
    fs.writeFileSync(selectionTxt, emitSelectionFile(closure, { hooksAnswered: opts.hooksAnswered }));
    const required = Object.entries(closure.reasons).map(([name, why]) => `required: ${categoryOf(closure, name)} ${name} - ${why}`);
    const prereqs = prereqLines(closure, opts.detected ?? { ...detectBasics(), forgeCli: null });
    const blockers = prereqs.blockers.map((b) => b.need);
    const grouped = opts.grouped === true ? groupedLines(closure, raw) : [];
    return { report: [...unknown.map(unknownLine), ...required, ...prereqs.lines, ...blockers.map((need) => `blocker: ${need}`), ...grouped].join('\n'), blockers, selectionTxt };
}

// The instructions answer against the `instructions-file:` / `instructions:` lines of `update-preflight --offers` for `--root`, from the same
// function: no line to read, `answer=none` or a `split` place make any answer a change; else only a different one is.
function instructionsDiffer(root: string | undefined, answers: Answers): { name: boolean; place: boolean }
{
    let text = '';
    try { text = root ? instructionsFacts(root).join('\n') : ''; } catch { text = ''; }
    const nameNow = /^instructions-file: .*\banswer=(agents|claude|none)\b/m.exec(text)?.[1];
    const placeNow = /^instructions: (none|claude|root|split)\b/m.exec(text)?.[1];
    const differs = (answer: string | undefined, now: string | undefined): boolean => answer !== undefined && (now === undefined || now === 'none' || now === 'split' || now !== answer);
    return { name: differs(answers.instructionsFile, nameNow), place: differs(answers.instructionsAt, placeNow) };
}

export function plan(opts: PlanOptions): { lines: string[] }
{
    const { answers } = opts;
    // The installer's own test of the list (args.mts), so a bad one is refused here and no free text reaches the run line.
    if (answers.agents !== undefined)
    {
        const read = parseAgents(answers.agents);
        if (read.error !== '' || !read.saved) throw new Error(`--agents takes claude, cursor or claude,cursor (got ${shownAgents(answers.agents)})`);
    }
    // One developer's own choice (--agents-mine), refused here as args.mts refuses it.
    if (answers.agentsMine !== undefined)
    {
        if (answers.agentsMine !== AGENTS_MINE_TEAM && !AGENTS_VALUES.includes(answers.agentsMine))
            throw new Error(`--agents-mine takes claude, cursor, claude,cursor or team (got ${shownAgents(answers.agentsMine)})`);
        if (answers.agents !== undefined) throw new Error('--agents-mine and --agents cannot be given together - --agents is the team\'s value, --agents-mine your own');
    }
    const installed = readJson('installed', opts.installed) as Parameters<typeof delta>[0]['installed'];
    const picked = readJson('picked', opts.picked) as Parameters<typeof delta>[0]['picked'];
    const got = delta({ installed, selectionText: fs.readFileSync(opts.selectionTxt, 'utf8'), picked });
    const changes = [...got.add.map((l) => `add ${l}`), ...got.drop.map((l) => `drop ${l}`)];
    const kept = [...got.keptOff.map((l) => `kept-off ${l}`), ...got.keepParked.map((l) => `keep-parked ${l}`)];
    // The raw delta, as `derive-state --delta` prints it: `none` for no change, then the lines the run leaves off.
    fs.writeFileSync(opts.deltaOut, `${[...(changes.length ? changes : ['none']), ...kept].join('\n')}\n`);

    const keep = new Set(answers.keptForChild.map((l) => l.replace(/^drop /, '')));
    const drops = [...got.drop, ...got.keepParked].filter((l) => !keep.has(l));
    const instructions = instructionsDiffer(opts.root, answers);
    // Only what changes the install makes the run: --keep-pins, --memory-copy alone and --kept-for-child never do.
    const runs = changes.length > 0 || answers.scopeOf.length > 0 || answers.docsVersioning !== undefined || instructions.name || instructions.place
        || answers.memory !== undefined || answers.seatsRoute !== undefined || answers.agents !== undefined || answers.agentsMine !== undefined
        || answers.otherChanges > 0;
    if (!runs) return { lines: ['nothing to apply', ...kept] };
    const argv = ['node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo"', `--scope ${bare(opts.scope)}`, '--installed-only',
        ...got.add.map((l) => `--add ${quoteForBash(l)}`), ...drops.map((l) => `--drop ${quoteForBash(l)}`),
        ...(answers.keepPins ? ['--keep-pins'] : []), ...answers.scopeOf.map((s) => `--scope-of ${bare(s)}`),
        ...(answers.docsVersioning !== undefined ? [`--docs-versioning ${bare(answers.docsVersioning)}`] : []),
        ...(instructions.name ? [`--instructions-file ${bare(answers.instructionsFile as string)}`] : []),
        ...(instructions.place ? [`--instructions-at ${bare(answers.instructionsAt as string)}`] : []),
        ...(answers.memory !== undefined ? [`--memory ${bare(answers.memory)}`, ...(answers.memoryCopy ? ['--memory-copy'] : [])] : []),
        ...(answers.seatsRoute !== undefined ? [`--seats-route ${bare(answers.seatsRoute)}`] : []),
        ...(answers.agents !== undefined ? [`--agents ${bare(answers.agents)}`] : []),
        ...(answers.agentsMine !== undefined ? [`--agents-mine ${bare(answers.agentsMine)}`] : [])];
    return { lines: [`run: ${argv.join(' ')}`, ...kept] };
}

/** Validate's final selection: the read-back plus each accepted `+` line, minus each `-` line, written to `out`. Nothing is written when a line is malformed. */
export function final(opts: FinalOptions): { notes: string[]; added: number; removed: number }
{
    const installed = readJson('installed', opts.installed);
    if (!isRecord(installed)) throw new Error(`cannot read installed ${opts.installed}: not a JSON object`);
    let text: string;
    try { text = fs.readFileSync(opts.accepted, 'utf8'); }
    catch (err)
    {
        // A run that accepted no add or remove writes no file: that is an empty list, not a failed read.
        if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw new Error(`cannot read accepted ${opts.accepted}: ${(err as NodeJS.ErrnoException).code || (err as Error).message}`);
        text = '';
    }
    const got = applyAccepted(installed, parseAccepted(text));
    fs.writeFileSync(opts.out, `${JSON.stringify(got.selection, null, 2)}\n`);
    return { notes: got.notes, added: got.added, removed: got.removed };
}

// The two pattern sets of the report's lines: the installer-run lines validate's and configure's reports keep (`report --for`).
// Both keep the lines that say the Cursor rule files were left alone, which a one-line run summary would hide.
const REPORT_PATTERNS = {
    validate: /installed-only: (dropping|--drop|skill .* stays loaded)|plugin disabled|plugin disable failed|scope, not this run|narrower than this run|managed scope|removed \(dropped\)|overwriting a hand-edited copy|agents: .*Cursor rule files? /,
    // Configure's last two: the installer's refusal of an agents answer the walk took.
    configure: /installed-only: (dropping|--drop|skill .* stays loaded)|plugin disabled|plugin disable failed|plugin moved|plugin move failed|scope, not this run|narrower than this run|managed scope|removed \(dropped\)|overwriting a hand-edited copy|agents: .*Cursor rule files? |!! agents: |!! variables: ALFRED_CODE_AGENTS/,
};
const REFRESHED = /installed\/refreshed this run/;
const readLines = (what: string, file: string): string[] =>
{
    try { return fs.readFileSync(file, 'utf8').split(/\r?\n/); }
    catch (err) { throw new Error(`cannot read ${what} ${file}: ${(err as NodeJS.ErrnoException).code || (err as Error).message}`); }
};

export function report(opts: ReportOptions): string[]
{
    const log = readLines('log', opts.log);
    const parked = new Set(readLines('delta', opts.delta).flatMap((l) => (/^keep-parked plugin (\S+)/.exec(l)?.[1] ?? [])));
    const out = opts.for === 'configure' ? log.filter((l) => REFRESHED.test(l)) : [];
    for (const line of log)
    {
        if (!REPORT_PATTERNS[opts.for].test(line)) continue;
        // A `dropping plugin <name>` for a `keep-parked` name is no removal.
        const dropped = /installed-only: dropping plugin (\S+)/.exec(line)?.[1];
        if (dropped !== undefined && parked.has(dropped)) continue;
        out.push(line);
        // Each `--drop <line> not applied - something kept requires it` line is followed by the log's `installed-only: required: <line> ` lines, as `grep -F` reads
        // them. A locked drop has none: the item is not held by anything kept.
        const unapplied = /installed-only: --drop (.+?) not applied - something kept requires it/.exec(line)?.[1];
        if (unapplied !== undefined) out.push(...log.filter((l) => l.includes(`installed-only: required: ${unapplied} `)));
    }
    return out;
}

const USAGE = `usage: node scripts/apply-plan.js check --repo <snapshot> --selection <raw.json|final.json> [--hooks-answered] [--graph <file>] [--grouped]
       node scripts/apply-plan.js plan --repo <snapshot> --installed <installed.json> --selection <selection.txt> --picked <final.json> --scope <scope> --delta-out <file>
            [--root <project>] [--keep-pins] [--scope-of <item>=<scope>]... [--docs-versioning <v>] [--instructions-file <v>] [--instructions-at <v>]
            [--memory <v> [--memory-copy]] [--seats-route <v>] [--agents <list>] [--agents-mine <list|team>] [--kept-for-child '<line>']... [--other-changes <n>|none]
       (--other-changes: a count, or none)
       node scripts/apply-plan.js report --for configure|validate --log <install.log> --delta <delta.out>
       node scripts/apply-plan.js final --installed <installed.json> --accepted <accepted.txt> --out <final.json>`;

export type Parsed = ({ mode: 'check' } & CheckOptions) | ({ mode: 'plan' } & PlanOptions) | ({ mode: 'report' } & ReportOptions) | ({ mode: 'final' } & FinalOptions);

const CHECK_FLAGS = { value: ['--repo', '--selection', '--graph'], bool: ['--hooks-answered', GROUPED_FLAG] };
const REPORT_FLAGS = { value: ['--for', '--log', '--delta'], bool: [] as string[] };
const FINAL_FLAGS = { value: ['--installed', '--accepted', '--out'], bool: [] as string[] };
const PLAN_FLAGS = { value: ['--repo', '--installed', '--selection', '--picked', '--scope', '--delta-out', '--root', '--scope-of', '--docs-versioning', '--instructions-file', '--instructions-at',
    '--memory', '--seats-route', '--agents', '--agents-mine', '--kept-for-child', '--other-changes'], bool: ['--keep-pins', '--memory-copy'] };

/** The flags of one call as a `Parsed`, or the usage text when the call is malformed. */
export function parseArgs(argv: string[]): Parsed | string
{
    const [mode, ...rest] = argv;
    const flags = mode === 'check' ? CHECK_FLAGS : mode === 'plan' ? PLAN_FLAGS : mode === 'report' ? REPORT_FLAGS : mode === 'final' ? FINAL_FLAGS : null;
    if (!flags) return USAGE;
    const values = new Map<string, string[]>();
    const bools = new Set<string>();
    for (let i = 0; i < rest.length; i++)
    {
        const flag = rest[i] as string;
        if (flags.bool.includes(flag)) { bools.add(flag); continue; }
        const value = rest[i + 1];
        if (!flags.value.includes(flag) || value === undefined) return USAGE;
        values.set(flag, [...(values.get(flag) ?? []), value]);
        i += 1;
    }
    const one = (flag: string): string | undefined => values.get(flag)?.[0];
    const many = (flag: string): string[] => values.get(flag) ?? [];
    const need = (...names: string[]): boolean => names.every((n) => one(n) !== undefined);
    const opt = <K extends string>(key: K, flag: string): Partial<Record<K, string>> => (one(flag) !== undefined ? { [key]: one(flag) as string } as Record<K, string> : {});
    if (mode === 'check')
    {
        if (!need('--repo', '--selection')) return USAGE;
        return { mode: 'check', repo: one('--repo') as string, selection: one('--selection') as string, hooksAnswered: bools.has('--hooks-answered'), ...opt('graph', '--graph'), ...(bools.has(GROUPED_FLAG) ? { grouped: true } : {}) };
    }
    if (mode === 'final')
    {
        if (!need('--installed', '--accepted', '--out')) return USAGE;
        return { mode: 'final', installed: one('--installed') as string, accepted: one('--accepted') as string, out: one('--out') as string };
    }
    if (mode === 'report')
    {
        const body = one('--for');
        if (!need('--log', '--delta') || (body !== 'configure' && body !== 'validate')) return USAGE;
        return { mode: 'report', for: body, log: one('--log') as string, delta: one('--delta') as string };
    }
    if (!need('--repo', '--installed', '--selection', '--picked', '--scope', '--delta-out')) return USAGE;
    // 'none' is what the walk's text leads to for no accepted row: it counts as 0.
    const others = one('--other-changes') === 'none' ? '0' : one('--other-changes');
    if (others !== undefined && !/^\d+$/.test(others)) return USAGE;
    const answers: Answers = { keepPins: bools.has('--keep-pins'), scopeOf: many('--scope-of'), ...opt('docsVersioning', '--docs-versioning'), ...opt('instructionsFile', '--instructions-file'),
        ...opt('instructionsAt', '--instructions-at'), ...opt('memory', '--memory'), memoryCopy: bools.has('--memory-copy'), ...opt('seatsRoute', '--seats-route'), ...opt('agents', '--agents'), ...opt('agentsMine', '--agents-mine'),
        keptForChild: many('--kept-for-child'), otherChanges: others === undefined ? 0 : Number(others) };
    return { mode: 'plan', repo: one('--repo') as string, installed: one('--installed') as string, selectionTxt: one('--selection') as string, picked: one('--picked') as string,
        scope: one('--scope') as string, deltaOut: one('--delta-out') as string, ...opt('root', '--root'), answers };
}

export function main(argv: string[]): number
{
    const parsed = parseArgs(argv);
    if (typeof parsed === 'string') { console.error(parsed); return 2; }
    try
    {
        if (parsed.mode === 'check')
        {
            const got = check(parsed);
            console.log(got.report);
            return got.blockers.length ? 1 : 0;
        }
        if (parsed.mode === 'final')
        {
            const got = final(parsed);
            for (const note of got.notes) console.log(note);
            console.log(`final: +${got.added} -${got.removed} -> ${parsed.out}`);
            return 0;
        }
        for (const line of parsed.mode === 'report' ? report(parsed) : plan(parsed).lines) console.log(line);
        return 0;
    }
    catch (err)
    {
        console.error(`apply-plan: ${(err as Error).message}`);
        return err instanceof AcceptedLineError ? 2 : 1;
    }
}

if (IS_MAIN)
{
    // A pipe's write is async on POSIX: blocking first, so process.exit never cuts the output short.
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exit(main(process.argv.slice(2)));
}
