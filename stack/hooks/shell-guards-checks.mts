// shell-guards-checks.mts - the checks the dispatcher makes itself before any guard runs: a command too long to read, a read-only seat's
// write, the foreground wait, the background and monitor notes, zsh's bare patterns and the sed note.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { isPayload, preludeOf } from './shell-guards-base.mts';
import { BACKGROUND_NOTE, CREDENTIAL_MASKED, DATA_OPENER, FOREGROUND_WAIT, FOREGROUND_WAIT_ROUTE, LENGTH_GUARDS, LOOP_MAX_CHARS, MONITOR_NOTE, NOTE_PREFIX, PARSED_MAX_CHARS, SEAT_WRITE_ROUTE, SECONDS_PER_UNIT, SELF, TOO_LONG_ROUTE, WAIT_MAX_S, ZSH_ABORTS, ZSH_QUOTE_ROUTE } from './shell-guards-constants.mts';
import { blockResult, firstLine, ledgerRow } from './shell-guards-merge.mts';
import { readOnlySeatWrite } from './shell-guards-seat.mts';
import { sedNote } from './shell-guards-sed.mts';
import type { GuardResult, Hso, LedgerFields, OwnCall, OwnChecks, Prelude, ReadCommand, ShellWrites, Word } from './shell-guards-types.mts';
import { backgroundJobs, pollLoopIn, powershellWait } from './shell-guards-wait.mts';
import { bashToolShell, edited, zshEdits } from './shell-guards-zsh.mts';
const require = createRequire(import.meta.url);

// ---- the dispatcher's own checks (audit 2026-10-10) ---------------------------------------------
// Three habits the rules state and no guard held, judged once here on the shell route - never per guard - and only where
// the stack runs its non-protective hooks (hook-prelude.mts standDown: the csv, `minimal`, a repo never set up, a Cursor
// payload):
//   - zsh (the Bash tool's shell, as bashToolShell reads it) aborts the WHOLE command on a bare glob it cannot match and on a bare
//     word opening with `=` that no command name follows (`=====` looks up a command `====`); a tool-owned glob (`--include=*.ts`, `-name *.md`) and
//     a `=word` are quoted before any guard reads the command, so every guard judges what runs (sessions 5e550118: 25
//     aborted steps; 5e550039: 44; 5e550032, 5e550034, 5e550137: `echo =====`). A brace list after `--include=` is
//     expanded the way the shell would have, one quoted word per alternative. In `auto` permission mode a call that asks
//     to run outside the sandbox cannot be rewritten: the session's first is blocked with the quoted command, later
//     ones run as written.
//   - a FOREGROUND `until` / `while` loop that sleeps holds the turn and every queued message until it ends (5e550063:
//     a question waited 6m58s; 5e550043: a sentinel that never matched ran the full 600s): blocked, naming
//     run_in_background and the Monitor tool. A `while read` loop reads input and is no poll; the command's `timeout`s
//     summing to 120s or less bound it. A foreground `tail -f` is the same wait (deep hooks review 2026-10-16). On the
//     PowerShell tool a `while` / `do` loop that runs `Start-Sleep` and a `Get-Content -Wait` are the same waits, and no
//     bound is read there (hooks audit 2026-11-29 B13-RG1, `powershellWait`).
//   - an unaddressed `sed -i` `s///` whose pattern matches more than one line of its file gets a note naming the lines
//     (5e550033: both task cards flipped).

// The command's length without the heredoc bodies no parse reads: one written to a file that the command names nowhere
// else (`git add` aside). A body fed to a shell or a runtime, one the shell expands and one a later word may run all count.
function parsedLength(command: string): number
{
    try
    {
        const sw = require('./shell-writes.mts') as ShellWrites;
        const docs = sw.heredocsOf(command);
        const outside = sw.blankHeredocs(command, docs).replace(/\bgit[ \t]+add\b[^;&|\n]*/g, '');
        let data = 0;
        for (const doc of docs)
        {
            const found = DATA_OPENER.exec(command.slice(command.lastIndexOf('\n', doc.index) + 1, doc.lineEnd).replace(/\n$/, ''));
            const targets = found ? [found[1], found[3]].filter(Boolean) : [];
            const name = targets.length === 1 ? path.basename(sw.unquote(targets[0] as string)) : '';
            if (name && outside.split(name).length === 2) data += doc.end - doc.lineEnd;
        }
        return command.length - data;
    }
    catch { return command.length; }
}
// Whether a guard runs here; one the prelude cannot say for counts as on.
function isOn(prelude: Prelude | null, guard: string): boolean
{
    try { return !prelude || !prelude.standDown(guard); }
    catch { return true; }
}

const SELF_FILE = `${SELF}.js`;
// An answer that lets the call go on and tells the model or Claude Code something.
export const passing = (hso: Hso): GuardResult => ({ guard: SELF_FILE, code: 0, stderr: '', stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', ...hso } }) });
const reasonOf = (text: string): string => firstLine(text).slice(0, 200);

// -- a command the guards cannot read in the hook's time: a hook that times out lets the call through --
function refuseTooLong({ payload, command, prelude, out, row }: Omit<OwnCall, 'sw' | 'cwd'>): boolean
{
    if (command.length <= PARSED_MAX_CHARS || parsedLength(command) <= PARSED_MAX_CHARS || !LENGTH_GUARDS.some((g) => isOn(prelude, g))) return false;
    const text = `Blocked: this command is too long to read in the hook's time (over ${PARSED_MAX_CHARS} characters of shell text), so nothing can say what it writes or deletes - nothing ran.\n`
        + 'Run a smaller piece the guards can read instead.';
    out.results.push(blockResult(payload, text, SELF_FILE, 'route', TOO_LONG_ROUTE, true));
    out.unreadable = true;
    row({ reason: reasonOf(text), detail: { branch: 'too-long' } });
    return true;
}

// -- a read-only seat's shell write (audit 2026-10-20 A-T1) --
function refuseSeatWrite({ payload, command, cwd, sw, out, row }: OwnCall): boolean
{
    const seatWrite = readOnlySeatWrite(payload, command, cwd, sw);
    if (!seatWrite) return false;
    const seat = String(payload.agent_type);
    const text = `Blocked: ${seat} is a read-only seat, and this command ${seatWrite.what} - nothing ran.\n`
        + 'A read-only seat observes and reports: no file write outside the OS temp dir, and no git command that moves the\n'
        + 'index, the working tree, a branch or a stash (a verifier\'s `git reset -q` unstaged a user\'s `git rm` - audit\n'
        + '2026-10-10). Run the read form instead (`git diff`, `git status`, `git stash list`, a dry run), write scratch output\n'
        + 'under the OS temp dir, or put the change you would make in your report for the caller to apply.';
    out.results.push(blockResult(payload, text, SELF_FILE, 'route', SEAT_WRITE_ROUTE));
    row({ reason: reasonOf(text), agent: payload.agent_id || null, tool_use_id: payload.tool_use_id || null, detail: { branch: 'read-only-seat', seat, matched: seatWrite.matched.slice(0, 120) } });
    return true;
}

const waitRow: LedgerFields = { reason: reasonOf(FOREGROUND_WAIT), detail: { branch: 'poll-loop' } };
// -- the poll loop on the PowerShell tool (hooks audit 2026-11-29 B13-RG1): the same foreground wait, in its own words --
function refusePowershellWait({ payload, input, command, out, row }: OwnCall): void
{
    if (input.run_in_background === true || !powershellWait(command)) return;
    out.results.push(blockResult(payload, FOREGROUND_WAIT, SELF_FILE, 'route', FOREGROUND_WAIT_ROUTE));
    row(waitRow);
}

// The command as the checks read it; a reader that fails leaves its part as written, or empty.
function readCommand({ command, sw }: OwnCall): ReadCommand
{
    const out: ReadCommand = { masked: command, spans: [], words: [] };
    try { out.masked = sw.blankComments(sw.blankHeredocs(command)); } catch { /* as written */ }
    try { out.spans = sw.quotedSpans(out.masked); } catch { /* none */ }
    try { out.words = sw.commandWords(command); } catch { /* none */ }
    return out;
}
// timeout's DURATION: its first operand past the options (-s / -k take a value; --signal= and --kill-after= carry one),
// with an s / m / h / d suffix (hooks review 2026-10-16: `timeout 2m` and `timeout -s KILL 60` read as unbounded).
function timeoutSeconds(argv: string[]): number
{
    let k = 0;
    while (k < argv.length && /^-/.test(argv[k] ?? '')) k += /^(?:-s|-k|--signal|--kill-after)$/.test(argv[k] ?? '') ? 2 : 1;
    const m = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(String(argv[k] || ''));
    return m ? Number(m[1]) * (SECONDS_PER_UNIT[m[2] ?? ''] ?? NaN) : NaN;
}
// Bounded means every wait in the command together stays inside WAIT_MAX_S: told to bound one loop, the model chained 110s
// loops instead, and the turn stayed held in 9 of 11 episodes (deep hooks review 2026-10-16).
function isBounded(words: Word[]): boolean
{
    const limits = words.filter((w) => /^g?timeout$/.test(w.name)).map((w) => timeoutSeconds(w.argv));
    return limits.length > 0 && limits.every(Number.isFinite) && limits.reduce((a, b) => a + b, 0) <= WAIT_MAX_S;
}
// The text with each span turned to spaces, its newlines kept, so every index still stands where it did.
function blanked(text: string, spans: ReadonlyArray<[number, number]>): string
{
    const chars = text.split('');
    for (const [a, b] of spans) for (let i = a; i < b && i < chars.length; i++) if (chars[i] !== '\n') chars[i] = ' ';
    return chars.join('');
}
// Whether a command holds the turn until something else happens: a loop that sleeps, a follow (`timeout 280 tail -f` is the same
// wait), or either in the script a shell is handed. A job the command puts in the background holds nothing.
function waits({ command, sw }: OwnCall, read: ReadCommand): boolean
{
    let code = blanked(read.masked, read.spans);
    let { words } = read;
    const jobs = read.masked.length === command.length ? backgroundJobs(code, command) : [];
    if (jobs.length)
    {
        code = blanked(code, jobs);
        try { words = sw.commandWords(blanked(command, jobs)); } catch { /* every word judged */ }
    }
    if (words.some((w) => w.name === 'tail' && w.argv.some((a) => /^-[A-Za-z0-9]*[fF][A-Za-z0-9]*$|^--follow(?:=|$)/.test(a)))) return true;
    const scripts = words.filter((w) => /^(?:ba|z|da|k)?sh$/.test(w.name)).map((w) => w.argv[w.argv.findIndex((a) => /^-[A-Za-z]*c[A-Za-z]*$/.test(a)) + 1] || '').filter(Boolean);
    // a command past LOOP_MAX_CHARS is not judged for a loop, as before the linear scan
    return [code, ...scripts].some((text) => text.length <= LOOP_MAX_CHARS && pollLoopIn(text));
}
// -- the poll loop on the Bash tool (a Monitor command IS the background watch) --
function refuseWait(call: OwnCall, read: ReadCommand): void
{
    const { payload, tool, input, out, row } = call;
    if (tool !== 'Bash' || input.run_in_background === true || isBounded(read.words) || !waits(call, read)) return;
    out.results.push(blockResult(payload, FOREGROUND_WAIT, SELF_FILE, 'route', FOREGROUND_WAIT_ROUTE));
    row(waitRow);
}

// -- what is said once: an exclusive marker in the hook's log folder, else the temp folder --
const markerPart = (v: unknown): string => String(v || '').replace(/[^\w.-]/g, '_').slice(-80);
// Whether this call is the first to claim `name`; false where it was claimed before, or no marker can be written.
function claimOnce(prelude: Prelude | null, name: string): boolean
{
    try
    {
        const dir = (prelude && typeof prelude.envOf === 'function' && prelude.envOf(process.env, 'HOOK_LOG_DIR')) || os.tmpdir();
        fs.writeFileSync(path.join(dir, `${NOTE_PREFIX}${name}`), new Date().toISOString(), { flag: 'wx' });
        if (prelude && typeof prelude.sweepStale === 'function') prelude.sweepStale(dir, NOTE_PREFIX);
        return true;
    }
    catch { return false; }
}

// -- the first background call: how to watch it (audit 2026-10-14 RU04) --
// The always-on quality-gates rule keeps 'a wait measured in minutes runs in the background'; these mechanics ride
// the first run_in_background Bash call of each actor (the main session or one seat), once - an exclusive marker -
// where they apply, instead of every session's context (533 chars there; a background call in 24.8% of sessions).
// The first Monitor call of each actor gets its own note under its own marker (audit 2026-10-20 C32): a session whose
// background Bash heard the note an hour earlier still hears the per-wake rule where the watch starts.
function watchNote({ payload, tool, input, prelude, out, row }: OwnCall): void
{
    const watch = tool === 'Bash' && input.run_in_background === true ? { kind: '', branch: 'bg-note', note: BACKGROUND_NOTE }
        : tool === 'Monitor' ? { kind: 'mon-', branch: 'monitor-note', note: MONITOR_NOTE } : null;
    if (!watch || !claimOnce(prelude, `${watch.kind}${markerPart(payload.session_id || 'nosession')}-${markerPart(payload.agent_id || 'main')}`)) return;
    row({ mode: 'probe', kind: watch.branch, reason: `probe: ${watch.branch}`, detail: { branch: watch.branch } });
    out.results.push(passing({ additionalContext: watch.note }));
}

// -- the zsh traps: quote what zsh would expand and abort on --
function quoteForZsh({ payload, input, command, prelude, out, row }: OwnCall, read: ReadCommand): void
{
    const edits = bashToolShell(process.env) === 'zsh' ? zshEdits(read) : [];
    if (!edits.length) return;
    const fixed = edited(command, edits);
    const mode = typeof payload.permission_mode === 'string' && payload.permission_mode ? { permissionMode: payload.permission_mode } : {};
    const detail = { branch: 'zsh-quote', fixes: edits.length, ...mode };
    // In `auto` mode Claude Code takes a plugin hook's rewrite of a shell call, except for one that asks to run outside
    // the sandbox (code.claude.com/docs/en/hooks, 'PreToolUse updatedInput in auto mode').
    if (payload.permission_mode !== 'auto' || input.dangerouslyDisableSandbox !== true)
    {
        row({ mode: 'rewrite', reason: 'rewrite: zsh-quote', detail });
        const next = { ...input, command: fixed };
        out.stdin = Buffer.from(JSON.stringify({ ...payload, tool_input: next }));
        out.results.push(passing({ updatedInput: next }));
        return;
    }
    // There the session's first such command is given back quoted, to teach the form, and later ones run as written:
    // a bare pattern costs one retry, and every guard judges what runs.
    if (!claimOnce(prelude, `zsh-${markerPart(payload.session_id || 'nosession')}`)) return;
    // the prelude is loaded here: shell-writes.mts, required for the call, imports it
    const shown = (require('./hook-prelude.mts') as Prelude).redactShapes(fixed);
    const isMasked = shown !== fixed;
    const text = `Blocked: ${ZSH_ABORTS} - nothing ran.\nRun it quoted:\n${shown}${isMasked ? `\n${CREDENTIAL_MASKED}: put your own value back before you run it.` : ''}`;
    // A deny at every guard level: an approved ask would run the bare pattern, so neither answer could work. Where
    // another guard refuses the command too, the dispatcher takes the second text, which recommends no run.
    const beside = { ...blockResult(payload, `${ZSH_ABORTS}. Quoted, it reads:\n${shown}${isMasked ? `\n${CREDENTIAL_MASKED}.` : ''}`, SELF_FILE, 'route', undefined, true), after: true };
    const alone = blockResult(payload, text, SELF_FILE, 'route', ZSH_QUOTE_ROUTE, true);
    out.results.push(alone);
    out.quoting = { alone, beside };
    row({ reason: reasonOf(text), detail });
}

// -- an unaddressed sed -i s/// over several lines --
function noteSed(call: OwnCall, words: Word[]): void
{
    const note = sedNote(call, words);
    if (!note) return;
    call.row({ mode: 'probe', kind: 'sed-multi-match', reason: 'probe: sed-multi-match', detail: { branch: 'sed-multi-match' } });
    call.out.results.push(passing({ additionalContext: note }));
}

export function ownChecks(stdin: Buffer): OwnChecks
{
    const out: OwnChecks = { stdin, results: [] };
    let payload: unknown;
    try { payload = JSON.parse(stdin.toString('utf8')); }
    catch { return out; }
    if (!isPayload(payload)) return out;
    const tool = String(payload.tool_name || '');
    const input: Record<string, unknown> = payload.tool_input && typeof payload.tool_input === 'object' ? payload.tool_input : {};
    const command = typeof input.command === 'string' ? input.command : '';
    if (!command || !/^(?:Bash|PowerShell|Monitor)$/.test(tool)) return out;
    const prelude = preludeOf();
    const given = payload;
    const said = { payload: given, tool, input, command, prelude, out, row: (fields: LedgerFields) => ledgerRow(given, prelude, fields) };
    // Ahead of the dispatcher's own stand-down: the guards it protects stay on where that one steps aside.
    if (refuseTooLong(said)) return out;
    try { if (prelude && (prelude.standDown(SELF) || prelude.cursorStandDown(payload, path.join(import.meta.dirname, 'shell-guards-command.mts')))) return out; }
    catch { /* gates unreadable: judged */ }
    let sw: ShellWrites;
    try { sw = require('./shell-writes.mts') as ShellWrites; }
    catch { return out; }
    const cwd = (typeof payload.cwd === 'string' && payload.cwd) || process.env.CLAUDE_PROJECT_DIR || process.cwd();
    const call: OwnCall = { ...said, sw, cwd };
    if (refuseSeatWrite(call)) return out;
    if (tool === 'PowerShell') { refusePowershellWait(call); return out; }
    const read = readCommand(call);
    refuseWait(call, read);
    watchNote(call);
    quoteForZsh(call, read);
    noteSed(call, read.words);
    return out;
}
