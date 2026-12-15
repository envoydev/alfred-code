// The host and the person at the terminal: idle notices, short-lived links, print mode, unattended, Cursor, and the guard ask and level.
// A part of hook-prelude.mts.

import { isPlainObject } from './hook-prelude-constants.mts';
import type { Env, LinkToken, Payload, Row } from './hook-prelude-constants.mts';
import { envOf } from './hook-prelude-gates.mts';
import { LOCAL_ONLY_RE, transcriptField, userAway } from './hook-prelude-transcript.mts';
import { autoStampLive } from './hook-prelude-approval.mts';
import { autoRunFor } from './hook-prelude-modes.mts';
import { pluginWalkNow } from './hook-prelude-flow.mts';

// The hooks that answer a Cursor payload in Cursor's own shape, so GATE 6 lets them through (the rule loader, workspace stage 4a).
export const CURSOR_RUNS = new Set<string>(['rules-session']);
// IDLE COMPACTION (2026-10-30): Claude Code compacts a session on its own about an hour after the last reply, before the
// prompt cache expires (`idleCompaction`, on by default), once its context is at or over CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS
// (code.claude.com/docs/en/env-vars: default 200000, a value under 100000 raised to it, one that is no positive whole
// number ignored). Its boundary says only `trigger: auto`; the `system` / `informational` row after it ('Compacted while
// idle, ...') is written after the compact start's hooks run, so a hook judges by the timing and fresh-session.mts's settle
// pass confirms from the notice. Such a compaction is no context limit, so it lowers no fresh-session trigger. The notice
// has two spellings: the terminal's, and VS Code's and the desktop app's ('Compacted using a summary written while you were
// away', code.claude.com/docs/en/settings-reference, 'Idle compaction in VS Code and the desktop app').
const IDLE_NOTICE_RE = /^Compacted (?:while idle\b|using a summary written while you were away\b)/;
export const IDLE_GAP_MS = 50 * 60000;
// A session id a points row may join into a path: Claude Code's are UUIDs; a separator or a leading dot never steers a read.
export const SESSION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
export function idleFloor(env?: Env): number
{
    const raw = String((env || process.env).CLAUDE_CODE_IDLE_COMPACT_MIN_TOKENS || '').trim();
    const n = /^\d+$/.test(raw) ? Number(raw) : 0;
    return n > 0 ? Math.max(n, 100000) : 200000;
}
export function isIdleNotice(row: Row | null | undefined): boolean
{
    if (!row || row.type !== 'system' || row.subtype !== 'informational') return false;
    const c = row.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) ? c.filter((p) => p && p.type === 'text').map((p) => p.text || '').join('') : '';
    return IDLE_NOTICE_RE.test(text);
}
export function localOnlyRow(row: Row | null | undefined): boolean
{
    if (!row || row.type !== 'user') return false;
    if (row.isMeta || row.isCompactSummary) return true;
    const c = row.message && row.message.content;
    const text = typeof c === 'string' ? c : Array.isArray(c) && c[0] && c[0].type === 'text' ? String(c[0].text || '') : '';
    return LOCAL_ONLY_RE.test(text);
}
// The timing verdict: 50 minutes or more from the last reply to the compaction's start, nothing since that could start a
// model call, and the context at or over the idle floor.
export function idleByTiming({ gapMs, promptSince, preTokens, floor }: { gapMs?: number | undefined; promptSince?: unknown; preTokens?: number | undefined; floor?: number | undefined } = {}): boolean
{
    if (gapMs === undefined || preTokens === undefined || floor === undefined || ![gapMs, preTokens, floor].every(Number.isFinite)) return false;
    return gapMs >= IDLE_GAP_MS && !promptSince && preTokens >= floor;
}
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
// SHORT-LIVED LINKS (the user's ruling, 2026-10-14). A download link that carries its own short-lived token - Jira's
// media `?token=<JWT>`, good for about 10 minutes; an S3 presigned URL's `X-Amz-Credential=AKIA...` - matched the
// credential shapes, so the secret guard refused the fetch in every session and the stop contract could ask to rotate a
// token that expires by itself. A token in a URL's QUERY whose link states a lifetime of an hour or less - the JWT's own
// `exp` (and `exp - iat`, when it carries one), S3's `X-Amz-Expires` - is a capability for that fetch, not a login.
// `shortLivedLinks` names each one (host, seconds left, kind, never the value) and `withoutShortLived` blanks them out of
// a text, so every OTHER shape in it is still judged. A header, a token outside a URL, one with no lifetime or a longer
// one keeps every check. The JWT is decoded, never verified: a forged short `exp` buys nothing a forger did not have.
export const SHORT_LIVED_MAX_S = 60 * 60;
const LINK_RE = /https?:\/\/[^\s'"`<>\\]+/gi;
const LINK_JWT_RE = /^eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}$/;
function jwtClaims(token: string): { exp?: unknown; iat?: unknown } | null
{
    try { return JSON.parse(Buffer.from((token.split('.')[1] ?? '').replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8')); }
    catch { return null; }
}
function linkTokens(link: string, nowS: number): LinkToken[]
{
    let url: URL;
    try { url = new URL(link); }
    catch { return []; }
    const out: LinkToken[] = [];
    for (const [key, value] of url.searchParams)
    {
        if (!LINK_JWT_RE.test(value)) continue;
        const claims = jwtClaims(value);
        const exp = claims && typeof claims === 'object' ? Number(claims.exp) : NaN;
        const iat = claims && typeof claims === 'object' && claims.iat !== undefined ? Number(claims.iat) : null;
        if (!Number.isFinite(exp) || exp - nowS > SHORT_LIVED_MAX_S) continue;
        if (iat !== null && (!Number.isFinite(iat) || exp - iat > SHORT_LIVED_MAX_S)) continue;
        out.push({ token: value, key, host: url.host, seconds: Math.max(0, Math.round(exp - nowS)), kind: 'jwt' });
    }
    const credential = /^((?:AKIA|ASIA)[0-9A-Z]{16})\//.exec(url.searchParams.get('X-Amz-Credential') || '');
    const expires = Number(url.searchParams.get('X-Amz-Expires'));
    if (credential && url.searchParams.get('X-Amz-Signature') && Number.isFinite(expires) && expires > 0 && expires <= SHORT_LIVED_MAX_S)
        out.push({ token: credential[1] ?? '', key: 'X-Amz-Credential', host: url.host, seconds: expires, kind: 's3' });
    return out;
}
// A JSON-escaped ampersand is the link's own `&`: a Go CLI's JSON prints `&`, and a transcript row escapes that
// backslash again.
const unescapeLinks = (text: unknown): string => String(text || '').replace(/\\+u0026/g, '&');
export function shortLivedLinks(text: unknown, now = Date.now()): LinkToken[]
{
    const out: LinkToken[] = [];
    for (const m of unescapeLinks(text).matchAll(LINK_RE)) out.push(...linkTokens(m[0], now / 1000));
    return out;
}
export function withoutShortLived(text: unknown, now = Date.now()): string
{
    return unescapeLinks(text).replace(LINK_RE, (link) =>
    {
        let kept = link;
        for (const t of linkTokens(link, now / 1000)) kept = kept.split(t.token).join('<short-lived>');
        return kept;
    });
}
// Print mode: CLAUDE_CODE_ENTRYPOINT is the CLI's own answer (review A, M8) - 2.1.283 sets it to sdk-cli in print mode,
// rewriting an inherited cli, and keeps an SDK launch's own value: one read, no torn row, and right for a resumed
// session before its first new row. Set to anything, it decides; unset, the transcript's last `entrypoint` does.
export function printMode(input?: Payload | null, env: Env = process.env): boolean
{
    try
    {
        const source = env || process.env;
        const entry = String(source.CLAUDE_CODE_ENTRYPOINT || '').trim();
        if (entry) return entry === 'sdk-cli';
        const file = input && typeof input === 'object' && typeof input.transcript_path === 'string' ? input.transcript_path : '';
        return file !== '' && transcriptField(file, 'entrypoint') === 'sdk-cli';
    }
    catch { return false; }
}
export function unattended(input?: Payload | null, env?: Env): boolean
{
    try
    {
        const source = env || process.env;
        if (String(source.ALFRED_CODE_UNATTENDED || '').trim() === '1') return true;
        // Auto-run alone is no absence (card item 11, a field session: three Stops judged 'nobody at the terminal' 28 s to 74 s
        // after the user typed): a live stamp reads as away only once the user's newest typed prompt is AWAY_AFTER_MS old.
        if (autoStampLive(input, source)) return userAway(input);
        return printMode(input, source);
    }
    catch { return false; }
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
// Guards ask instead of block (2026-11-25). A guard that stops a PreToolUse call hands its reason to askOrBlock: where a
// person can answer, Claude Code's own permission prompt shows the guard's first sentence (Yes runs the call; No refuses it
// and ends the turn, and the model gets the full reason at the user's next message - asked-calls.mts); where nobody can, the
// call is denied with the full reason, as before.
export const ASKED_PREFIX = 'A guard asked the user about this call: ';
// After a No, Claude Code ends the turn and the model writes nothing until the user does (live, 2026-11-27, 2.1.332).
export const ASK_RECOMMENDATION = 'Recommended: No, unless you meant this call - after a No, Claude stops until you write.';
// The texts of a deny that is no prompt (guard prompt classes, 2026-12-03): a route's lead line, a park's second line and the
// two lines a park may carry - the push line for the main session's first park of a run, the report line for a seat.
export const ROUTE_LEAD = 'Not asked - take this route instead: ';
export const PARK_GO_ON = "Auto-run goes on: do the work that does not need this act, and list it under 'Left for you' in the close. Do not reach this act by another command.";
// The env value a dispatcher sets for a guard it runs inside its own block (the --with-sensitive runner's line): that guard
// reports its class and route, and the dispatcher parks once.
const GUARD_NESTED_ENV = 'ALFRED_CODE_GUARD_NESTED';
export const nestedGuard = (env?: Env | null): boolean => !!env && env[GUARD_NESTED_ENV] === '1';
export const PARK_ACT_MAX = 300;
export const PARK_REASON_MAX = 200;
export const PARK_SHELL_TOOLS = new Set(['Bash', 'PowerShell', 'Monitor', 'Shell']);
export const PARKED_FILE_PREFIX = 'PARKED-';
export const PARKED_FILE_SUFFIX = '.jsonl';
export const PUSH_MARKER_SUFFIX = '.push';
export const HELD_MARKER_SUFFIX = '.held';
export const RUN_AT_RE = /^at:[ \t]*(\S+)/m;
export const pushLine = (act: string): string => `First parked act of this run: send one push notification now (PushNotification, where this session has it): 'Auto-run parked: ${act}'.`;
export const seatLine = (act: string): string => `Say in your report: 'Parked for the user: ${act}'.`;
export const ASK_CONTEXT_MIDDLE = '. If the result shows the call ran, the user approved it - do not redo it. If the user declined: ';
export const ASK_SENTENCE_MAX = 400;
export const BLOCK_LEAD_RE = /^(?:Blocked|Held once): /;
export const SENTENCE_END_RE = /^[\s\S]*?[.!?](?=\s|$)/;
// A code span (`...`) is read whole first, so a `.` or `..` path word inside one (`cd ..`) is no sentence stop; text with an
// unpaired backtick takes the plain read above.
export const SPAN_SENTENCE_END_RE = /^(?:`[^`]*`|[^`])*?[.!?](?=\s|$)/;
const NO_ANSWER_MODES = new Set<unknown>(['dontAsk', 'bypassPermissions']);
const SUBAGENT_HANDBACK = 'SubagentHandback';
export const guardLabel = (guard: unknown): string =>
{
    try { return guard ? `alfred-code ${guard}` : 'alfred-code'; }
    catch { return 'alfred-code'; }
};
// Whether a person can answer a prompt for this call. False for anything but a plain-object payload, the handback tool, a
// Cursor payload, a mode that never prompts, ALFRED_CODE_UNATTENDED=1, print mode and the rollback switch
// ALFRED_CODE_GUARD_ASK=0. It never reads the auto-run stamp: an idle user under auto-run is asked. A throw reads as false.
export function canAsk(input: unknown, env: Env = process.env): boolean
{
    try
    {
        if (!isPlainObject(input)) return false;
        if (input.tool_name === SUBAGENT_HANDBACK) return false;
        if (cursorHost(input)) return false;
        if (NO_ANSWER_MODES.has(input.permission_mode)) return false;
        const source = env || process.env;
        if (String(source.ALFRED_CODE_UNATTENDED || '').trim() === '1') return false;
        if (printMode(input, source)) return false;
        return String(envOf(source, 'GUARD_ASK') ?? '').trim() !== '0';
    }
    catch { return false; }
}
// The three classes a guard block carries (guard prompt classes, 2026-12-03): a route has a safe way round and is never
// asked, a critical act cannot be undone, a routine act can.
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
// Whether a critical act counts as asked of nobody: level low always, else the user's newest typed prompt is old (userAway).
export function awayNow(input?: Payload | null, env?: Env): boolean
{
    return guardLevel(env) === 'low' || userAway(input);
}
// What a guard block does for a class, the caller and the mode: 'ask' the user, 'deny' with no prompt, or 'park' the act
// for the close. Level high gives today's result first; a hand-back is never parked; a route is never asked; a plugin walk
// under auto-run asks, since its asks go to the user; a throw reads as today's result.
export function guardMode(input?: Payload | null, env?: Env, cls?: unknown): string
{
    const askable = canAsk(input, env);
    try
    {
        if (guardLevel(env) === 'high') return askable ? 'ask' : 'deny';
        if (input && input.tool_name === SUBAGENT_HANDBACK) return 'deny';
        const kind = classOf(cls);
        if (kind === 'route') return 'deny';
        const auto = autoRunFor(input, env) && !pluginWalkNow(input);
        const parkOrDeny = auto ? 'park' : 'deny';
        if (!askable) return parkOrDeny;
        if (input && input.agent_id) return parkOrDeny;
        if (!auto) return 'ask';
        if (kind === 'routine') return 'park';
        return awayNow(input, env) ? 'park' : 'ask';
    }
    catch { return askable ? 'ask' : 'deny'; }
}
export const rootOfCall = (input: Payload | null | undefined, env?: Env): string => (env || process.env).CLAUDE_PROJECT_DIR || (input && typeof input.cwd === 'string' ? input.cwd : '');
// The credential shapes a parked act is masked by: a copy of guard-secret-value.js SECRET_SHAPE (meta/shared-rules.json
// credential-literal-shapes holds the copies equal), with the g flag for a replace. A parked act is stored in a list file, sent in
// the push line and the seat line and printed by the Stop hook, so a value in it would be a new copy of the exposure; a URL's
// userinfo password, a secret-named query value and a PEM private key are masked beside the shapes.
export const SECRET_SHAPE = /\b(sntryu_[0-9a-f]{16,}|ctx7sk-[0-9a-f-]{16,}|ghp_[A-Za-z0-9]{20,}|gho_[A-Za-z0-9]{20,}|glpat-[0-9A-Za-z_-]{20,}|sk-ant-[A-Za-z0-9_-]{20,}|xox[baprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/;
const SECRET_SHAPE_GLOBAL = new RegExp(SECRET_SHAPE.source, 'g');
const URL_USERINFO_RE = /(:\/\/[^\s\/:@'"]+:)[^\s\/@'"]+@/g;
const SECRET_QUERY_RE = /([?&](?:[\w.-]*(?:token|secret|password|passwd|api[_-]?key|apikey|signature|auth)[\w.-]*|key|sig|pwd)=)[^&\s'"]+/gi;
const PEM_BLOCK_RE = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----[\s\S]*?(?:-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----|$)/g;
const REDACTED = '<redacted>';
export const redactShapes = (text: unknown): string => String(text == null ? '' : text)
    .replace(PEM_BLOCK_RE, REDACTED).replace(SECRET_SHAPE_GLOBAL, REDACTED)
    .replace(URL_USERINFO_RE, `$1${REDACTED}@`).replace(SECRET_QUERY_RE, `$1${REDACTED}`);
