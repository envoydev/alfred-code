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
import fs, { existsSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND, stampFile as stampIn } from './install/brand.mts';
import { versionTag } from './install/source.mts';
import { SUMMARY_FLAG } from './stamp-compare/summary-constants.mts';
import { summaryLines } from './stamp-compare/summary.mts';

const ENTRY_FILE = fileURLToPath(new URL('./stamp-compare.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

interface Stamp
{
    sha: string | undefined;
    version: string | undefined;
}
interface CompareFile
{
    status: string;
    filename: string;
    previous_filename?: string;
}
interface Compare
{
    files?: CompareFile[];
}

const STACK_PATHS = /^(stack|skills|agents|rules|hooks|templates)\//;

const messageOf = (e: unknown): unknown => (e instanceof Error ? e.message : undefined);

function arg(name: string): string | undefined
{
    const i = process.argv.indexOf(name);
    return i >= 0 ? process.argv[i + 1] : undefined;
}

function readStampFile(file: string): Stamp
{
    try
    {
        const text = fs.readFileSync(file, 'utf8');
        const pick = (key: string): string | undefined => (text.match(new RegExp(`^${key}: (.+)$`, 'm')) || [])[1];
        return { sha: pick('sha'), version: pick('version') };
    }
    catch { return { sha: undefined, version: undefined }; }
}

async function snapshotHead(dir: string): Promise<Stamp>
{
    const rs = readStampFile(path.join(dir, 'RELEASE-SOURCE'));
    if (rs.sha) return rs;
    // A clone fallback has no RELEASE-SOURCE - its git HEAD is the same truth.
    // The one Windows-safe spawn (R105), loaded only on this fallback: a snapshot that lacks it falls through to the
    // version tag. Its stderr is dropped: a plugin-cache snapshot is no repository, and git's 'fatal: not a git
    // repository' reached the update's preflight output.
    try
    {
        const { execCommand } = await import('./install/runtime.mts');
        return { sha: execCommand('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(), version: undefined };
    }
    catch
    {
        // A plugin-cache snapshot has neither: its version tag, the revision the installer stamps from it.
        const tag = versionTag(dir);
        return { sha: tag || undefined, version: tag ? tag.slice(1) : undefined };
    }
}

async function compareFiles(repo: string, base: string, head: string): Promise<Compare>
{
    const fixture = arg('--fixture');   // test injection - the saved compare API JSON
    if (fixture) return JSON.parse(fs.readFileSync(fixture, 'utf8'));
    const res = await fetch(`https://api.github.com/repos/${repo}/compare/${base}...${head}`,
        { headers: { accept: 'application/vnd.github+json', ...(process.env.GITHUB_TOKEN ? { authorization: `Bearer ${process.env.GITHUB_TOKEN}` } : {}) }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`compare API ${res.status}`);
    return res.json();
}

async function main(): Promise<void>
{
    // A 1.x project's stamp keeps its old name until the next update rewrites it: a missing
    // alfred-code.stamp - named, or the default - is read as the 1.x one beside it.
    const named = arg('--stamp');
    const stampFile = named && (path.basename(named) !== BRAND.stamp || fs.existsSync(named))
        ? named
        : stampIn(named ? path.dirname(named) : '.claude').read || named || path.join('.claude', BRAND.stamp);
    const snapshot = arg('--snapshot');
    if (!snapshot) { console.error('usage: stamp-compare.js --snapshot <extracted-repo-dir> [--stamp <stamp-file>] [--repo <owner/name>] [--fixture <compare.json>] [--summary]'); process.exit(1); }
    const repo = arg('--repo') || 'envoydev/alfred-code';

    const stamp = readStampFile(stampFile);
    const head = await snapshotHead(snapshot);
    console.log(`version: ${stamp.version && head.version ? `${stamp.version} -> ${head.version}` : 'unknown'}`);
    console.log(`base: ${stamp.sha || 'unknown'} head: ${head.sha || 'unknown'}`);
    if (!stamp.sha) { console.log('no-stamp'); process.exit(2); }
    if (stamp.sha === head.sha) return;   // same revision - an empty diff, not a failure
    // No RELEASE-SOURCE, git HEAD or version tag: there is no head to compare, so the refresh-only signal.
    if (!head.sha) { console.log('compare-unreachable'); console.error('stamp-compare: the snapshot has no RELEASE-SOURCE, git HEAD or version tag'); process.exit(3); }

    let files: CompareFile[];
    try { files = (await compareFiles(repo, stamp.sha, head.sha)).files || []; }
    catch (e) { console.log('compare-unreachable'); console.error(`stamp-compare: ${messageOf(e)}`); process.exit(3); }

    if (files.length >= 300) console.log('TRUNCATED - the compare API caps at 300 files; this list may be incomplete');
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
}).catch((e: unknown) => { console.log('compare-unreachable'); console.error(`stamp-compare: ${messageOf(e)}`); process.exit(3); });
