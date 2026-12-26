// The scan budget, the temp roots, the timed-out ask, the tool results and the review words the commit gate reads.
// A part of hook-prelude.mts.

import type { SpawnSyncOptions } from 'node:child_process';
import fs from 'node:fs';
import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { WALK_TAIL_BYTES } from './hook-prelude-constants.mts';
import type { Env, GitSafeOptions, Review, Row, ScanBudget, SnapshotLimits, SnapshotOptions, SnapshotWhere, ToolResult } from './hook-prelude-constants.mts';
import { layout } from './hook-prelude-layout.mts';
import { envOf } from './hook-prelude-gates.mts';
import { linesWith, rowOf } from './hook-prelude-transcript.mts';
import { sweepStale } from './hook-prelude-stop.mts';
import { createRequire } from 'node:module';
import type * as QualityArgs from './quality-args.mts';

const require = createRequire(import.meta.url);
type Reader = Pick<typeof QualityArgs, 'PARTS' | 'QUALITY_TOPICS' | 'isResume' | 'namedParts' | 'partsOf'>;
// quality-args.mts is loaded so that a missing, empty or broken one leaves the gate STRICTER, never silent: no result line
// and no receipt word names a type, so a loop proves none, and a capture runs every one. A static import would end the hook.
function reader(): Reader
{
    try
    {
        const got = require('./quality-args.mts') as Reader;
        if (got.PARTS && got.QUALITY_TOPICS && [got.isResume, got.namedParts, got.partsOf].every((read) => typeof read === 'function')) return got;
    }
    catch { /* the stand-in below */ }
    const parts = ['architecture-quality', 'code-quality', 'test-coverage-quality'];
    return { PARTS: parts, QUALITY_TOPICS: Object.fromEntries(parts.map((part) => [part, [part]])), isResume: () => false, namedParts: () => [], partsOf: () => [...parts] };
}
const { PARTS, QUALITY_TOPICS, isResume, namedParts, partsOf } = reader();

// THE SCAN BUDGET - how much a guard reads before it stops and judges the rest UNREAD, the one home every guard reads
// (2.1.6 re-verify 3 R3-M3, R3-m4). A shell command a guard judges can carry scripts it reads from disk, git aliases it
// expands, and scripts nested in scripts. Two limits bound it, both counts of WORK, never elapsed time - a verdict must
// not depend on how loaded the machine is (a wall-clock budget failed its own tests at a load average of 58):
// - bytes: the characters scanned - each text is charged before it is parsed (`take`): the command, every script read
//   from disk, every alias pass. The parsers are linear, so the count bounds the time on every machine;
// - depth: scripts nested in scripts (`deep`).
// - gitJudged: the destructive git calls the rm guard asks git about, one to three spawns each (`judge`); the rest of a
//   command that holds more is read as one whole-tree discard, never let through (2.1.6 seam review m4).
// Past either, `why` names the limit and the caller judges what is left CONSERVATIVELY - asked or gated like an alias
// that cannot be read, never let through: the verdict must not flip to allowed on size alone (a 1.1MB script writing
// outside was allowed where the same text at 0.99MB was denied, re-verify 3).
export const SCAN_LIMITS = Object.freeze({ bytes: 8 * 1024 * 1024, depth: 3, gitJudged: 48 });
export function scanBudget(limits: Partial<typeof SCAN_LIMITS> = {}): ScanBudget
{
    const lim = { ...SCAN_LIMITS, ...limits };
    let bytes = 0;
    let judged = 0;
    let why = '';
    return {
        limits: lim,
        take(n)
        {
            bytes += Math.max(0, Number(n) || 0);
            if (!why && bytes > lim.bytes) why = `the ${lim.bytes}-byte scan budget`;
            return !why;
        },
        over: () => !!why,
        deep: (depth) => depth >= lim.depth,
        judge: () => ++judged <= lim.gitJudged,
        get why() { return why; },
        get bytes() { return bytes; },
    };
}
// The temp roots a scratch write or a scratch commit lands under, realpathed: os.tmpdir(), and the harness's per-user
// scratch root /tmp/claude-<uid> with its macOS /private spelling (POSIX only). One home for guard-ungated-commit.js's
// scratch-commit rule and docs-session.js's scratch-write rule (usage audit 2026-11-03 U27-2).
export function tempRoots(): string[]
{
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    const realOr = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
    return [...new Set([os.tmpdir(), ...(uid != null ? [`/tmp/claude-${uid}`, `/private/tmp/claude-${uid}`] : [])].map(realOr))];
}
// GIT FROM A HOOK (audit 2026-10-20 H2) - the one spawn shape for every git a hook runs. A hook runs before the
// permission prompt, often in a repository the model only NAMED (a Read of a file in a sibling clone, a `cd` into a
// downloaded tree): a `core.fsmonitor` that repository's own config names is a program git starts on any status-like
// read, and an optional lock is a write. `gitSafe(argv, opts)` returns spawnSync / execFileSync's arguments with both
// switched off: `spawnSync(...gitSafe(['status'], { cwd }))`. The engines copied without this file (docs.js,
// history.js) spell the same two inline; a test sweeps every hook file for a git spawn that does neither.
const GIT_SAFE_CONFIG = Object.freeze(['-c', 'core.fsmonitor=false']);
// The options come back with their own type, so an `encoding` given selects execFileSync's string result.
export function gitSafe<O extends SpawnSyncOptions>(argv: string[], opts: O): [string, string[], Omit<O, 'env' | 'windowsHide'> & GitSafeOptions];
export function gitSafe(argv: string[]): [string, string[], GitSafeOptions];
export function gitSafe(argv: string[], opts: SpawnSyncOptions = {}): [string, string[], SpawnSyncOptions & GitSafeOptions]
{
    // windowsHide: a console window flashes on Windows without it
    return ['git', [...GIT_SAFE_CONFIG, ...argv], { ...opts, env: { ...(opts.env || process.env), GIT_OPTIONAL_LOCKS: '0' }, windowsHide: true }];
}
export function askTimeoutMarker(sessionId: unknown, env: Env = process.env): string
{
    const part = String(sessionId || 'nosession').replace(/[^\w.-]/g, '_').slice(-80);
    return path.join(envOf(env, 'HOOK_LOG_DIR') || os.tmpdir(), `alfred-ask-timeout-${part}`);
}
// THE TOOL RESULT OF ONE CALL, read from the transcript's tail (the walk's byte budget, the raw-needle reader of the
// typed-row judges above). `{ found: true, isError, text }` for the newest row whose `tool_result` block carries the id; `{ found:
// false }` for no id, no file, an unreadable or torn one, or a result older than the tail (`tailBytes`, the walk's budget by default) - it never throws. `declinedByUser`
// is Claude Code's own rejection of a permission prompt: an error result that opens 'The user doesn't want to proceed with
// this tool use. The tool use was rejected' (read from real transcripts, 2026-11-26; the prompt of a hook `ask` ends the same
// way). The words are the host's, so a deny a hook wrote - 'hook error', 'Blocked: ' - is none.
const TOOL_RESULT_NOT_FOUND: ToolResult = Object.freeze({ found: false });
const DECLINED_OPENING_RE = /^\s*The user doesn['\u2019]t want to proceed with this tool use\. The tool use was rejected/;
export function toolResultOf(transcriptPath: unknown, toolUseId: unknown, { tailBytes = WALK_TAIL_BYTES }: { tailBytes?: number } = {}): ToolResult
{
    try
    {
        if (!transcriptPath || typeof transcriptPath !== 'string' || !toolUseId || typeof toolUseId !== 'string') return TOOL_RESULT_NOT_FOUND;
        const size = fs.statSync(transcriptPath).size;
        let found: ToolResult | null = null;
        linesWith(transcriptPath, [`"tool_use_id":${JSON.stringify(toolUseId)}`], (line) =>
        {
            const row = rowOf(line);
            const content = row && row.type === 'user' && row.message && row.message.content;
            const block = Array.isArray(content) ? content.find((b) => b && b.type === 'tool_result' && b.tool_use_id === toolUseId) : null;
            if (!block) return;
            const text = typeof block.content === 'string' ? block.content : Array.isArray(block.content) ? block.content.map((x: { text?: unknown } | null) => (x && typeof x.text === 'string' ? x.text : '')).join('') : '';
            found = { found: true, isError: block.is_error === true, text };
        }, Math.max(0, size - tailBytes));
        return found || TOOL_RESULT_NOT_FOUND;
    }
    catch { return TOOL_RESULT_NOT_FOUND; }
}
export const declinedByUser = (result: ToolResult | null | undefined): boolean => Boolean(result && result.found && result.isError === true && typeof result.text === 'string' && DECLINED_OPENING_RE.test(result.text));
// A REVIEW, whatever its spelling - the one home of these words since 2026-10-22, when the session-start guard began to
// snapshot a review the commit guard judges. Every rename of a review (a 1.x `project-` name, the 2.0.0 `alfred-` prefix,
// a loop's older word order) kept the words that say what it reviews, so the kind is read from those words - never from
// a copy of the old names, which live only in the manifest's renamed map (guard-commit-gate.test.mts runs each of its
// review rows through the gate). A loop needs `loop` in its name: a capture of the same words is no review.
export const bareSkill = (s: unknown): string => String(s || '').trim().toLowerCase().replace(/^[\w-]+:/, '').replace(/^alfred-/, '');
export function reviewKind(s: unknown): string
{
    const b = bareSkill(s);
    const verify = /(?:^|-)verify-(code|plan)$/.exec(b);
    if (verify) return `verify-${verify[1]}`;
    if (/(?:^|-)loop(?:-|$)/.test(b))
    {
        if (b === 'loop-quality') return b;
        if (/(?:^|-)architecture-quality(?:-|$)/.test(b)) return 'loop-architecture-quality'; // legacy
        if (/(?:^|-)test-coverage(?:-|$)/.test(b)) return 'loop-test-coverage-quality'; // legacy
        if (/(?:^|-)quality(?:-|$)/.test(b)) return 'loop-code-quality'; // legacy
    }
    return b;
}
// capture-quality's three parts and the topic words that pick each are quality-args.mts's, the one reader of the words; the
// prelude hands them on to the hooks.
export { QUALITY_TOPICS };
// An older copy's name runs its part for the update's skew window (spec A4), read from the words every rename kept - a
// capture's `capture-` word or the 2.0.0 `project-<part>-analyzer` shape, then the part's own words - never from a list
// of old names, which only the manifest's renamed map holds (its renamedTopics).
const OLD_CAPTURE = /^capture-|^project-[\w-]+-analyzer$/;
const OLD_PART: Array<[string, RegExp]> = [
    ['architecture-quality', /(?:^|-)architecture-quality(?:-|$)/],
    ['test-coverage-quality', /(?:^|-)test-coverage(?:-|$)/],
    ['code-quality', /(?:^|-)code-quality(?:-|$)/],
];
// The types a capture-quality or loop-quality call runs, in run order, by the one reader (quality-args.mts); every type where it names
// none. On `resume` they are the run file's open ones, which `open` reads; a file it cannot read gives every type, the wider set. An
// older capture's name is its one part. [] for any other skill, the three older loops included.
export function qualityParts(skill: unknown, args: unknown, open: (skill: 'capture' | 'loop') => readonly string[] | null = () => null): string[]
{
    const b = bareSkill(skill);
    if (b !== 'capture-quality' && b !== 'loop-quality')
    {
        const hit = OLD_CAPTURE.test(b) && OLD_PART.find(([, re]) => re.test(b));
        return hit ? [hit[0]] : [];
    }
    const raw = String(args ?? '');
    return isResume(raw) ? [...(open(b === 'loop-quality' ? 'loop' : 'capture') ?? PARTS)] : partsOf(raw);
}
// A type has ended only where a result line reads `<one type> <verdict>` right behind its label: a unit of loop-quality opens its report
// that way. The verdicts that end a type are the loop skills' own; BLOCKED ends none, and a line that offers two is a template.
const ENDING = 'SATISFIED|PLATEAU|CAPPED';
const OUTCOME_LINES = /^[ \t>|*_-]*Outcome(?:\*\*|__)?[ \t]*(?::|\||-[ \t])(.*)$/gm;
// Between the two: a project in brackets, then ':' or ' -'. A line that holds a placeholder is a template too.
const ENDED = new RegExp(`^[\\s*_|\`]*([A-Za-z-]+)[*_\`]*(?:[ \\t]*\\([^)\\n]*\\))?(?:[ \\t]*:|[ \\t]+-)?[ \\t]+[*_\`]*(?:${ENDING})\\b(?![*_\`]*[ \\t]*(?:/|\\||,|or\\b)[ \\t]*[*_\`]*(?:${ENDING}|BLOCKED))`);
const PLACEHOLDER = /<(?:k|n|type|verdict|round|unit|project)>/i;
export const outcomeParts = (text: unknown): string[] => [...String(text ?? '').matchAll(OUTCOME_LINES)].flatMap((m) => (PLACEHOLDER.test(String(m[1])) ? [] : namedParts(ENDED.exec(String(m[1]))?.[1] ?? '')));
// What a run of a review proves to the commit gate. A loop-quality run proves the older loop of each type it holds whose own unit ended
// (`ended`, by the result lines), and its own name only where every one of them did; a resume's types cannot be read here, so it waits
// for each. The older code loop still proves `loop-quality`, which was its name.
export function reviewsMet(name: unknown, args: unknown, ended: readonly string[] = []): string[]
{
    const b = bareSkill(name);
    if (reviewKind(b) === 'loop-code-quality') return [b, 'loop-quality']; // legacy
    if (b !== 'loop-quality') return [b];
    const raw = String(args ?? '');
    const held = isResume(raw) ? PARTS : partsOf(raw);
    const done = held.filter((part) => ended.includes(part));
    return [...(done.length === held.length ? [b] : []), ...done.map((part) => `loop-${part}`)];
}
// The types a text holds anywhere, each with the word it was read from: a word that is one, or a 'code/tests' whose every piece is. A
// path is none.
function typesIn(text: string): Array<[string, string]>
{
    const found = new Map<string, string>();
    for (const word of text.match(/[\w./-]+/g) ?? [])
    {
        const pieces = word.replace(/^[./-]+|[./-]+$/g, '').split('/');
        const types = pieces.map((piece) => namedParts(piece)[0] ?? '');
        if (types.every(Boolean)) types.forEach((type, i) => { if (!found.has(type)) found.set(type, pieces[i] as string); });
    }
    return PARTS.flatMap((part) => (found.has(part) ? [[part, found.get(part) as string] as [string, string]] : []));
}
// A test RESULT names no type: a test command or a kind of test, and 'tests green' or 'tests: 40/40'. An outcome is a claim all the
// same where it stands right behind the name, or joined to another type ('code and tests passed').
const TEST_RUN = /\b(?:npm|pnpm|yarn|bun|dotnet|cargo|go|node[ \t]+--)[ \t]*(?:run[ \t]+)?tests?\b|\btest[ \t]+suites?\b|\b(?:unit|integration|e2e|full)[ \t]+tests?\b|\b\d+[ \t]+(?:new[ \t]+)?tests?\b/gi;
const TEST_OUTCOME = /\btests?\b[ \t]*:?[ \t]*(?:\d+|(?:(?:are|all|now|still)[ \t]+)*(?:green|pass(?:es|ed|ing)?|ok|added)\b)/gi;
// a comma between two type words joins them as 'and' does; a word between it and the first ('code passed, tests') parts them
const JOINED = /(?:architecture|code|tests?)[*_`]*[ \t]*(?:,[ \t]*(?:and\b|&)?|and|&|\+|\/)[ \t*_`]*$/i;
const RIGHT_BEHIND = /^(?:['\u2019]s)?[^A-Za-z,|]*(?:(?:on|for)[^A-Za-z,|]+)?$/;
const noResults = (text: string, behindName: boolean): string => text.replace(TEST_RUN, ' ')
    .replace(TEST_OUTCOME, (hit, at: number, all: string) => (JOINED.test(all.slice(0, at)) || (behindName && RIGHT_BEHIND.test(all.slice(0, at))) ? hit : ' '));
// What a receipt's line asks for where it names a review, each with the word that asked for it ('' for the name itself). For
// `loop-quality`, each type in the clause that names it, before the name and behind it. The code loop's 1.x name asks for the
// code type.
export function reviewsRead(name: unknown, after: unknown, before: unknown = ''): Array<[string, string]>
{
    if (/(?:^|:)alfred-loop-quality$/i.test(String(name ?? '').trim())) return [['loop-code-quality', '']]; // legacy
    const kind = reviewKind(name);
    if (kind !== 'loop-quality') return [[kind, '']];
    const clause = /[.;]\s|\n/;
    const parts = typesIn(`${noResults(String(before ?? '').split(clause).at(-1) ?? '', false)} ${noResults(String(after ?? '').split(clause)[0] ?? '', true)}`);
    return parts.length ? parts.map(([part, word]) => [`loop-${part}`, word]) : [[kind, '']];
}
export const reviewsAsked = (name: unknown, after: unknown, before: unknown = ''): string[] => reviewsRead(name, after, before).map(([kind]) => kind);
// A review the checkpoint names: the house verify skills and loops, review-code and review-security, or a verifier /
// reviewer seat - never Claude Code's built-in reviews (2026-10-22, the user's ruling 'use ours').
export const REVIEW_SKILL = /(?:^|:)(?:(?:project-|task-)?verify-(?:code|plan)|quality-loop|(?:alfred-)?loop-(?:quality|code-quality|architecture-quality|test-coverage(?:-quality)?)|review-(?:code|security))$/i;
export const REVIEW_SEAT = /verifier|reviewer/i;
// A call that reviews the CODE: a review skill other than the plan review, which reads none, or a review seat.
export function codeReviewCall(tool: unknown, name: unknown): boolean
{
    const n = String(name || '').trim();
    if (!n) return false;
    return tool === 'Skill' ? REVIEW_SKILL.test(n) && reviewKind(n) !== 'verify-plan' : REVIEW_SEAT.test(n);
}
// WHAT A REVIEW WAS POINTED AT (a sixth side note; the user's ruling 'Match path targets', 2026-10-22): review-code and
// review-security read their first arguments as the target, so the files and folders those arguments name that exist
// (resolved from `base`, realpaths) are what such a review covered; arguments that name no existing path - a branch, a
// PR - cover none of the uncommitted change. Null - the whole change - for one with no target argument (the change set)
// and for task-verify-code and a loop, which review the change. A seat's target is its brief (briefTargets below).
export function reviewTargets(name: unknown, args: unknown, base?: string): string[] | null
{
    const kind = reviewKind(name);
    if (kind !== 'review-code' && kind !== 'review-security') return null;
    const words = String(args || '').match(/"[^"]*"|'[^']*'|\S+/g) || [];
    const out: string[] = [];
    let named = false;
    for (let i = 0; i < words.length; i++)
    {
        const w = (words[i] ?? '').replace(/^["']|["']$/g, '');
        if (w === '--depth') { i++; continue; }
        if (!w || w.startsWith('-')) continue;
        named = true;
        const found = resolveTarget(w, base || '');
        if (found) out.push(found);
    }
    return named ? out : null;
}
// Where a target word names a real file or folder: from `base` first (the review's own cwd, which keeps winning), then from the
// project root (`CLAUDE_PROJECT_DIR`), then from the git top level of `base` - the nearest folder up holding a `.git` entry, read
// with no git spawn, so the commit gate's git budget is not spent. A review run inside a joined member is often pointed at a path
// written against the workspace root. Its realpath, or null where none of the three holds such a path: a missing file never matches.
export function resolveTarget(word: string, base: string): string | null
{
    const from = base || process.cwd();
    const roots: Array<() => string> = [() => from, () => process.env.CLAUDE_PROJECT_DIR || '', () => gitTopOf(from)];
    for (const root of roots)
    {
        const at = root();
        if (!at) continue;
        try { return fs.realpathSync.native(path.resolve(at, word)); } catch { /* not under this base */ }
    }
    return null;
}
// The nearest folder at or above `dir` holding a `.git` entry (a folder, or the file of a linked worktree or a submodule); '' where none.
function gitTopOf(dir: string): string
{
    for (let at = path.resolve(dir), up = path.dirname(at); ; at = up, up = path.dirname(at))
    {
        if (fs.existsSync(path.join(at, '.git'))) return at;
        if (up === at) return '';
    }
}
// Whether a review pointed at `targets` covered the file at `abs` (a realpath).
export function reviewCovers(targets: readonly string[] | null | undefined, abs: string): boolean
{
    return !targets || targets.some((t) => abs === t || abs.startsWith(t.endsWith(path.sep) ? t : t + path.sep));
}
// What a review SEAT was pointed at (2026-10-22, the user's 'Fix ALL left gaps': a seat cleared every file): its brief.
// A brief that reads the whole uncommitted change - `git diff` with no range, no second revision, no `--no-index` and no
// pathspec, after `--` or not - covers the whole change (null). Otherwise the paths it names that exist, as review-code's arguments are read
// (a word shaped like a path: a `/` inside it, a trailing `/` or a file extension; a `:line` suffix dropped). A brief
// naming neither covers nothing ([]): what the seat read is free text no hook can judge.
export function briefTargets(prompt: unknown, base?: string): string[] | null
{
    const text = String(prompt || '');
    const out = new Set<string>();
    for (const m of text.matchAll(/\bgit(?:\s+-C\s+\S+)?\s+diff\b([^\n;&|)`]*)/g))
    {
        const words = (m[1] ?? '').trim().split(/\s+/).filter(Boolean);
        if (words.includes('--') || words.includes('--no-index') || words.some((w) => w.includes('..'))) continue;
        const given = words.filter((w) => !w.startsWith('-'));
        if (given.length > 1) continue;
        // one word that names a file or a folder is a pathspec, no revision
        // the stop of the sentence is no part of it: 'Read the git diff.', 'git diff src/a.ts.'
        const word = /^[.,:!?]/.test(m[1] ?? '') ? '' : (given[0] ?? '').replace(/(?<=[^.,:!?])[.,:!?]+$/, '');
        const only = word ? resolveTarget(word, base || '') : null;
        if (!only) return null;
        out.add(only);
    }
    for (const raw of text.split(/[\s,;()[\]{}<>]+/))
    {
        const w = raw.replace(/^[`'"@*]+|[`'"*.,:!?]+$/g, '').replace(/:\d+(?:[-:]\d+)*$/, '');
        if (!w || !(/[\w*.-]\/[\w*.-]/.test(w) || /\/$/.test(w) || /^[\w.-]+\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(w))) continue;
        const found = resolveTarget(w, base || '');
        if (found) out.add(found);
    }
    return [...out];
}
// The line a review's RESULT opens with (2026-10-22, the user's 'Fix ALL left gaps': a Skill review counted once it
// launched): `Findings:` for the reviews whose report carries that field - review-code, review-security, task-verify-code,
// task-verify-plan - and `Outcome:` for a loop's final report; bold, a list marker or a table cell around the word,
// and a ` - ` after it, count. A review counts once the session's text after its call - the model's own, or a seat's
// report - holds the line.
export const REVIEW_PROOF = Object.freeze({ findings: /^[ \t>|*_-]*Findings(?:\*\*|__)?[ \t]*(?::|\||-[ \t])/m, outcome: /^[ \t>|*_-]*Outcome(?:\*\*|__)?[ \t]*(?::|\||-[ \t])/m });
export const reviewProof = (name: unknown): string => (/^loop-/.test(reviewKind(name)) ? 'outcome' : 'findings');
// THE REVIEW SNAPSHOT (2026-10-22, a side agent's note; the user's ruling 'Snapshot at review'). The commit guard asks
// for a review that started after the last change to every committed file, and a file's time moves when its code does
// not - a stash and pop, a branch round-trip. So when a review of the code starts, the session-start guard records the
// hash of every file the change holds, and the commit guard passes a file changed since whose bytes still match - only
// for a call that counted (its `id`, the call's tool_use_id: neither refused nor unfinished in the transcript). Byte for
// byte only (the user's 'Fix ALL left gaps', 2026-10-22): a whitespace-blind match passed a line moved out of a Python
// `if`, spacing inside a string and `rm -rf / tmp` for `/tmp`. Kept per session, the newest `kept` reviews; a file past
// `bytes`, past the first `files`, or past `total` bytes read for the call, is not recorded, so its time alone decides -
// the stricter rule, never a pass; `total` keeps the hashing well inside the hook's 10s timeout (review 2026-10-23). A
// review pointed at paths records only the files it covered (`targets`, reviewTargets and briefTargets above). One file
// per call, `review-snapshot-<session>@<call>.json`: two seats dispatched in one message start two hooks at once, and a
// shared file read, extended and renamed by each kept only the last one's snapshot (review 2026-10-23).
export const REVIEW_SNAPSHOT = Object.freeze({ files: 2000, bytes: 4 * 1024 * 1024, total: 64 * 1024 * 1024, kept: 8, prefix: 'review-snapshot-' });
const snapshotName = (part: unknown): string => String(part).replace(/[^\w.-]/g, '_').slice(-80);
// The session's snapshot files: the folder, and the name prefix every one of them carries.
function reviewSnapshotFile(root: string, sessionId: unknown, env: Env = process.env): SnapshotWhere | null
{
    if (!layout || !sessionId) return null;
    const file = layout.statePath(root, 'sessions', `${REVIEW_SNAPSHOT.prefix}${snapshotName(sessionId)}@`, env);
    return file ? { dir: path.dirname(file), prefix: path.basename(file) } : null;
}
const contentHash = (buf: string | Buffer): string => crypto.createHash('sha1').update(buf).digest('hex');
export function snapshotReview(root: string, sessionId: unknown, { env = process.env, now = Date.now(), toolUseId = null, targets = null, limits = REVIEW_SNAPSHOT }: SnapshotOptions = {}): boolean
{
    const where = reviewSnapshotFile(root, sessionId, env);
    if (!where) return false;
    try
    {
        const { execFileSync } = process.getBuiltinModule('node:child_process');   // loaded on use: only a review snapshot spawns git here
        const run = (argv: string[], cwd: string): string => execFileSync(...gitSafe(['-c', 'core.quotePath=false', ...argv], { cwd, timeout: 5000, maxBuffer: 16 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })).toString('utf8');
        const top = fs.realpathSync.native(run(['rev-parse', '--show-toplevel'], root).trim());
        let changed: string;
        try { changed = run(['diff', 'HEAD', '--name-only', '-z'], top); }
        catch { changed = run(['ls-files', '-c', '-z'], top); }   // no commit yet: every tracked file is new
        const names = [...new Set([...changed.split('\0'), ...run(['ls-files', '-o', '--exclude-standard', '-z'], top).split('\0')].filter(Boolean))];
        const files: Record<string, string> = {};
        let read = 0;
        for (const rel of names.slice(0, limits.files))
        {
            const abs = path.join(top, rel);
            if (!reviewCovers(targets, abs)) continue;
            try
            {
                const st = fs.statSync(abs);
                if (!st.isFile() || st.size > limits.bytes || read + st.size > limits.total) continue;
                read += st.size;
                files[abs] = contentHash(fs.readFileSync(abs));
            }
            catch { /* removed in the change: nothing to hold */ }
        }
        fs.mkdirSync(where.dir, { recursive: true });
        const file = path.join(where.dir, `${where.prefix}${snapshotName(toolUseId || `t${now}-${process.pid}`)}.json`);
        const tmp = `${file}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify({ ts: now, id: toolUseId || null, files }));
        fs.renameSync(tmp, file);
        // the newest `kept` stay; another call's hook pruning at the same moment removes the same files
        for (const old of snapshotFiles(where).slice(limits.kept)) fs.rmSync(old.file, { force: true });
        sweepStale(where.dir, REVIEW_SNAPSHOT.prefix);
        return true;
    }
    catch { return false; }
}
// The session's snapshot files, newest first, each read back - an unreadable one is skipped.
function snapshotFiles(where: SnapshotWhere): Array<{ file: string; review: Review }>
{
    let names: string[];
    try { names = fs.readdirSync(where.dir).filter((n) => n.startsWith(where.prefix) && n.endsWith('.json')); } catch { return []; }
    const out: Array<{ file: string; review: Review }> = [];
    for (const n of names)
    {
        const file = path.join(where.dir, n);
        try
        {
            const r = JSON.parse(fs.readFileSync(file, 'utf8'));
            if (r && r.files && typeof r.files === 'object') out.push({ file, review: r });
        }
        catch { /* half-written or garbage: holds nothing */ }
    }
    return out.sort((a, b) => (Number(b.review.ts) || 0) - (Number(a.review.ts) || 0));
}
export function readReviewSnapshots(root: string, sessionId: unknown, env: Env = process.env): Review[]
{
    const where = reviewSnapshotFile(root, sessionId, env);
    return where ? snapshotFiles(where).slice(0, REVIEW_SNAPSHOT.kept).map((s) => s.review) : [];
}
// Whether one of those reviews saw what `abs` holds now - or `content`, another version of it (its staged copy) - byte
// for byte.
export function heldByReview(reviews: Review[], abs: string, content?: string | Buffer | null): boolean
{
    if (!reviews.length) return false;
    let now: string;
    try { now = contentHash(content || fs.readFileSync(abs)); } catch { return false; }
    return reviews.some((r) => r.files[abs] === now);
}
// The dashes the house voice replaces with a single dash - the em-dash, the en-dash and the horizontal bar - ONE class for
// the stop contract's ask deny (the answer hook's Stop block shared it until 2026-10-20; they disagreed before audit 2026-10-08).
export const HOUSE_DASH = /[\u2014\u2013\u2015]/;
