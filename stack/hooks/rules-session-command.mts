// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// rules-session.js - the rule loader: the rules in `.alfred/stack/rules` (and each workspace member's) sent as context.
// A SessionStart and a SubagentStart row (`--part 1`) send part 1 alone on Claude Code: the always-on rules it does not load
// itself (a store rule with no same-name file in .claude/rules yet), the members index, and the notes an update clears; its
// `--part 2`-`5` SessionStart rows print nothing there, and SubagentStart has none. A Cursor payload (from the copy route's rows:
// the plugin's are node plus args, which Cursor does not run), which reads no .claude/rules
// and sends no touch event, gets every rule with no marked .cursor/rules copy in the project folder it opened (path rules with
// their globs named) and each member's rules in up to five parts at SessionStart; two members sharing a
// rule name get no note about each other. No store: nothing. Its PreToolUse branch (folded into file-guards, Claude Code only)
// calls rules-summary.mts: the touch record behind the prompt reminder's summary line, and on an edit tool the key lines of the
// path rules matching the file.
// The plugin copy yields to a copied twin by event and matcher only, never by `--part` (hook-prelude.mts).
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MEMBER_MORE_LINE, NO_RULES_SEAT, RULE_PARTS, SEATS_MOVED, SEATS_ROUTE, SEAT_START, SESSION_START, STAMP, UPDATE_HINT } from './rules-session-constants.mts';
import { cursorCopyHeld, sameFolder } from './rules-session-files.mts';
import { layoutModule, loadPrelude, rulesFor } from './rules-session-holders.mts';
import { memberIndex, memberRules } from './rules-session-members.mts';
import { parts } from './rules-session-parts.mts';
import type { HookPayload, HookPrelude, Rule, RuleSet } from './rules-session-types.mts';
// What the installer, the lint, the analyzer and the other hooks read of the loader.
export { LOCKED_RULES, PART_ROOM } from './rules-session-constants.mts';
export { rulesFor } from './rules-session-holders.mts';
export { memberIndex } from './rules-session-members.mts';
export { parts } from './rules-session-parts.mts';
export { keyLine, pathGlob, pathsOf, render } from './rules-session-read.mts';

const ENTRY_FILE = fileURLToPath(new URL('./rules-session.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them. It loads inside main only (loadPrelude): loading
// it changes the process, and scripts require this file.

// True when the stamp says the seats came through the plugin and no seat of the stack is linked into .claude/agents yet.
function seatsMoved(project: string): boolean
{
    try { if (((SEATS_ROUTE.exec(fs.readFileSync(path.join(project, ...STAMP), 'utf8')) || [])[1] || '').trim() !== 'plugin') return false; } catch { return false; }
    const dir = path.join(project, '.claude', 'agents');
    try { return !fs.readdirSync(dir).some((f) => fs.lstatSync(path.join(dir, f)).isSymbolicLink()); } catch { return true; }
}

// The payload on stdin; null where it is no JSON object.
function payloadIn(): HookPayload | null
{
    let parsed: unknown;
    try { parsed = JSON.parse(fs.readFileSync(0, 'utf8') || 'null'); } catch { return null; }
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
}

// The rules a Cursor start sends. Cursor reads no .claude/rules and sends no touch event, so it gets every rule that has no
// marked .mdc copy in the project (the installer writes one where Cursor is picked, and Cursor loads it itself), and at a
// session start the members' rules. `held` keeps every name for the members' replaces note.
// Cursor loads `.cursor/rules` of the folder it opened only: a linked worktree or a subfolder of the project has no copy there,
// so its copy stands down for none (review C1).
function cursorRules(rules: RuleSet, project: string, start: string, sessionStart: boolean, env: NodeJS.ProcessEnv): Rule[]
{
    const held = [...rules.always, ...rules.scoped];
    const sent = sameFolder(start, project) ? held.filter((r) => !cursorCopyHeld(project, r.name)) : held;
    return [...sent, ...(sessionStart ? memberRules(project, env, held.map((r) => r.name)) : [])];
}

// One probe row of a push in the session's hook-blocks ledger; its own failure is swallowed.
function probeRow(project: string, session: string, fields: Record<string, unknown>, env: NodeJS.ProcessEnv): void
{
    try
    {
        const dir = layoutModule().statsPath(project, ['hook-blocks'], env);
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${session}.jsonl`), `${JSON.stringify({ ts: new Date().toISOString(), hook: 'rules-session.js', ...fields })}\n`);
    }
    catch { /* the row is a probe */ }
}

// The PreToolUse row on the file tools: the touch record and the edit-time reminder.
function onFileTool(input: HookPayload, prelude: HookPrelude | null, env: NodeJS.ProcessEnv): void
{
    if (prelude && prelude.cursorHost(input)) return;
    (require('./rules-summary.mts') as typeof import('./rules-summary.mts')).onFileTool(input, env);
}

export function main(argv: string[] = process.argv, env: NodeJS.ProcessEnv = process.env): void
{
    const prelude = loadPrelude();
    if (prelude) prelude.blockingStdio();
    const input = payloadIn();
    if (!input) return;
    // GATE 6 (hook-prelude.mts): this hook answers Cursor in its own shape, so the prelude lets it through.
    if (prelude && prelude.cursorStandDown(input, ENTRY_FILE)) return;
    if (input.hook_event_name === 'PreToolUse') { onFileTool(input, prelude, env); return; }
    const at = argv.indexOf('--part');
    const part = at < 0 ? 0 : Number(argv[at + 1]);
    if (!Number.isInteger(part) || part < 1 || part > RULE_PARTS) return;   // a PostToolUse call, an unknown part: nothing
    const cursor = Boolean(prelude && prelude.cursorHost(input));
    if (part > 1 && !cursor) return;   // Claude Code's rows for parts 2-5 stay wired for Cursor: nothing, before any read
    const event = String(input.hook_event_name || '');
    const kind = event.charAt(0).toUpperCase() + event.slice(1);
    if (kind !== SESSION_START && kind !== SEAT_START) return;
    if (NO_RULES_SEAT.test(String(input.agent_type || '')) || (cursor && kind === SEAT_START)) return;
    const start = env.CLAUDE_PROJECT_DIR || input.cwd || process.cwd();
    const rules = rulesFor(start, env, { host: cursor ? 'cursor' : 'claude' });
    const { project } = rules;
    if (!project) return;
    const sessionStart = kind === SESSION_START;
    const moved = sessionStart && !cursor && seatsMoved(project);
    if (!rules.hasStore && !moved) return;
    // Claude Code loads a rule written to .claude/rules itself; the store text is the fallback for one not written yet.
    const sent = cursor ? cursorRules(rules, project, start, sessionStart, env) : rules.always;
    const index = sessionStart && rules.hasStore ? memberIndex(project, env) : '';
    const lead = [index, moved && SEATS_MOVED, !cursor && sent.length > 0 && UPDATE_HINT].filter(Boolean).join('\n\n');
    if (!sent.length && !lead) return;
    const out = parts(sent, cursor ? { index: lead } : { index: lead, limit: 1 });
    const text = out.parts[part - 1];
    if (!text) return;
    const safe = (id: unknown): string => (prelude ? prelude.safeSession(id) : String(id).replace(/[^\w.-]/g, '_'));
    const session = (cursor && input.conversation_id) || input.session_id;
    if (session && part === 1)
        probeRow(project, safe(session), { event, mode: 'probe', kind: 'rules-push', chars: out.parts.join('').length, parts: out.parts.length,
            unsent: out.unsent.length, source: input.source, members: index ? index.split('\n').slice(1).filter((l) => !MEMBER_MORE_LINE.test(l)).length : 0,
            agent: safe(String(input.agent_id || 'main').replace(/^agent-/, '')) }, env);
    process.stdout.write(JSON.stringify(cursor ? { additional_context: text } : { hookSpecificOutput: { hookEventName: kind, additionalContext: text } }));
}

// main starts after this module has finished evaluating, so a module main loads may require this one: an ES module still
// evaluating cannot be required (ERR_REQUIRE_CYCLE_MODULE). A throw outside the fail-open try is an unhandled
// rejection - the stack on stderr, exit 1, as the uncaught throw it was. runGuard awaits `ran`, so an exit inside it is still its verdict.
export let ran: Promise<void> | undefined;
if (IS_MAIN) ran = Promise.resolve().then(() =>
{
    const prelude = loadPrelude();
    // The empty argv: `--part` is no CLI call. setUp: false: a never set-up repository below a stamped root is served.
    try { if (!(prelude && prelude.standDown('rules-session', process.env, [], { setUp: false }))) main(); } catch { /* fail open */ }
    process.exit(0);
});
