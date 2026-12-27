// away-acts-types.mts - the shapes the judge of a harmless act and its parts share. Nothing here runs.
// A flat hook module by contract (HOOK_MODULES).

import type { Env, Payload } from './hook-prelude-types.mts';

export type { Env, Payload };

export type AwayKind = 'read' | 'program' | 'data-file' | 'query' | 'discard' | 'prompt';
// `note` is a key kept for the session; a way whose `unless` key was kept before is a stop, so one act gets one way.
export type AwayVerdict =
    | { answer: 'pass' }
    | { answer: 'way'; way: string; unless?: string; note?: string }
    | { answer: 'stop'; why: string; note?: string };
export interface Entry { name: string; path: string; link: boolean }
export interface AwayTools
{
    /** Milliseconds left of the budget; 0 or less ends the judging in a stop. */
    left(): number;
    /** One git answer inside the budget. It throws where git fails or times out; an empty output is its answer. */
    git(cwd: string, argv: string[]): string;
}
// `act` is `actOf(payload)`, as a parked row holds it, so that a done row and a parked row of one act hold one text.
export interface AwayCall { payload: Payload; guard: string; kind: AwayKind; act: string; judge(tools: AwayTools): AwayVerdict }
// What a walk of a folder leaves out: glob patterns on the entry's name, as `--include`, `--exclude` and `--exclude-dir` take them.
export interface WalkFilter
{
    include: readonly string[];      // files alone; empty: every file
    exclude: readonly string[];      // files
    excludeDir: readonly string[];   // folders, pruned whole
    follow: boolean;                 // the walk follows links (`cp -L`, `grep -R`)
    cap?: number;                    // entries looked at; LOOK_ENTRIES_MAX where absent
}
// One line of AWAY-DONE: an act the judge let pass. It says that the judge passed the act, not that the act ran.
export interface DoneRow { ts: string; guard: string; kind: AwayKind; agent: string; act: string; tool_use_id: string }   // agent and tool_use_id '' where the call has none

// One piece of a word as away-acts-lex.mts reads it: text, a variable, a `$(...)` or a value the shell alone knows (`$?`, `$1`).
export type Segment =
    | { kind: 'lit'; text: string; quoted: boolean }
    | { kind: 'var'; name: string; quoted: boolean }
    | { kind: 'sub'; body: ShellNode; quoted: boolean }
    | { kind: 'special'; quoted: boolean };
export type ShellWord = Segment[];
// `body` and `unread` are a heredoc's: its text, and whether the shell fills a value into it.
export interface ShellRedirect { op: 'read' | 'write' | 'heredoc' | 'herestring'; word: ShellWord | null; body?: string; unread?: boolean }
export type ShellNode =
    | { kind: 'cmd'; assigns: { name: string; value: ShellWord }[]; words: ShellWord[]; redirects: ShellRedirect[]; text: string }
    | { kind: 'list'; items: { node: ShellNode; op: string }[] }
    | { kind: 'pipe'; stages: ShellNode[] }
    | { kind: 'sub'; body: ShellNode; redirects: ShellRedirect[] }
    | { kind: 'group'; body: ShellNode; redirects: ShellRedirect[] }
    | { kind: 'for'; name: string; words: ShellWord[]; body: ShellNode; redirects: ShellRedirect[]; text: string }
    | { kind: 'while'; cond: ShellNode; body: ShellNode; redirects: ShellRedirect[] }
    | { kind: 'if'; lists: ShellNode[]; redirects: ShellRedirect[] };

export interface Redirect { target: string; reads: boolean }
export interface Part
{
    name: string; rawName: string; argv: string[];   // `name` is '' for an assignment alone, whose `inner` is judged; `argv` follows the name
    fed: string;            // the text a heredoc or a `<<<` hands to the command
    cwd: string;            // absolute, after every cd before it
    next: Part[];           // the commands of every later stage of its pipe
    piped: boolean;         // it reads a pipe
    looped: boolean;        // it stands in a loop, or in a loop that reads what a pipe prints
    spoiled: boolean;       // an assignment before it can change which program it is, or what that program reads
    bare: boolean[];        // for each word of `argv`: an unread value stands in it outside quotes
    dash: boolean;          // a glob sign gives it a name that opens with `-`
    redirects: Redirect[];
    inner: Part[];          // the commands of each $(...) and backtick in its words
    names: Part | null;     // the `find` whose paths a loop's `read` puts in its unread words
    linked: boolean;        // `&&` alone stands between it and the cd before it
    text: string;           // as typed
}
// The flags of one reader that pass: a whole word, or a flag with the next word as its value.
export interface FlagRow { bare: RegExp; values: Readonly<Record<string, RegExp>> }
export interface ReadCtx
{
    root: string; scratch: string; home: string;
    hits: readonly string[];           // the paths the guard itself found in this call
    outside(abs: string): boolean;     // not under the project, nor under the scratchpad, nor `/dev/null`, by the typed path and by the real one
    shared(abs: string): boolean; opened(abs: string): boolean;
}
// One `Outside:` or `Act:` line of a plan.
export interface PlanLine { kind: 'read' | 'write' | 'act'; value: string; why: string; line: string }
