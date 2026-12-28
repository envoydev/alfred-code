// The auto-run approval stamp: its state, how long it lives, and the standing mode.
// A part of hook-prelude.mts.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileMissing } from './hook-prelude-constants.mts';
import type { ApprovalStamp, Env, Payload } from './hook-prelude-types.mts';
import { layout } from './hook-prelude-layout.mts';
import { envOf } from './hook-prelude-gates.mts';
import { autoStampVerified } from './hook-prelude-proof.mts';

const require = createRequire(import.meta.url);

// A live AUTO waiver is nobody at the terminal too (audit 2026-10-10 C08 / C09). The user's 'take every recommended
// option' is written to <data root>/state/approvals/APPROVAL with an `AUTO - "<their words>"` first line, and the dispatch guard reads
// it as consent for THIS session only: under 8h old and not written before the session's transcript was born (a
// birthtime equal to the ctime is a filesystem's fallback, unknown - the age cap still holds). While it is live a
// person-directed ask has nobody to answer it - measured: a fresh-session Stop block demanding an ask while three
// seats ran under AUTO, and a post-compaction 'ask the user' that a literal follower would have ended an
// overnight run on. The project root is the env's or the payload's own cwd, never this process's cwd.
const AUTO_STAMP_MAX_MS = 8 * 60 * 60 * 1000;
// A stamp an auto-run start writes (guard-fresh-session-start.js, at a typed `/alfred-code:mode:auto-run on` or a typed
// `/mode-auto-run <request>`) names its session on a `session: <id>` line. It is live for THAT session for as
// long as the session runs - an unattended loop outlives the 8h a hand-written stamp gets - and never for another session
// in the same project, which the age and birth checks cannot tell apart from it. A week is the backstop for a stamp whose
// session died without its `/alfred-code:mode:auto-run off`.
const SESSION_STAMP_MAX_MS = 7 * 24 * 60 * 60 * 1000;
// The standing auto-run (spec 3.5): the mode file's own ALFRED_CODE_AUTO_RUN=1, honoured where git vouches the file is this
// machine's alone; memoised per process and root, and a copy without the helper honours nothing.
const standingAt = new Map<string, boolean>();
// A switch written by this process is read again by what asks next (mode-apply.mts refreshModes).
export const forgetStanding = (): void => { standingAt.clear(); };
// The own file's 1, or a workspace member's (mode inheritance D2: a joined child that holds no value of its own). It throws where
// the helper cannot be loaded or read; autoRunStanding says what a throw means to each caller.
const heldHere = (root: string): boolean =>
{
    const modes = require('./mode-settings.mts') as typeof import('./mode-settings.mts');
    return modes.autoRunHeld(root) === 'own' || (modes.autoRunInherited(root) || {}).held === 'own';
};
// A failed read is no memo, so a strict caller after a loose one still sees the failure. Loose, it reads 'not standing' (a copy
// without the helper honours nothing); `strict` rethrows, since a caller that waives a review for the user's absence must not
// take 'no standing auto-run' from a failure (task 13, T6-m3).
export const autoRunStanding = (root: string, strict = false): boolean | undefined =>
{
    if (standingAt.has(root)) return standingAt.get(root);
    try { const held = heldHere(root); standingAt.set(root, held); return held; }
    catch (error) { if (strict) throw error; return false; }
};
// How long auto-run lasts, for the banner, the run contract and the Stop hold: the standing variable carries into new
// sessions, a /mode-auto-run <request> stamp lasts its session (stage 3's final review, finding 7).
export const autoLasts = (root: string): string => (root && autoRunStanding(root) ? 'auto-run stays on, new sessions included, until' : 'auto-run stays on for the session until');
// The rule a stamp with no session line goes stale by: older than 8h, or written before this session's transcript was
// born (unknown birth: the age alone). The auto-run approval record goes stale by it too (auto-approval.mts).
export function stampStale(writtenMs: number, transcriptPath: unknown): boolean
{
    if (Date.now() - writtenMs > AUTO_STAMP_MAX_MS) return true;
    if (typeof transcriptPath !== 'string' || !transcriptPath) return false;
    try
    {
        const t = fs.statSync(transcriptPath);
        const born = t.birthtimeMs && t.birthtimeMs !== t.ctimeMs ? t.birthtimeMs : 0;
        return born !== 0 && writtenMs < born;
    }
    catch { return false; /* no transcript - the age cap decides */ }
}
// The approval stamp's state for this payload: its path, first line, named session and whether it is live. null when absent.
// With `planId`, that plan's own stamp (<data root>/state/approvals/<plan id>/APPROVAL, layout.mts approvalPath); without
// it, the root one - auto-mode's, and a pre-2.8.0 skill copy's.
// With `strict`, a read that fails for any reason but a missing file throws, so a caller that must fail closed sees it.
export function approvalStamp(input?: Payload | null, env?: Env, planId?: string, strict = false): ApprovalStamp | null
{
    try
    {
        const source = env || process.env;
        const payload = input && typeof input === 'object' ? input : {};
        const root = source.CLAUDE_PROJECT_DIR || (typeof payload.cwd === 'string' ? payload.cwd : '');
        if (!root) return null;
        if (!planId && payload.session_id && autoRunStanding(root, strict))   // every named session, no stamp file read
            return { file: layout ? layout.findState(root, 'approvals', 'APPROVAL', source) : '', first: 'AUTO - "ALFRED_CODE_AUTO_RUN=1"',
                session: String(payload.session_id), skill: '', live: true, mtimeMs: Date.now() };
        if (planId && !layout) return null;
        const file = planId && layout ? layout.approvalPath(root, planId, source)
            : layout ? layout.findState(root, 'approvals', 'APPROVAL', source) : path.resolve(root, envOf(source, 'DOCS_PATH') || '.alfred/docs', 'flow', 'APPROVAL');
        const stamp = fs.statSync(file);
        if (!stamp.isFile()) return null;
        const fd = fs.openSync(file, 'r');
        const head = Buffer.alloc(2048);
        let n = 0;
        try { n = fs.readSync(fd, head, 0, head.length, 0); }
        finally { fs.closeSync(fd); }
        const text = head.toString('utf8', 0, n);
        const first = (text.split('\n')[0] ?? '').trim();
        const session = (/^session:[ \t]*(\S+)/m.exec(text) || [])[1] || '';
        const skill = (/^skill:[ \t]*(\S+)/m.exec(text) || [])[1] || '';
        let live = session ? Date.now() - stamp.mtimeMs <= SESSION_STAMP_MAX_MS && String(payload.session_id || '') === session
            : !stampStale(stamp.mtimeMs, payload.transcript_path);
        // The root AUTO stamp is the user's waiver only where the transcript shows the user typing it (audit 2026-10-30
        // HK-03): a stamp the model wrote by hand opened the dispatch gate and the stop contract's ask answering. A plan's
        // own stamp is a workflow gate and keeps the rule above.
        const verified = !live || planId || !/^AUTO\b/.test(first) ? true : autoStampVerified({ file, text, first, session, mtimeMs: stamp.mtimeMs }, payload);
        return { file, first, session, skill, live: live && verified, mtimeMs: stamp.mtimeMs };
    }
    catch (error) { if (strict && !fileMissing(error)) throw error; return null; }
}
export function autoStampLive(input?: Payload | null, env?: Env, strict = false): boolean
{
    const stamp = approvalStamp(input, env, undefined, strict);
    return Boolean(stamp && stamp.live && /^AUTO\b/.test(stamp.first));
}
