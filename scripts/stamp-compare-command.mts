#!/usr/bin/env node
// stamp-compare.js - the stamp-vs-snapshot delta the guided commands report.
//
// Reads the install's alfred-code.stamp (the commit + version the install was
// copied from) and the snapshot's RELEASE-SOURCE (or the clone's git HEAD),
// asks the GitHub compare API what changed between them, and prints a compact
// line contract the update/configure commands consume verbatim - so the model
// never parses raw API JSON and the compare logic has ONE home:
//
//   version: 0.2.17 -> 0.2.19        (or 'version: unknown' when either side lacks one)
//   base: <sha> head: <sha>
//   TRUNCATED - ...                  (only when the API capped at 300 files)
//   <status>\t<path>[\t<- <old-path>]   filtered to stack-owned paths
//   <category>: <n> - <names>        one line per category with a change, after the status lines (only with --summary)
//
// Exit codes the caller branches on: 0 = compare done; 2 = no stamp (prints
// 'no-stamp'); 3 = compare unreachable (prints 'compare-unreachable'). Both
// non-zero paths are refresh-only signals, never errors that stop an update;
// a usage error exits 1 so it can never read as the no-stamp signal.
// GITHUB_TOKEN (optional) authenticates the compare: a private fork's repo
// 404s without it, and the anonymous limit is 60 requests an hour.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DEFAULT_REPO, EXIT, FILE_CAP, NO_STAMP, STACK_PATHS, UNREACHABLE, USAGE } from './stamp-compare/constants.mts';
import { compareFiles, readStampFile, snapshotHead, stampPath } from './stamp-compare/effects.mts';
import { SUMMARY_FLAG } from './stamp-compare/summary-constants.mts';
import { summaryLines } from './stamp-compare/summary.mts';
import type { CompareFile } from './stamp-compare/types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./stamp-compare.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

const messageOf = (e: unknown): unknown => (e instanceof Error ? e.message : undefined);

function arg(name: string): string | undefined
{
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : undefined;
}

// The refresh-only signal of a compare that cannot be made.
function unreachable(why: unknown): never
{
    console.log(UNREACHABLE);
    console.error(`stamp-compare: ${why}`);
    process.exit(EXIT.unreachable);
}

async function main(): Promise<void>
{
    const snapshot = arg('--snapshot');
    if (!snapshot) { console.error(USAGE); process.exit(EXIT.usage); }
    const repo = arg('--repo') || DEFAULT_REPO;

    const stamp = readStampFile(stampPath(arg('--stamp')));
    const head = await snapshotHead(snapshot);
    console.log(`version: ${stamp.version && head.version ? `${stamp.version} -> ${head.version}` : 'unknown'}`);
    console.log(`base: ${stamp.sha || 'unknown'} head: ${head.sha || 'unknown'}`);
    if (!stamp.sha) { console.log(NO_STAMP); process.exit(EXIT.noStamp); }
    if (stamp.sha === head.sha) return;   // same revision - an empty diff, not a failure
    // No RELEASE-SOURCE, git HEAD or version tag: there is no head to compare, so the refresh-only signal.
    if (!head.sha) unreachable('the snapshot has no RELEASE-SOURCE, git HEAD or version tag');

    let files: CompareFile[];
    try { files = (await compareFiles(repo, stamp.sha, head.sha, arg('--fixture'))).files || []; }
    catch (e) { unreachable(messageOf(e)); }

    if (files.length >= FILE_CAP) console.log(`TRUNCATED - the compare API caps at ${FILE_CAP} files; this list may be incomplete`);
    const listed = files.filter((f) => STACK_PATHS.test(f.filename) || (f.previous_filename && STACK_PATHS.test(f.previous_filename)));
    for (const f of listed)
        console.log(f.status + '\t' + f.filename + (f.previous_filename ? '\t<- ' + f.previous_filename : ''));
    // --summary: the listed changes counted by category, after the status lines.
    if (process.argv.includes(SUMMARY_FLAG)) for (const line of summaryLines(listed)) console.log(line);
}

// The command runs only when stamp-compare.js is the process's entry, so a module that loads this file starts no fetch.
if (IS_MAIN) Promise.resolve().then(async () =>
{
    (await import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    await main();
}).catch((e: unknown) => unreachable(messageOf(e)));
