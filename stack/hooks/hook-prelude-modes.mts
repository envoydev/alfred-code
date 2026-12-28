// The refusal and standing checks for auto-run: whether a start is taken, and whether the mode is on for a prompt.
// A part of hook-prelude.mts.

import fs from 'node:fs';
import path from 'node:path';
import { OTHER_LIVE_MS } from './hook-prelude-constants.mts';
import type { Env, ModeFlags, Payload } from './hook-prelude-types.mts';
import { layout } from './hook-prelude-layout.mts';
import { hookDisabled } from './hook-prelude-gates.mts';
import { approvalStamp } from './hook-prelude-approval.mts';
import { commandSkill, modeFlags } from './hook-prelude-flags.mts';

export function otherSessionLive(transcriptPath: unknown, otherSessionId: unknown): boolean
{
    try
    {
        if (typeof transcriptPath !== 'string' || !transcriptPath || !/^[\w-]+$/.test(String(otherSessionId))) return false;
        const t = path.join(path.dirname(transcriptPath), `${otherSessionId}.jsonl`);
        return Date.now() - fs.statSync(t).mtimeMs <= OTHER_LIVE_MS;
    }
    catch { return false; }
}
// Why an auto-run start is refused, or '' - one check the start hook and the ON line share, so the line never lists
// a mode the start did not take (spec section 3).
export function autoRunRefusal(input?: Payload | null, env?: Env, flags?: ModeFlags | null): string
{
    const payload = input && typeof input === 'object' ? input : {};
    const source = env || process.env;
    const f = flags && typeof flags === 'object' ? flags : modeFlags('');
    if (payload.agent_id) return 'a seat never starts auto-run';
    if (f.mode === 'auto-run') return '';   // the mode command writes the variable, never a stamp: no run or data root to refuse (D4)
    const commands = Array.isArray(f.commands) ? f.commands : [];
    if (!f.request && commands.some((c) => commandSkill(c) === 'mode-auto-run')) return 'type the request after /mode-auto-run';
    const root = source.CLAUDE_PROJECT_DIR || (typeof payload.cwd === 'string' ? payload.cwd : '');
    if (!root) return '';
    const current = approvalStamp({ ...payload, cwd: root }, source);
    const sid = String(payload.session_id || '');
    if (current && current.session && current.session !== sid && otherSessionLive(payload.transcript_path, current.session))
    {
        const rel = path.relative(root, current.file).split(path.sep).join('/') || current.file;
        return `another session (${current.session.slice(0, 8)}) is running a stamped run in this checkout right now, and ${rel} is its approval - `
            + `it ends with /alfred-code:mode:auto-run off there, or delete ${rel} to take over, then type the command again`;
    }
    let dir = layout ? path.dirname(layout.statePath(root, 'approvals', 'APPROVAL', source)) : path.resolve(root, '.alfred');
    while (!fs.existsSync(dir) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    try { fs.accessSync(dir, fs.constants.W_OK); }
    catch { return 'the data root cannot be written'; }
    return '';
}
// Auto-run for this prompt: the family run's -off, its -on when nothing refuses it, else the root stamp live for this
// session and opening AUTO. One decision for communication-reminder's lines and the session status file; a throw is off.
export function autoRunFor(input?: Payload | null, env?: Env, flags?: ModeFlags | null): boolean
{
    try
    {
        const payload = input && typeof input === 'object' ? input : {};
        if (flags && flags.autoRun === 'off') return false;
        // the prompt's own -on counts only while the hook that writes the stamp runs (R092): with it switched off no
        // stamp is written, so only a live stamp says ON
        if (flags && flags.autoRun === 'on' && !hookDisabled('guard-fresh-session-start', env) && !autoRunRefusal(payload, env, flags)) return true;
        const stamp = approvalStamp(payload, env);
        return Boolean(stamp && stamp.live && stamp.session && stamp.session === String(payload.session_id || '') && /^AUTO\b/.test(stamp.first));
    }
    catch { return false; }
}
