// The plugin walk a payload runs inside, read from its transcript, and the run marker on disk.
// A part of hook-prelude.mts.

import fs from 'node:fs';
import crypto from 'node:crypto';
import path from 'node:path';
import { WALK_TAIL_BYTES, safeSession } from './hook-prelude-constants.mts';
import type { Env, Payload, Row } from './hook-prelude-types.mts';
import { layout } from './hook-prelude-layout.mts';
import { pluginWalkOf, walkOfPrompt } from './hook-prelude-walk.mts';

// The plugin walk this payload runs inside: this prompt's own command first, then the transcript - its tail, else the whole
// file when the tail decides nothing. A throw is ''.
export function pluginWalkNow(input?: Payload | null, prompt: unknown = null): string
{
    try
    {
        const own = prompt === null ? null : walkOfPrompt(prompt);
        if (own !== null && own !== 'keep') return own;
        const file = input && input.transcript_path;
        if (typeof file !== 'string' || !file) return '';
        const size = fs.statSync(file).size;
        const read = (from: number): string | null =>
        {
            const fd = fs.openSync(file, 'r');
            let text = '';
            try { const buf = Buffer.alloc(size - from); fs.readSync(fd, buf, 0, buf.length, from); text = buf.toString('utf8'); }
            finally { fs.closeSync(fd); }
            const lines = text.split('\n');
            if (from > 0) lines.shift();
            const rows: Row[] = [];
            for (const line of lines) { if (!line.trim()) continue; try { rows.push(JSON.parse(line)); } catch { /* a torn row */ } }
            return pluginWalkOf(rows, own === null && prompt !== null);
        };
        const from = Math.max(0, size - WALK_TAIL_BYTES);
        let walk = read(from);
        if (walk === null && from > 0) walk = read(0);
        return walk || '';
    }
    catch { return ''; }
}
// The run marker: one per session, open while a run in auto-run goes (spec section 2). The Stop hold, its cap and the
// dispatch guard's run-active reads key on it; the mode itself lives in the root APPROVAL stamp for the session.
export function runMarkerFile(root: string | null | undefined, sessionId: unknown, env: Env = process.env): string | null
{
    if (!layout || !root || !sessionId) return null;
    return layout.statePath(root, 'sessions', `AUTO-RUN-${safeSession(sessionId)}`, env);
}
// The same skill, prompt and prompt id already on disk leave the file and its mtime: the cap of 50 counts per marker
// mtime, and a second expansion of one typed line must not reset it (round-3 M2). The line typed again is a new prompt
// with its own `prompt_id` (code.claude.com/docs/en/hooks, 'Common input fields'), so it rewrites the file and the cap
// counts from 1 (R096). A payload with no id cannot show which it is, so it rewrites the file too: a run started again with
// the same line after a typed stop must be newer than that stop (the stop contract's endRunOnTypedStop).
export function writeRunMarker(root: string, sessionId: unknown, skill: string, promptText: unknown, env: Env = process.env, promptId: unknown = ''): boolean
{
    const file = runMarkerFile(root, sessionId, env);
    if (!file || !skill) return false;
    const prompt = crypto.createHash('sha1').update(String(promptText || '')).digest('hex').slice(0, 12);
    const id = String(promptId || '').replace(/[^\w-]/g, '').slice(0, 64);
    try
    {
        const old = fs.readFileSync(file, 'utf8');
        if (id && (/^skill:[ \t]*(\S+)/m.exec(old) || [])[1] === skill && (/^prompt:[ \t]*(\S+)/m.exec(old) || [])[1] === prompt
            && ((/^prompt-id:[ \t]*(\S+)/m.exec(old) || [])[1] || '') === id) return true;
    }
    catch { /* none yet */ }
    try
    {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `skill: ${skill}\nprompt: ${prompt}\nat: ${new Date().toISOString()}\n${id ? `prompt-id: ${id}\n` : ''}`);
        return true;
    }
    catch { return false; }
}
