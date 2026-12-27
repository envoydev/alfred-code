// What a review was pointed at, and the snapshot of the files it read.
// A part of hook-prelude.mts.

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import type { Env, Review, SnapshotOptions, SnapshotWhere } from './hook-prelude-types.mts';
import { gitSafe } from './hook-prelude-git.mts';
import { layout } from './hook-prelude-layout.mts';
import { sweepStale } from './hook-prelude-stop.mts';
import { reviewKind } from './hook-prelude-words.mts';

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
    const named = new Set<string>();
    for (const raw of text.split(/[\s,;()[\]{}<>]+/))
    {
        const w = raw.replace(/^[`'"@*]+|[`'"*.,:!?]+$/g, '').replace(/:\d+(?:[-:]\d+)*$/, '');
        if (!w || !(/[\w*.-]\/[\w*.-]/.test(w) || /\/$/.test(w) || /^[\w.-]+\.[A-Za-z][A-Za-z0-9]{0,7}$/.test(w))) continue;
        const found = resolveTarget(w, base || '');
        if (found) named.add(found);
    }
    for (const m of text.matchAll(/\bgit(?:\s+-C\s+\S+)?\s+diff\b([^\n;&|)`]*)/g))
    {
        // the command ends where its sentence does: 'Run git diff. Then report.' - only in a brief that names no path that
        // exists, no narrowing word and no negation before it: else the words behind it may narrow the diff, and still count
        const narrowed = named.size > 0 || /\b(?:only|alone|instead|focus(?:ing)?|restrict|limit)\b/i.test(text) ||/(?:\b(?:no|not|never|without|avoid|skip)\b|n['’]t\b)[^.!?\n]*$/i.test(text.slice(0, m.index));
        const words = ((narrowed ? m[1] ?? '' : (m[1] ?? '').split(/[.,:!?](?=\s|$)/)[0]) ?? '').trim().split(/\s+/).filter(Boolean);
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
    for (const found of named) out.add(found);
    return [...out];
}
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
