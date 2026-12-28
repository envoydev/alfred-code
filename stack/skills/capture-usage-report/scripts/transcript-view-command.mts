#!/usr/bin/env node
// transcript-view-command.mts - the usage audit's one reader of a session transcript, run through transcript-view.js, so a bundle's author reads rows instead of
// writing a helper script for each question. One transcript row is one JSONL line and can carry a 50k-token tool result,
// so every view is bounded and numbered by LINE (`L<n>`, 1-based - the locator `analyze-usage.js --check-report` resolves).
//
//   node transcript-view.js pack <transcript> <usage.json> [--out <file>] [--max <chars>]
//   node transcript-view.js timeline <transcript> [--from <L>] [--to <L>]
//   node transcript-view.js show <transcript> <L>[,<L>|<a>-<b>...] [--chars <n>]
//   node transcript-view.js grep <transcript> <regex> [--role user|assistant|result]
//
// pack: the evidence a report's judgment sections cite, gathered in one call - the typed prompts, every ask with its
// answer, the skill and command runs, the errored tool results (the session's and its seats', from `subagents/` beside
// the transcript), and, for each moment the analyzer's --json flagged (context spikes, cache misses, green claims with no
// check, unchecked commits, compaction re-reads, the largest tool results), that row and the three before it.
// Why: the 2026-10-17 usage audit's 69 bundle authors spent 44% of their calls (about 1,900) digging rows out by hand,
// each through a script of its own (a timeline, an ask list, an error list, a grep of the assistant text), and every
// call re-sent the author's whole context.
//
// Prints to stdout (or --out); exit 0, or 2 on a usage error or an unreadable transcript. Node built-ins only.
import path from 'node:path';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Row } from './transcript-view-types.mts';
import { LIMIT, ROLE, USAGE } from './transcript-view-constants.mts';
import { UsageError } from './transcript-view-rows.mts';
import { grep, show, timeline } from './transcript-view-views.mts';
import { pack } from './transcript-view-pack.mts';
import { print, refuse, seatsOf, transcriptRows, usageReport, writeOut } from './transcript-view-effects.mts';

const ENTRY_FILE = fileURLToPath(new URL('./transcript-view.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

function option(args: string[], name: string): string | undefined
{
    const at = args.indexOf(name);
    return at < 0 ? undefined : args[at + 1];
}

// A number flag's value; `fallback` where the flag is absent, is no number or is 0.
const numberOption = (args: string[], name: string, fallback: number): number => Number(option(args, name) ?? fallback) || fallback;

function packed(file: string, rows: Row[], rest: string[]): string
{
    const usageFile = rest[0] && !rest[0].startsWith('--') ? rest[0] : null;
    const usage = usageFile ? usageReport(usageFile) : null;
    const text = pack({ name: path.basename(file), rows, usage, seats: seatsOf(file), max: Math.max(LIMIT.packFloor, numberOption(rest, '--max', LIMIT.pack)) });
    const dest = option(rest, '--out');
    if (!dest) return text;
    writeOut(dest, text);
    return `transcript-view: wrote ${dest} (${text.length} chars)\n`;
}

function view(argv: string[]): string
{
    const [command, file, ...rest] = argv;
    if (!command || !file || command === '--help' || command === '-h') throw new UsageError('a command and a transcript are required');
    const rows = transcriptRows(file);
    const [subject] = rest;
    if (command === 'pack') return packed(file, rows, rest);
    if (command === 'timeline') return `${timeline(rows, numberOption(rest, '--from', 1), numberOption(rest, '--to', Infinity))}\n`;
    if (command === 'show')
    {
        if (!subject) throw new UsageError('show needs a line spec');
        return `${show(rows, subject, Math.max(LIMIT.showFloor, numberOption(rest, '--chars', LIMIT.show)))}\n`;
    }
    if (command === 'grep')
    {
        if (!subject) throw new UsageError('grep needs a regex');
        const role = option(rest, '--role') || null;
        if (role && !ROLE.test(role)) throw new UsageError(`bad --role '${role}'`);
        return `${grep(rows, subject, role)}\n`;
    }
    throw new UsageError(`unknown command '${command}'`);
}

function main(argv: string[]): void
{
    let text: string;
    try { text = view(argv); }
    catch (e)
    {
        if (e instanceof UsageError) refuse(`transcript-view: ${e.message}\n${USAGE}`);
        throw e;
    }
    print(text);
}

if (IS_MAIN) main(process.argv.slice(2));
