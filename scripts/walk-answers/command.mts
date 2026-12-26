#!/usr/bin/env node
// WALK-ANSWERS - what the setup walks keep of the user's answers, in `<data root>/state/walk-answers.json`.
//
//   node scripts/walk-answers.js check  --root <dir> --found <found.json>
//   node scripts/walk-answers.js check  --root <dir> --rows <agents-md.out>
//   node scripts/walk-answers.js record --root <dir> --found <found.json>
//   node scripts/walk-answers.js record --root <dir> --rows <agents-md.out>
//   node scripts/walk-answers.js record --root <dir> --run-here [<session-id>]   (bare: CLAUDE_CODE_SESSION_ID)
//
// `check --found` prints `stacks: confirmed <date> - <set>` when the scan's set equals the one the user confirmed, else
// `stacks: ask - <set>`. `check --rows` prints the check rows not left before, as printed, then `left-before: <n>`.
// `record` writes the answer and prints one line. A missing or garbage record reads as empty. Exit 2 on a usage error.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SESSION_ID_RE } from '../context-gate/constants.mts';
import { SESSION_ENV } from '../install/run-session-constants.mts';
import { rowKey, readAnswers, today, writeAnswers } from './store.mts';
import { rowsOf, stacksLine, unseenRows } from './check.mts';
import { COMMANDS, EXIT, FLAG, USAGE } from './constants.mts';
import type { Args, Env, Out, WalkAnswers } from './types.mts';
import { readTextOrNull } from '../core/disk-reads.mts';

const ENTRY_FILE = fileURLToPath(new URL('../walk-answers.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

// `--run-here` with no value after it takes the session id from CLAUDE_CODE_SESSION_ID (unset reads as ''): the walk text
// spells the flag bare, since a call that expands a variable is a call the run-dir gate does not pass.
function parseArgs(argv: readonly string[], env: Env): Args | null
{
    const [command, ...rest] = argv;
    const known = COMMANDS.find((name) => name === command);
    if (known === undefined) return null;
    const values = new Map<string, string>();
    for (let at = 0; at < rest.length; at += 2)
    {
        const flag = rest[at] ?? '';
        let value = rest[at + 1];
        if (flag === FLAG.runHere && (value === undefined || value.startsWith('--')))
        {
            value = env[SESSION_ENV] ?? '';
            at--;
        }
        if (!Object.values(FLAG).some((name) => name === flag) || value === undefined || values.has(flag)) return null;
        values.set(flag, value);
    }
    const root = values.get(FLAG.root);
    if (root === undefined) return null;
    const args: Args = { command: known, root: path.resolve(root) };
    const found = values.get(FLAG.found);
    const rows = values.get(FLAG.rows);
    const runHere = values.get(FLAG.runHere);
    if (found !== undefined) args.found = found;
    if (rows !== undefined) args.rows = rows;
    if (runHere !== undefined) args.runHere = runHere;
    // One answer a call; `check` has no run-here form.
    if ([found, rows, runHere].filter((value) => value !== undefined).length !== 1) return null;
    return known === 'check' && runHere !== undefined ? null : args;
}

// The scan's `stacks` list from a found.json, or null when the file is unreadable or has no such list.
function stacksOf(file: string): string[] | null
{
    const text = readTextOrNull(file);
    if (text === null) return null;
    try
    {
        const data = JSON.parse(text) as { stacks?: unknown };
        return Array.isArray(data.stacks) && data.stacks.every((name) => typeof name === 'string') ? data.stacks as string[] : null;
    }
    catch { return null; }
}

const addAll = (list: readonly string[], more: readonly string[]): string[] => [...new Set([...list, ...more])];

function recordRun(args: Args, answers: WalkAnswers, out: Out): number
{
    if (args.found !== undefined)
    {
        const stacks = stacksOf(args.found);
        if (stacks === null) { out(`walk-answers: ${args.found} holds no stacks list`); return EXIT.usage; }
        writeAnswers(args.root, { ...answers, stacks: { set: [...new Set(stacks)].sort(), at: today() } });
        out(`recorded: stacks ${stacks.length ? stacks.join(', ') : 'none'}`);
    }
    else if (args.rows !== undefined)
    {
        const text = readTextOrNull(args.rows);
        if (text === null) { out(`walk-answers: ${args.rows} is unreadable`); return EXIT.usage; }
        const keys = rowsOf(text).map(rowKey);
        writeAnswers(args.root, { ...answers, leftRows: addAll(answers.leftRows, keys) });
        out(`recorded: ${keys.length} left rows`);
    }
    else
    {
        const id = args.runHere ?? '';
        // An unset variable arrives as an empty word: nothing to record, and no failure for the walk.
        if (!SESSION_ID_RE.test(id)) { out('recorded: no run-here (no valid session id)'); return EXIT.ok; }
        writeAnswers(args.root, { ...answers, runHere: addAll(answers.runHere, [id]) });
        out('recorded: run here');
    }
    return EXIT.ok;
}

function checkRun(args: Args, answers: WalkAnswers, out: Out): number
{
    if (args.found !== undefined)
    {
        const stacks = stacksOf(args.found);
        if (stacks === null) { out(`walk-answers: ${args.found} holds no stacks list`); return EXIT.usage; }
        out(stacksLine(answers, stacks));
        return EXIT.ok;
    }
    const text = readTextOrNull(args.rows ?? '');
    if (text === null) { out(`walk-answers: ${args.rows ?? ''} is unreadable`); return EXIT.usage; }
    for (const line of unseenRows(text, answers.leftRows, rowKey)) out(line);
    return EXIT.ok;
}

export function run(argv: readonly string[], out: Out = (line) => process.stdout.write(`${line}\n`), env: Env = process.env): number
{
    const args = parseArgs(argv, env);
    if (args === null)
    {
        console.error(USAGE);
        return EXIT.usage;
    }
    const answers = readAnswers(args.root);
    return args.command === 'check' ? checkRun(args, answers, out) : recordRun(args, answers, out);
}

if (IS_MAIN) process.exitCode = run(process.argv.slice(2));
