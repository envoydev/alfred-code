#!/usr/bin/env node
// The shared apply chain of `/alfred-code:configure` (steps 10 and 11) and `/alfred-code:validate` (steps 10 and 11), as script calls.
//
//   node scripts/apply-plan.js check --repo <snapshot> --selection <raw.json|final.json> [--hooks-answered] [--graph <file>]
//   node scripts/apply-plan.js plan  --repo <snapshot> --installed <installed.json> --selection <selection.txt> --picked <final.json>
//        --scope <scope> --delta-out <file> [--plan-out <file>] [answer flags]
//
// `check` closes the selection as `stack-select --emit --check` does, writes `selection.txt` beside its input (nothing else) and prints the
// prerequisite report, then a `blocker:` line per unmet blocker. `plan` runs the `derive-state --delta` derivation, writes the raw delta
// lines to `--delta-out` (nothing else) and prints `nothing to apply`, or `run:` with the one installer argv quoted for Bash, then the
// `kept-off` and `keep-parked` lines. The argv keeps its `$TMP` unexpanded, in the one literal form the run-dir gate matches.
// The answers the argv rests on are flags of the one `plan` call; `--keep-pins`, `--memory-copy` alone and `--kept-for-child` never make the run.
import fs from 'node:fs';
import { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { delta } from './derive-state-command.mts';
import { categoryOf, closeSelection, detectBasics, emitSelectionFile, prereqLines, unknownLine, type Detected, type Graph } from './stack-select-command.mts';

const require = createRequire(import.meta.url);
const ENTRY_FILE = fileURLToPath(new URL('./apply-plan.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

export interface Answers
{
    keepPins: boolean; scopeOf: string[]; docsVersioning?: string; instructionsFile?: string; instructionsAt?: string;
    memory?: string; memoryCopy: boolean; seatsRoute?: string; keptForChild: string[]; otherChanges: number;
}
export interface CheckOptions { repo: string; selection: string; hooksAnswered: boolean; graph?: string; detected?: Detected }
export interface PlanOptions { repo: string; installed: string; selectionTxt: string; picked: string; scope: string; planOut?: string; deltaOut: string; answers: Answers }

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
    const { unknown, closure } = closeSelection(graph, parsed);
    const selectionTxt = path.join(path.dirname(path.resolve(opts.selection)), 'selection.txt');
    fs.writeFileSync(selectionTxt, emitSelectionFile(closure, { hooksAnswered: opts.hooksAnswered }));
    const required = Object.entries(closure.reasons).map(([name, why]) => `required: ${categoryOf(closure, name)} ${name} - ${why}`);
    const prereqs = prereqLines(closure, opts.detected ?? { ...detectBasics(), forgeCli: null });
    const blockers = prereqs.blockers.map((b) => b.need);
    return { report: [...unknown.map(unknownLine), ...required, ...prereqs.lines, ...blockers.map((need) => `blocker: ${need}`)].join('\n'), blockers, selectionTxt };
}

// The instructions answer against step 1's `instructions-file:` / `instructions:` lines: no line to read, `answer=none` or a `split` place
// make any answer a change; else only a different one is.
function instructionsDiffer(planOut: string | undefined, answers: Answers): { name: boolean; place: boolean }
{
    let text = '';
    try { text = planOut ? fs.readFileSync(planOut, 'utf8') : ''; } catch { text = ''; }
    const nameNow = /^instructions-file: .*\banswer=(agents|claude|none)\b/m.exec(text)?.[1];
    const placeNow = /^instructions: (none|claude|root|split)\b/m.exec(text)?.[1];
    const differs = (answer: string | undefined, now: string | undefined): boolean => answer !== undefined && (now === undefined || now === 'none' || now === 'split' || now !== answer);
    return { name: differs(answers.instructionsFile, nameNow), place: differs(answers.instructionsAt, placeNow) };
}

export function plan(opts: PlanOptions): { lines: string[] }
{
    const { answers } = opts;
    const installed = readJson('installed', opts.installed) as Parameters<typeof delta>[0]['installed'];
    const picked = readJson('picked', opts.picked) as Parameters<typeof delta>[0]['picked'];
    const got = delta({ installed, selectionText: fs.readFileSync(opts.selectionTxt, 'utf8'), picked });
    const changes = [...got.add.map((l) => `add ${l}`), ...got.drop.map((l) => `drop ${l}`)];
    const kept = [...got.keptOff.map((l) => `kept-off ${l}`), ...got.keepParked.map((l) => `keep-parked ${l}`)];
    // The raw delta, as `derive-state --delta` prints it: `none` for no change, then the lines the run leaves off.
    fs.writeFileSync(opts.deltaOut, `${[...(changes.length ? changes : ['none']), ...kept].join('\n')}\n`);

    const keep = new Set(answers.keptForChild.map((l) => l.replace(/^drop /, '')));
    const drops = [...got.drop, ...got.keepParked].filter((l) => !keep.has(l));
    const instructions = instructionsDiffer(opts.planOut, answers);
    // Only what changes the install makes the run: --keep-pins, --memory-copy alone and --kept-for-child never do.
    const runs = changes.length > 0 || answers.scopeOf.length > 0 || answers.docsVersioning !== undefined || instructions.name || instructions.place
        || answers.memory !== undefined || answers.seatsRoute !== undefined || answers.otherChanges > 0;
    if (!runs) return { lines: ['nothing to apply', ...kept] };
    const argv = ['node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo"', `--scope ${bare(opts.scope)}`, '--installed-only',
        ...got.add.map((l) => `--add ${quoteForBash(l)}`), ...drops.map((l) => `--drop ${quoteForBash(l)}`),
        ...(answers.keepPins ? ['--keep-pins'] : []), ...answers.scopeOf.map((s) => `--scope-of ${bare(s)}`),
        ...(answers.docsVersioning !== undefined ? [`--docs-versioning ${bare(answers.docsVersioning)}`] : []),
        ...(instructions.name ? [`--instructions-file ${bare(answers.instructionsFile as string)}`] : []),
        ...(instructions.place ? [`--instructions-at ${bare(answers.instructionsAt as string)}`] : []),
        ...(answers.memory !== undefined ? [`--memory ${bare(answers.memory)}`, ...(answers.memoryCopy ? ['--memory-copy'] : [])] : []),
        ...(answers.seatsRoute !== undefined ? [`--seats-route ${bare(answers.seatsRoute)}`] : [])];
    return { lines: [`run: ${argv.join(' ')}`, ...kept] };
}

const USAGE = `usage: node scripts/apply-plan.js check --repo <snapshot> --selection <raw.json|final.json> [--hooks-answered] [--graph <file>]
       node scripts/apply-plan.js plan --repo <snapshot> --installed <installed.json> --selection <selection.txt> --picked <final.json> --scope <scope> --delta-out <file>
            [--plan-out <file>] [--keep-pins] [--scope-of <item>=<scope>]... [--docs-versioning <v>] [--instructions-file <v>] [--instructions-at <v>]
            [--memory <v> [--memory-copy]] [--seats-route <v>] [--kept-for-child '<line>']... [--other-changes <n>]`;

export type Parsed = ({ mode: 'check' } & CheckOptions) | ({ mode: 'plan' } & PlanOptions);

const CHECK_FLAGS = { value: ['--repo', '--selection', '--graph'], bool: ['--hooks-answered'] };
const PLAN_FLAGS = { value: ['--repo', '--installed', '--selection', '--picked', '--scope', '--delta-out', '--plan-out', '--scope-of', '--docs-versioning', '--instructions-file', '--instructions-at',
    '--memory', '--seats-route', '--kept-for-child', '--other-changes'], bool: ['--keep-pins', '--memory-copy'] };

/** The flags of one call as a `Parsed`, or the usage text when the call is malformed. */
export function parseArgs(argv: string[]): Parsed | string
{
    const [mode, ...rest] = argv;
    const flags = mode === 'check' ? CHECK_FLAGS : mode === 'plan' ? PLAN_FLAGS : null;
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
        return { mode: 'check', repo: one('--repo') as string, selection: one('--selection') as string, hooksAnswered: bools.has('--hooks-answered'), ...opt('graph', '--graph') };
    }
    if (!need('--repo', '--installed', '--selection', '--picked', '--scope', '--delta-out')) return USAGE;
    const others = one('--other-changes');
    if (others !== undefined && !/^\d+$/.test(others)) return USAGE;
    const answers: Answers = { keepPins: bools.has('--keep-pins'), scopeOf: many('--scope-of'), ...opt('docsVersioning', '--docs-versioning'), ...opt('instructionsFile', '--instructions-file'),
        ...opt('instructionsAt', '--instructions-at'), ...opt('memory', '--memory'), memoryCopy: bools.has('--memory-copy'), ...opt('seatsRoute', '--seats-route'),
        keptForChild: many('--kept-for-child'), otherChanges: others === undefined ? 0 : Number(others) };
    return { mode: 'plan', repo: one('--repo') as string, installed: one('--installed') as string, selectionTxt: one('--selection') as string, picked: one('--picked') as string,
        scope: one('--scope') as string, deltaOut: one('--delta-out') as string, ...opt('planOut', '--plan-out'), answers };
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
        for (const line of plan(parsed).lines) console.log(line);
        return 0;
    }
    catch (err) { console.error(`apply-plan: ${(err as Error).message}`); return 1; }
}

if (IS_MAIN)
{
    // A pipe's write is async on POSIX: blocking first, so process.exit never cuts the output short.
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exit(main(process.argv.slice(2)));
}
