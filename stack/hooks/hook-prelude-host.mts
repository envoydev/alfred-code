// The host and the person at the terminal: print mode, unattended, Cursor, the text a hook cannot read, and the guard ask, its classes and its level.
// A part of hook-prelude.mts.

import { GUARD_NESTED_ENV, fileMissing, isPlainObject } from './hook-prelude-constants.mts';
import type { Env, Payload } from './hook-prelude-types.mts';
import { envOf } from './hook-prelude-gates.mts';
import { transcriptField, userAway } from './hook-prelude-transcript.mts';
import { AWAY_AFTER_MS } from './hook-prelude-transcript-constants.mts';
import { autoStampLive } from './hook-prelude-approval.mts';
import { userHeardAt } from './hook-prelude-proof.mts';

// TEXT A HOOK CANNOT READ (deep hooks review 2026-10-16, the user's ruling: the hooks read English only). Their word lists
// are English, so a text whose letters are 30% or more outside ASCII is one they cannot judge - measured, the Ukrainian the
// user and the model wrote read 72-100%, an English prompt quoting UI copy at most 29.7% - and each hook takes its safe
// side: an auto-mode ask waits for the user, a length is logged and not held. A Latin-script language reads as English and
// its words are missed by the lists, as they always were. (A commit consent is stricter: any non-ASCII letter in the
// quote, guard-ungated-commit.js.)
const UNREADABLE_SHARE = 0.3;
export function unreadable(text: unknown): boolean
{
    const letters = String(text || '').match(/\p{L}/gu) || [];
    if (!letters.length) return false;
    const foreign = letters.filter((c) => c > '\u007f').length;
    return foreign / letters.length >= UNREADABLE_SHARE;
}
// Print mode: CLAUDE_CODE_ENTRYPOINT is the CLI's own answer (review A, M8) - 2.1.283 sets it to sdk-cli in print mode,
// rewriting an inherited cli, and keeps an SDK launch's own value: one read, no torn row, and right for a resumed
// session before its first new row. Set to anything, it decides; unset, the transcript's last `entrypoint` does.
// With `strict`, a failed read that is no missing file throws instead of reading 'not print mode'.
export function printMode(input?: Payload | null, env: Env = process.env, strict = false): boolean
{
    try
    {
        const source = env || process.env;
        const entry = String(source.CLAUDE_CODE_ENTRYPOINT || '').trim();
        if (entry) return entry === 'sdk-cli';
        const file = input && typeof input === 'object' && typeof input.transcript_path === 'string' ? input.transcript_path : '';
        return file !== '' && transcriptField(file, 'entrypoint') === 'sdk-cli';
    }
    catch (error) { if (strict && !fileMissing(error)) throw error; return false; }
}
// The unattended read itself: it throws where a read fails, and each caller below says what a throw means.
function presenceRead(input?: Payload | null, env?: Env, strict = false): boolean
{
    const source = env || process.env;
    if (String(source.ALFRED_CODE_UNATTENDED || '').trim() === '1') return true;
    // Auto-run alone is no absence (card item 11, a field session: three Stops judged 'nobody at the terminal' 28 s to 74 s
    // after the user typed): a live stamp reads as away only once the user's newest typed prompt is AWAY_AFTER_MS old.
    if (autoStampLive(input, source, strict)) return userAway(input);
    return printMode(input, source, strict);
}
// A failed read counts as someone present: every hook but the commit gate's answered: waiver keeps this default.
export function unattended(input?: Payload | null, env?: Env): boolean
{
    try { return presenceRead(input, env); }
    catch { return false; }
}
// A failed read counts as nobody present: a skipped review needs the user, so the answered: waiver fails closed.
export function unattendedStrict(input?: Payload | null, env?: Env): boolean
{
    try { return presenceRead(input, env, true); }
    catch { return true; }
}
// GATE 6. The payload alone says the host: Cursor sends `cursor_version`, and its event names are camelCase
// (`preToolUse`, `stop`) where Claude Code's are PascalCase. Anything else, junk included, is Claude.
export function cursorHost(input: unknown): boolean
{
    try
    {
        if (!isPlainObject(input)) return false;
        if (typeof input.cursor_version === 'string' && input.cursor_version.trim() !== '') return true;
        return typeof input.hook_event_name === 'string' && /^[a-z]/.test(input.hook_event_name);
    }
    catch { return false; }
}
export const nestedGuard = (env?: Env | null): boolean => !!env && env[GUARD_NESTED_ENV] === '1';
export const pushLine = (act: string): string => `First parked act of this run: send one push notification now (PushNotification, where this session has it): 'Auto-run parked: ${act}'.`;
export const seatLine = (act: string): string => `Say in your report: 'Parked for the user: ${act}'. The main session runs it again after the user's next message, never you.`;
export const guardLabel = (guard: unknown): string =>
{
    try { return guard ? `alfred-code ${guard}` : 'alfred-code'; }
    catch { return 'alfred-code'; }
};
// The three classes a guard block carries (guard prompt classes, 2026-12-03): a route has a safe way round and is never
// asked, a critical act is a security act (the user's ruling of 2026-12-21: a secret, a discard of work, a push, money, a
// guard switched off, a write outside the workspace that no list allows). Under auto-run a routine act parks; a critical one
// asks while the user is present, and parks when the user is away or the level is `low`.
export const GUARD_CLASSES: readonly string[] = Object.freeze(['route', 'critical', 'routine']);
const GUARD_LEVELS: readonly string[] = Object.freeze(['high', 'low']);
// The class a block site names; a missing or unknown one reads as routine.
export function classOf(cls: unknown): string
{
    return typeof cls === 'string' && GUARD_CLASSES.includes(cls) ? cls : 'routine';
}
// The saved guard level, ALFRED_CODE_GUARD_LEVEL: 'high' or 'low' (trimmed, any case), else 'medium'.
export function guardLevel(env?: Env): string
{
    try
    {
        const word = String(envOf(env || process.env, 'GUARD_LEVEL') ?? '').trim().toLowerCase();
        return GUARD_LEVELS.includes(word) ? word : 'medium';
    }
    catch { return 'medium'; }
}
// Whether the user answered an ask or queued a message less than AWAY_AFTER_MS ago. It can only leave a prompt on screen:
// no reader of it allows a call. A read that fails is false.
export function heardLately(input?: Payload | null, now = Date.now()): boolean
{
    const file = input && typeof input === 'object' && typeof input.transcript_path === 'string' ? input.transcript_path : '';
    const at = file ? userHeardAt(file) : 0;
    return at > 0 && at <= now && now - at < AWAY_AFTER_MS;
}
// Whether a critical act counts as asked of nobody: level low always, else the user's newest typed prompt is old (userAway)
// and they were not heard since either.
export function awayNow(input?: Payload | null, env?: Env): boolean
{
    return guardLevel(env) === 'low' || (userAway(input) && !heardLately(input));
}
export const rootOfCall = (input: Payload | null | undefined, env?: Env): string => (env || process.env).CLAUDE_PROJECT_DIR || (input && typeof input.cwd === 'string' ? input.cwd : '');
// The credential shapes a parked act is masked by: a copy of guard-secret-value.js SECRET_SHAPE (meta/shared-rules.json
// credential-literal-shapes holds the copies equal), with the g flag for a replace. A parked act is stored in a list file, sent in
// the push line and the seat line and printed by the Stop hook, so a value in it would be a new copy of the exposure; a URL's
// userinfo password, a secret-named query value and a PEM private key are masked beside the shapes.
export const SECRET_SHAPE = /\b(sntryu_[0-9a-f]{16,}|ctx7sk-[0-9a-f-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|glpat-[0-9A-Za-z_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ(?<!\beyJ[A-Za-z0-9_-]*?eyJ)[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
const SECRET_SHAPE_GLOBAL = new RegExp(SECRET_SHAPE.source, 'g');
const URL_USERINFO_RE = /(:\/\/[^\s\/:@'"]+:)[^\s\/@'"]+@/g;
const SECRET_QUERY_RE = /([?&](?:[\w.-]*(?:token|secret|password|passwd|api[_-]?key|apikey|signature|auth)[\w.-]*|key|sig|pwd)=)[^&\s'"]+/gi;
const PEM_BLOCK_RE = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g;
const REDACTED = '<redacted>';
export const redactShapes = (text: unknown): string => String(text == null ? '' : text)
    .replace(PEM_BLOCK_RE, REDACTED).replace(SECRET_SHAPE_GLOBAL, REDACTED)
    .replace(URL_USERINFO_RE, `$1${REDACTED}@`).replace(SECRET_QUERY_RE, `$1${REDACTED}`);
