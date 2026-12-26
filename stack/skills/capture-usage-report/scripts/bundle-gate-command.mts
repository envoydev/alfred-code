#!/usr/bin/env node
// bundle-gate-command.mts - the usage audit's per-bundle gate, run through bundle-gate.js once after EACH bundle closes: it says whether the batch
// runs the next bundle or closes here, and (with --summary) rewrites SUMMARY.md's bundle list from the bundles on disk.
//
//   node <snapshot>/stack/skills/capture-usage-report/scripts/bundle-gate.js --done <n> [--summary <usage-report dir>] [--bundles <rel>=<dir>]...
//       [--transcript <file>]
//
// The batch closes at 12 bundles, the bound, OR at the first bundle boundary whose context is past this install's
// fresh-session trigger, or would be after one more bundle at this run's largest growth between boundaries (its own
// earlier readings in the transcript, `largestGrowth`). The trigger and the context come from the stack's own fresh-session engine
// (`stack/hooks/fresh-session.mts` beside this snapshot), so the gate reads what the Stop offer reads: the same window
// table, the same per-tier variables, the same `ctx > trigger`. The live transcript is `--transcript`, else the file
// named by CLAUDE_CODE_SESSION_ID (set in every tool shell) under the account's projects folder.
// Why: a 12-bundle single-turn run on a 1M window crossed the 400k trigger after bundle 4 and ran on to 719.5k - no
// Stop and no compaction came to offer a fresh session, and 48.15M of its 68.6M cache-read sat at or above 400k
// (audit 2026-10-11, session 5e550054).
//
// --summary: the block between the bundle-gate markers in <dir>/SUMMARY.md is replaced with one row per bundle folder
// that holds a report-usage.md - session, start date (the Environment 'Session window' row), headline verdict (the
// Verdict table's 'worked as intended' cells) and bundle path; a report still carrying FILL IN reads 'in progress'.
// Everything outside the markers is the run's own and is kept; a file with no block gets it appended, and a missing
// file is created holding the block alone. A row per bundle is a mechanism, where 'rewrite it after each bundle' was a reminder the same run
// skipped for 7 bundles (audit 2026-10-11, session 5e550054).
// --bundles <rel>=<dir> (repeatable, W2): a run at a workspace root reads each project's own usage-report folder - the rows
// come from those folders alone, each with a leading project cell, its bundle path written from the SUMMARY's folder.
//
// Prints one BUNDLE-GATE line (and a SUMMARY line with --summary); exit 0, or 2 on a usage error. Node built-ins only.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { EXIT_CODE, USAGE, WHOLE_NUMBER } from './bundle-gate-constants.mts';
import { gateLine, parseArgs } from './bundle-gate-line.mts';
import { contextReading, printError, printLines, writeSummary } from './bundle-gate-effects.mts';

const ENTRY_FILE = fileURLToPath(new URL('./bundle-gate.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

function main(argv: string[]): number
{
    const args = parseArgs(argv);
    if (!args || args.done === undefined || !WHOLE_NUMBER.test(args.done)) { printError(USAGE); return EXIT_CODE.usage; }
    const lines = [gateLine(Number(args.done), () => contextReading(args.transcript))];
    if (args.summary !== undefined) lines.push(writeSummary(args.summary, args.bundles));
    printLines(lines);
    return EXIT_CODE.ok;
}

if (IS_MAIN) process.exitCode = main(process.argv.slice(2));
