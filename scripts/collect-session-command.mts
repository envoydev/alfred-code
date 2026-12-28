#!/usr/bin/env node
// THE USAGE COLLECTOR - one session's every stack store into one audit bundle, with a receipt (`collected.json`) that
// says what was copied and why each missing store is missing, so an audit never reads a store it never collected as
// zero. Both usage audits call it: the stack's capture-usage-report and this repo's repo-audit-usage.
//
//   node scripts/collect-session.js <transcript.jsonl> --out <session folder>
//        [--project <root>] [--data-root <dir>] [--tmp <dir>]... [--text copy|withhold]
//        [--allow-tracked] [--move-tool-usage]
//
// The stores are the rows of scripts/collect-stores.mts. Every path is resolved from the transcript and the project's
// own files, never from this process's ALFRED_CODE_* env (the session running the collector carries ITS settings).
// Exit 0 on a written bundle, whatever stores were absent; exit 2 on a usage error or a refusal, with nothing written.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { messageOf, parseArgs } from './collect-session/arguments.mts';
import { collect } from './collect-session/collect.mts';
import { USAGE } from './collect-session/constants.mts';

export { UsageError, parseArgs } from './collect-session/arguments.mts';
export { collect } from './collect-session/collect.mts';
export { scanTranscript } from './collect-session/transcript.mts';
export type { Receipt, ReceiptRow } from './collect-session/types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./collect-session.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

function main(argv: string[]): void
{
    let result: { code: number; message: string };
    try { result = collect(parseArgs(argv)); }
    catch (err) { result = { code: 2, message: `collect-session: ${messageOf(err)}\n${USAGE}` }; }
    (result.code === 0 ? process.stdout : process.stderr).write(`${result.message}\n`);
    process.exitCode = result.code;
}

if (IS_MAIN) main(process.argv.slice(2));
