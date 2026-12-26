// shell-guards-checks.mts - the checks the dispatcher makes itself before any guard runs: a read-only seat's write, the foreground wait and the background and monitor notes.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.
import fs, { type Stats } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { GitRead, LedgerFields, OwnChecks, Payload, Prelude, SeatWrite, ShellWrites, Word } from './shell-guards-types.mts';
import { SELF, isPayload } from './shell-guards-base.mts';
import { blockResult, firstLine, ledgerRow } from './shell-guards-merge.mts';
import { pollLoopIn, powershellWait } from './shell-guards-wait.mts';
const require = createRequire(import.meta.url);

// ---- the dispatcher's own checks (audit 2026-10-10) ---------------------------------------------
// Three habits the rules state and no guard held, judged once here on the shell route - never per guard - and only where
// the stack runs its non-protective hooks (hook-prelude.mts standDown: the csv, `minimal`, a repo never set up, a Cursor
// payload):
//   - zsh (the Bash tool's shell, as bashToolShell reads it) aborts the WHOLE command on a bare glob it cannot match and on a bare
//     word opening with `=` that no command name follows (`=====` looks up a command `====`); a tool-owned glob (`--include=*.ts`, `-name *.md`) and
//     a `=word` are quoted before any guard reads the command, so every guard judges what runs (sessions 5e550118: 25
//     aborted steps; 5e550039: 44; 5e550032, 5e550034, 5e550137: `echo =====`). A brace list after `--include=` is
//     expanded the way the shell would have, one quoted word per alternative. In `auto` permission mode the call is
//     blocked with the quoted command instead: Claude Code can deny a call a hook changed there.
//   - a FOREGROUND `until` / `while` loop that sleeps holds the turn and every queued message until it ends (5e550063:
//     a question waited 6m58s; 5e550043: a sentinel that never matched ran the full 600s): blocked, naming
//     run_in_background and the Monitor tool. A `while read` loop reads input and is no poll; the command's `timeout`s
//     summing to 120s or less bound it. A foreground `tail -f` is the same wait (deep hooks review 2026-10-16). On the
//     PowerShell tool a `while` / `do` loop that runs `Start-Sleep` and a `Get-Content -Wait` are the same waits, and no
//     bound is read there (hooks audit 2026-11-29 B13-RG1, `powershellWait`).
//   - an unaddressed `sed -i` `s///` whose pattern matches more than one line of its file gets a note naming the lines
//     (5e550033: both task cards flipped).
// What the first background call of an actor is told (RU04): the watch mechanics the quality-gates rule used to carry.
export const BACKGROUND_NOTE = 'Background wait (alfred-quality-gates.md): one command whose end is all that matters needs nothing more - its exit '
    + 're-invokes you. A suite of unknown length (failures show long before its end), a condition inside a run or across several '
    + 'arms takes the `Monitor` tool when you start it - on the failure lines plus an alert when the output goes quiet (deferred: '
    + '`ToolSearch select:Monitor` first). Poll it through `Monitor` or its new lines, never a whole-log re-read. A \'what is '
    + 'running\' check keys on a specific PID, marker file or output sentinel, never a bare process-name grep; task lists track '
    + 'tasks, not shells. Tell the user ONE start line - what runs and when it should finish - then nothing until the result or a '
    + 'failure: one watch whose command ends on either (an `until` on the result line or a crash signature), never a reply per '
    + 'sample, never silence past the finish time you gave.';
// What the first Monitor call of an actor is told (audit 2026-10-20 C32, 5e550011 / 5e550087): the note above rode only a
// background Bash call, 1.5h before the Monitor whose per-sample lines woke 12 turns (2.8M) - every printed line is a wake.
export const MONITOR_NOTE = 'Monitor watch: every line this command prints wakes a turn. Print only on a change, a threshold, the result or a '
    + 'failure signature - never a line per sample or per loop pass (`while true; do echo ...; sleep 30; done` wakes you every 30s) - '
    + 'and end the command on the result or a crash. Tell the user ONE start line - what runs and when it should finish - then '
    + 'nothing until the result or a failure: never a reply per wake, never silence past the finish time you gave.';
// The foreground-wait denial, on the Bash tool (audit 2026-10-10 C25) and the PowerShell tool (hooks audit 2026-11-29 B13-RG1).
const FOREGROUND_WAIT = 'Blocked: a FOREGROUND wait - nothing ran. Wait in the background instead:\n'
    + '  - the same command with `run_in_background: true` - its exit re-invokes you, and you keep working meanwhile;\n'
    + '  - or the `Monitor` tool on the condition or the log line (deferred: `ToolSearch select:Monitor` first).\n'
    + 'A sleeping `until` / `while` loop, a `tail -f` or a chain of bounded waits - in PowerShell a `while` / `do` loop that runs\n'
    + '`Start-Sleep`, or a `Get-Content -Wait` - holds this turn and every message the user queues until it ends (measured: a\n'
    + 'question waited 6m58s; a sentinel that never matched ran the full 600s).';

// THE READ-ONLY SEATS (audit 2026-10-20 A-T1): a seat whose brief says it only observes - a verifier, a solution designer,
// an analyzer, the integration reviewer, the security auditor, the evidence gatherer, an issue diagnoser - still carries
// Bash, and a verifier's `git reset -q` unstaged a user's `git rm` (audit 2026-10-10). Keyed on the payload's
// `agent_type`, bare or the house's own prefix (another plugin's seat of that name is not ours); implementers and
// resolvers stay free. Each literal write target (shell-writes.mts scanShell: a redirect, tee, cp / mv, rm, an in-place
// edit, a PowerShell write cmdlet, a runtime's literal write) outside the OS temp dirs and `/dev`, and each git call that
// moves the index, the working tree, a ref or a stash (gitMutates, plus the plumbing that does), is the seat's write.
// A target the shell expands at run time (`> "$OUT"`, a computed interpreter path) cannot be judged and passes.
const READ_ONLY_SEAT = /^(?:alfred-code:)?(?:[a-z][\w-]*-verifier|[a-z][\w-]*-solution-designer|integration-reviewer|security-auditor|evidence-gatherer|[a-z][\w-]*-analyzer|issue-diagnoser-[a-z][\w-]*)$/;
const SEAT_GIT_WRITES = new Set(['update-index', 'update-ref', 'symbolic-ref', 'worktree', 'gc', 'prune', 'notes', 'replace', 'filter-branch', 'read-tree', 'checkout-index']);
// A shell word as the path it names: unquoted, `~` the home folder, in this system's own spelling.
const pathWord = (sw: ShellWrites) => (word: string): string => sw.nativePath(sw.unquote(word).replace(/^~(?=$|[\\/])/, os.homedir()));
function readOnlySeatWrite(payload: Payload, command: string, cwd: string, sw: ShellWrites): SeatWrite | null
{
    if (!READ_ONLY_SEAT.test(String(payload.agent_type || ''))) return null;
    const real = (p: string): string => { try { return fs.realpathSync.native(p); } catch { return path.resolve(p); } };
    const scratch = [os.tmpdir(), process.env.TMPDIR, process.env.TEMP, process.env.TMP, '/tmp', '/private/tmp', '/var/tmp']
        .filter((d): d is string => Boolean(d)).map((d) => real(d));
    const inside = (p: string, d: string): boolean => p === d || p.startsWith(d.endsWith(path.sep) ? d : d + path.sep);
    // The project is never scratch, wherever it lives: a checkout under /tmp (a CI runner's, a throwaway clone) left every
    // write in it exempt as a temp-dir write (found by the gate's Linux leg, 2026-10-20).
    const project = real(process.env.CLAUDE_PROJECT_DIR || payload.cwd || cwd);
    const isScratch = (p: string): boolean => !inside(p, project) && scratch.some((d) => inside(p, d));
    let scan: ReturnType<ShellWrites['scanShell']> | null;
    try { scan = sw.scanShell(command, { cwd }); }
    catch { scan = null; }
    if (scan)
    {
        const norm = pathWord(sw);
        for (const t of scan.targets)
        {
            const raw = scan.expandVars(t.raw);
            if (!raw || sw.isVar(raw) || raw === sw.UNKNOWN_WRITE) continue;
            if (/^\/dev(?:\/|$)/.test(raw) || /^(?:nul|NUL|\$null)$/.test(raw)) continue;
            const base = sw.anchorAt(scan.cds, t.index, cwd, norm) || cwd;
            const name = norm(raw);
            let abs = path.isAbsolute(name) ? name : path.resolve(base, name);
            const dir = real(path.dirname(abs));
            abs = path.join(dir, path.basename(abs));
            if (isScratch(abs)) continue;
            return { what: `writes ${raw} (${t.what || 'a write'})`, matched: raw };
        }
    }
    // A git call in a repository of its own under the OS temp dir (a scratch clone, a temp export) is scratch: the
    // nearest `.git` is a directory there. A `.git` file - a worktree, a submodule - may share the project's refs, so it
    // is never scratch.
    const ownScratchRepo = (d: string | null | undefined): boolean =>
    {
        if (!d || !isScratch(d)) return false;
        for (let at = d; ; at = path.dirname(at))
        {
            let st: Stats | null = null;
            try { st = fs.statSync(path.join(at, '.git')); } catch { /* keep climbing */ }
            if (st) return st.isDirectory() && isScratch(at);
            if (path.dirname(at) === at) return true;
        }
    };
    let read: GitRead | null;
    try { read = sw.gitText(command, cwd); }
    catch { read = null; }
    for (const call of (read && read.calls) || [])
    {
        const sub = call.sub;
        const argv = (call.argv || []).map(String);
        if (!sub) continue;
        let writes = sw.gitMutates(sub, argv) || SEAT_GIT_WRITES.has(sub) || (sub === 'reflog' && /^(?:expire|delete)$/.test(argv[0] || ''));
        if (sub === 'clean' && argv.some((a) => a === '--dry-run' || /^-[A-Za-z]*n[A-Za-z]*$/.test(a))) writes = false;
        if (sub === 'apply' && argv.some((a) => /^--(?:check|stat|numstat|summary)$/.test(a)) && !argv.some((a) => /^--(?:apply|index|cached)$/.test(a))) writes = false;
        if (sub === 'worktree' && /^(?:list)$/.test(argv[0] || '')) writes = false;
        // bisect moves HEAD and the tree; its log, visualize / view and terms only read (audit 2026-10-21 agents T1-2)
        if (sub === 'bisect') writes = !/^(?:log|visualize|view|terms|help)$/.test(argv[0] || '');
        if (writes && read && ownScratchRepo(read.callDir ? read.callDir(call) : cwd)) writes = false;
        if (writes) return { what: `runs \`git ${[sub, ...argv].join(' ').slice(0, 80)}\`, which changes the repository`, matched: `git ${sub}` };
    }
    return null;
}

// The shell the Bash tool runs a command in (code.claude.com/docs/en/env-vars, CLAUDE_CODE_SHELL): that variable where it
// names a bash or a zsh, else $SHELL where it does. Where neither does, Claude Code takes the first zsh, then bash, it finds,
// which this hook does not look for: '' leaves the command as written.
const BASH_TOOL_SHELLS = new Set(['bash', 'zsh']);
function bashToolShell(env: NodeJS.ProcessEnv): string
{
    for (const value of [env.CLAUDE_CODE_SHELL, env.SHELL])
    {
        const name = path.basename(String(value || ''));
        if (BASH_TOOL_SHELLS.has(name)) return name;
    }
    return '';
}

// The shell text the guards read: past this a guard's work can outlast the hook (`rm` of 100,000 names ran 190 s).
const PARSED_MAX_CHARS = 256 * 1024;
const LENGTH_GUARDS = ['guard-catastrophic-rm', 'guard-cross-project-write'];
// An opener line that only writes its quoted-tag heredoc to a file: `cat > f <<'TAG'`, either order, `mkdir -p d &&` first.
const DATA_WORD = `"[^"$\`\\\\]*"|'[^']*'|[\\w./-]+`;
const DATA_OPENER = new RegExp(`^[ \\t]*(?:mkdir -p [\\w./ -]+&&[ \\t]*)?cat(?:[ \\t]*>>?[ \\t]*(${DATA_WORD}))?[ \\t]*<<-?[ \\t]*(['"])[\\w.-]+\\2(?:[ \\t]*>>?[ \\t]*(${DATA_WORD}))?[ \\t]*$`);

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

export function ownChecks(stdin: Buffer): OwnChecks
{
    const out: OwnChecks = { stdin, results: [] };
    let parsed: unknown;
    try { parsed = JSON.parse(stdin.toString('utf8')); }
    catch { return out; }
    if (!isPayload(parsed)) return out;
    const payload: Payload = parsed;
    const tool = String(payload.tool_name || '');
    const input: Record<string, unknown> = payload.tool_input && typeof payload.tool_input === 'object' ? payload.tool_input : {};
    const command = typeof input.command === 'string' ? input.command : '';
    if (!command || !/^(?:Bash|PowerShell|Monitor)$/.test(tool)) return out;
    let prelude: Prelude | null = null;
    try { prelude = require('./hook-prelude.mts') as Prelude; }
    catch { prelude = null; }
    const row = (fields: LedgerFields) => ledgerRow(payload, prelude, fields);

    // -- a command the guards cannot read in the hook's time: a hook that times out lets the call through --
    // Ahead of the dispatcher's own stand-down: the guards it protects stay on where that one steps aside.
    if (command.length > PARSED_MAX_CHARS && parsedLength(command) > PARSED_MAX_CHARS && LENGTH_GUARDS.some((g) => isOn(prelude, g)))
    {
        const text = `Blocked: this command is too long to read in the hook's time (over ${PARSED_MAX_CHARS} characters of shell text), so nothing can say what it writes or deletes - nothing ran.\n`
            + 'Run a smaller piece the guards can read instead.';
        out.results.push(blockResult(payload, text, `${SELF}.js`, 'route', TOO_LONG_ROUTE, true));
        out.unreadable = true;
        row({ reason: firstLine(text).slice(0, 200), detail: { branch: 'too-long' } });
        return out;
    }
    try { if (prelude && (prelude.standDown(SELF) || prelude.cursorStandDown(payload, path.join(import.meta.dirname, 'shell-guards-command.mts')))) return out; }
    catch { /* gates unreadable: judged */ }
    let sw: ShellWrites;
    try { sw = require('./shell-writes.mts') as ShellWrites; }
    catch { return out; }
    const root = process.env.CLAUDE_PROJECT_DIR || (typeof payload.cwd === 'string' && payload.cwd) || process.cwd();
    const cwd = typeof payload.cwd === 'string' && payload.cwd ? payload.cwd : root;

    // -- a read-only seat's shell write (audit 2026-10-20 A-T1) --
    const seatWrite = readOnlySeatWrite(payload, command, cwd, sw);
    if (seatWrite)
    {
        const seat = String(payload.agent_type);
        const text = `Blocked: ${seat} is a read-only seat, and this command ${seatWrite.what} - nothing ran.\n`
            + 'A read-only seat observes and reports: no file write outside the OS temp dir, and no git command that moves the\n'
            + 'index, the working tree, a branch or a stash (a verifier\'s `git reset -q` unstaged a user\'s `git rm` - audit\n'
            + '2026-10-10). Run the read form instead (`git diff`, `git status`, `git stash list`, a dry run), write scratch output\n'
            + 'under the OS temp dir, or put the change you would make in your report for the caller to apply.';
        out.results.push(blockResult(payload, text, `${SELF}.js`, 'route', SEAT_WRITE_ROUTE));
        row({ reason: firstLine(text).slice(0, 200), agent: payload.agent_id || null, tool_use_id: payload.tool_use_id || null, detail: { branch: 'read-only-seat', seat, matched: seatWrite.matched.slice(0, 120) } });
        return out;
    }
    // -- the poll loop on the PowerShell tool (hooks audit 2026-11-29 B13-RG1): the same foreground wait, in its own words --
    if (tool === 'PowerShell')
    {
        if (input.run_in_background !== true && powershellWait(command))
        {
            out.results.push(blockResult(payload, FOREGROUND_WAIT, `${SELF}.js`, 'route', FOREGROUND_WAIT_ROUTE));
            row({ reason: firstLine(FOREGROUND_WAIT).slice(0, 200), detail: { branch: 'poll-loop' } });
        }
        return out;
    }
    if (!/^(?:Bash|Monitor)$/.test(tool)) return out;
    let masked = command;
    try { masked = sw.blankComments(sw.blankHeredocs(command)); }
    catch { masked = command; }
    let spans: Array<[number, number]> = [];
    try { spans = sw.quotedSpans(masked); }
    catch { spans = []; }
    const quoted = (i: number) => spans.some(([a, b]) => i >= a && i < b);

    // -- the poll loop (the Bash tool here, the PowerShell tool above: a Monitor command IS the background watch) --
    let words: Word[] = [];
    try { words = sw.commandWords(command); }
    catch { words = []; }
    // timeout's DURATION: its first operand past the options (-s / -k take a value; --signal= and --kill-after= carry one),
    // with an s / m / h / d suffix (hooks review 2026-10-16: `timeout 2m` and `timeout -s KILL 60` read as unbounded).
    const timeoutSeconds = (argv: string[]): number =>
    {
        let k = 0;
        while (k < argv.length && /^-/.test(argv[k] ?? '')) k += /^(?:-s|-k|--signal|--kill-after)$/.test(argv[k] ?? '') ? 2 : 1;
        const m = /^(\d+(?:\.\d+)?)([smhd]?)$/.exec(String(argv[k] || ''));
        const secondsPerUnit: Record<string, number> = { '': 1, s: 1, m: 60, h: 3600, d: 86400 };
        return m ? Number(m[1]) * (secondsPerUnit[m[2] ?? ''] ?? NaN) : NaN;
    };
    // Bounded means every wait in the command together stays inside 120s: told to bound one loop, the model chained 110s
    // loops instead, and the turn stayed held in 9 of 11 episodes (deep hooks review 2026-10-16).
    const limits = words.filter((w) => /^g?timeout$/.test(w.name)).map((w) => timeoutSeconds(w.argv));
    const bounded = limits.length > 0 && limits.every(Number.isFinite) && limits.reduce((a, b) => a + b, 0) <= 120;
    // ... or swapped the loop for `timeout 280 tail -f` - a follow is the same wait
    const follows = words.some((w) => w.name === 'tail' && w.argv.some((a) => /^-[A-Za-z0-9]*[fF][A-Za-z0-9]*$|^--follow(?:=|$)/.test(a)));
    const chars = masked.split('');
    for (const [a, b] of spans) for (let i = a; i < b && i < chars.length; i++) if (chars[i] !== '\n') chars[i] = ' ';
    const blankQuotes = chars.join('');
    // a command past 50,000 characters is not judged for a loop, as before the linear scan
    const loopIn = (t: string): boolean => t.length <= 50000 && pollLoopIn(t);
    const shellScript = words.filter((w) => /^(?:ba|z|da|k)?sh$/.test(w.name)).map((w) => w.argv[w.argv.findIndex((a) => /^-[A-Za-z]*c[A-Za-z]*$/.test(a)) + 1] || '').filter(Boolean);
    if (tool === 'Bash' && input.run_in_background !== true && !bounded && (follows || loopIn(blankQuotes) || shellScript.some(loopIn)))
    {
        const text = FOREGROUND_WAIT;
        out.results.push(blockResult(payload, text, `${SELF}.js`, 'route', FOREGROUND_WAIT_ROUTE));
        row({ reason: firstLine(text).slice(0, 200), detail: { branch: 'poll-loop' } });
    }

    // -- the first background call: how to watch it (audit 2026-10-14 RU04) --
    // The always-on quality-gates rule keeps 'a wait measured in minutes runs in the background'; these mechanics ride
    // the first run_in_background Bash call of each actor (the main session or one seat), once - an exclusive marker -
    // where they apply, instead of every session's context (533 chars there; a background call in 24.8% of sessions).
    // The first Monitor call of each actor gets its own note under its own marker (audit 2026-10-20 C32): a session whose
    // background Bash heard the note an hour earlier still hears the per-wake rule where the watch starts.
    const watch = tool === 'Bash' && input.run_in_background === true ? { kind: '', branch: 'bg-note', note: BACKGROUND_NOTE }
        : tool === 'Monitor' ? { kind: 'mon-', branch: 'monitor-note', note: MONITOR_NOTE } : null;
    if (watch)
    {
        let first = false;
        try
        {
            const dir = (prelude && typeof prelude.envOf === 'function' && prelude.envOf(process.env, 'HOOK_LOG_DIR')) || os.tmpdir();
            const part = (v: unknown): string => String(v || '').replace(/[^\w.-]/g, '_').slice(-80);
            fs.writeFileSync(path.join(dir, `alfred-bg-note-${watch.kind}${part(payload.session_id || 'nosession')}-${part(payload.agent_id || 'main')}`), new Date().toISOString(), { flag: 'wx' });
            first = true;
            if (prelude && typeof prelude.sweepStale === 'function') prelude.sweepStale(dir, 'alfred-bg-note-');
        }
        catch { first = false; }
        if (first)
        {
            row({ mode: 'probe', kind: watch.branch, reason: `probe: ${watch.branch}`, detail: { branch: watch.branch } });
            out.results.push({ guard: `${SELF}.js`, code: 0, stderr: '', stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: watch.note } }) });
        }
    }

    // -- the zsh traps: quote what zsh would expand and abort on --
    const edits: Array<[number, number, string]> = [];
    if (bashToolShell(process.env) === 'zsh')
    {
        const tests: Array<[number, number]> = [];
        // `[[ ... ]]` and `(( ... ))` read their own operators: `==` there is no command lookup, and quoting it breaks them
        // each opener to the first closer after it - an opener with no closer left in the text is skipped at once, where a
        // lazy match from every opener to the end was quadratic (audit 2026-10-21 H5: 12.8 s at 320,000 openers)
        const CLOSER: Record<string, string> = { '[[': ']]', '((': '))' };
        const lastClose: Record<string, number> = { ']]': masked.lastIndexOf(']]'), '))': masked.lastIndexOf('))') };
        for (let i = 0; i < masked.length - 1; i++)
        {
            const close = CLOSER[masked.slice(i, i + 2)];
            if (!close || (lastClose[close] ?? -1) < i + 2) continue;
            const end = masked.indexOf(close, i + 2) + 2;
            if (!quoted(i)) tests.push([i, end]);
            i = end - 1;
        }
        const inTest = (i: number): boolean => tests.some(([a, b]) => i >= a && i < b);
        const END = '(?=$|[\\s;|&()<>])';
        const BARE = "[^\\s;|&()<>'\"`\\\\$]*";
        const braces = (v: string): string[] => { const g = /\{([^{}]*,[^{}]*)\}/.exec(v); return g ? (g[1] ?? '').split(',').flatMap((alt) => braces(v.slice(0, g.index) + alt + v.slice(g.index + g[0].length))) : [v]; };
        for (const m of masked.matchAll(new RegExp(`(^|[\\s;|&(])(--(?:include|exclude|exclude-dir)=)(${BARE}[*?[]${BARE})${END}`, 'g')))
        {
            const [, lead = '', option = '', glob = ''] = m;
            const at = m.index + lead.length;
            if (quoted(at) || inTest(at)) continue;
            edits.push([at, at + option.length + glob.length, braces(glob).map((v) => `${option}'${v}'`).join(' ')]);
        }
        for (const m of masked.matchAll(new RegExp(`(^|[\\s;|&(])(-(?:i?name|i?path|i?wholename))(\\s+)(${BARE}[*?[]${BARE})${END}`, 'g')))
        {
            const [, lead = '', option = '', space = '', glob = ''] = m;
            const at = m.index + lead.length + option.length + space.length;
            if (quoted(at) || inTest(at) || glob.includes('{')) continue;
            edits.push([at, at + glob.length, `'${glob}'`]);
        }
        for (const m of masked.matchAll(new RegExp(`(^|[\\s;|&(])(=${BARE})${END}`, 'g')))
        {
            const [, lead = '', word = ''] = m;
            const at = m.index + lead.length;
            // `=ls` is the path of ls; only a word no command name follows (`=====`, `==x`) aborts the line
            if (word.length < 2 || /^=[\p{L}\p{N}_/.]/u.test(word) || quoted(at) || inTest(at)) continue;
            edits.push([at, at + word.length, `'${word}'`]);
        }
    }
    if (edits.length)
    {
        let fixed = command;
        for (const [a, b, rep] of edits.sort((x, y) => y[0] - x[0])) fixed = fixed.slice(0, a) + rep + fixed.slice(b);
        const pm = typeof payload.permission_mode === 'string' && payload.permission_mode ? { permissionMode: payload.permission_mode } : {};
        const detail = { branch: 'zsh-quote', fixes: edits.length, ...pm };
        // In `auto` mode Claude Code can deny a call a hook changed, since its server reviewed the input the model wrote: the
        // command is given back instead, and every guard judges it as written.
        if (payload.permission_mode === 'auto')
        {
            // the prelude is loaded here: shell-writes.mts, required above, imports it
            const shown = (require('./hook-prelude.mts') as Prelude).redactShapes(fixed);
            const masked = shown !== fixed;
            const text = `Blocked: ${ZSH_ABORTS} - nothing ran.\nRun it quoted:\n${shown}${masked ? `\n${CREDENTIAL_MASKED}: put your own value back before you run it.` : ''}`;
            // A deny at every guard level: an approved ask would run the bare pattern, so neither answer could work. Where
            // another guard refuses the command too, the dispatcher takes the second text, which recommends no run.
            const beside = { ...blockResult(payload, `${ZSH_ABORTS}. Quoted, it reads:\n${shown}${masked ? `\n${CREDENTIAL_MASKED}.` : ''}`, `${SELF}.js`, 'route', undefined, true), after: true };
            const alone = blockResult(payload, text, `${SELF}.js`, 'route', ZSH_QUOTE_ROUTE, true);
            out.results.push(alone);
            out.quoting = { alone, beside };
            row({ reason: firstLine(text).slice(0, 200), detail });
        }
        else
        {
            row({ mode: 'rewrite', reason: 'rewrite: zsh-quote', detail });
            const next = { ...payload, tool_input: { ...input, command: fixed } };
            out.stdin = Buffer.from(JSON.stringify(next));
            out.results.push({ guard: `${SELF}.js`, code: 0, stderr: '', stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', updatedInput: { ...input, command: fixed } } }) });
        }
    }

    // -- an unaddressed sed -i s/// over several lines --
    const notes: string[] = [];
    const toPath = pathWord(sw);
    let cds: ReturnType<ShellWrites['scanShell']>['cds'] | null | undefined; // read once for the command: one scan for each sed took 9 s over 2,000
    for (const w of words)
    {
        if (w.name !== 'sed' || !w.argv.some((a) => /^(?:-[A-Za-z]*i|--in-place)/.test(a)) || notes.length) continue;
        const scripts: string[] = [];
        const files: string[] = [];
        let ere = false;
        let scriptFile = false;
        const explicit = w.argv.some((a) => /^(?:-e|--expression(?:=[\s\S]*)?)$/.test(a));
        for (let k = 0; k < w.argv.length; k++)
        {
            const a = w.argv[k] ?? '';
            if (a === '-e' || a === '--expression') { scripts.push(w.argv[++k] || ''); continue; }
            if (a.startsWith('--expression=')) { scripts.push(a.slice('--expression='.length)); continue; }
            // BSD sed takes the backup suffix as the next word: '' or .bak
            if (a === '-i' && /^(?:\.[\w-]+)?$/.test(w.argv[k + 1] ?? '-')) { k++; continue; }
            if (/^(?:-f|--file(?:=[\s\S]*)?)$/.test(a)) { scriptFile = true; break; }
            if (/^-[A-Za-z]*[Er]/.test(a)) ere = true;
            if (a.startsWith('-')) continue;
            if (!explicit && !scripts.length) scripts.push(a); else files.push(a);
        }
        if (scriptFile || files.length > 4) continue;
        // the folder a `cd` before the sed moved to; one the text does not name leaves nothing to count
        let folder: string | null = null;
        try
        {
            if (cds === undefined) { cds = null; cds = sw.scanShell(command, { cwd }).cds; }
            if (cds) folder = sw.anchorAt(cds, w.at, cwd, toPath);
        }
        catch { /* not counted */ }
        if (folder === null) continue;
        for (const script of scripts)
        {
            for (const cmd of script.split(/[;\n]/).map((x) => x.trim()))
            {
                const s = /^s(.)((?:(?!\1)[^\\]|\\.)*)\1((?:(?!\1)[^\\]|\\.)*)\1([gIi0-9]*)$/.exec(cmd);
                if (!s || !s[2]) continue;
                let re: RegExp;
                try
                {
                    const src = ere ? s[2] : s[2].replace(/\\([(){}+?|])|([(){}+?|])/g, (_all: string, esc: string | undefined, lit: string | undefined) => (esc ? esc : `\\${lit}`));
                    re = new RegExp(src, /[Ii]/.test(s[4] ?? '') ? 'i' : '');
                }
                catch { continue; }
                for (const f of files)
                {
                    let text = '';
                    try
                    {
                        const abs = path.resolve(folder, f);
                        if (fs.statSync(abs).size > 2 * 1024 * 1024) continue;
                        text = fs.readFileSync(abs, 'utf8');
                    }
                    catch { continue; }
                    const lines = text.split('\n').map((l, i) => (re.test(l) ? i + 1 : 0)).filter(Boolean);
                    if (lines.length > 1)
                    {
                        notes.push(`sed -i: \`${cmd.slice(0, 60)}\` has no address and its pattern matches ${lines.length} lines of ${f} (line${lines.length > 1 ? 's' : ''} ${lines.slice(0, 6).join(', ')}${lines.length > 6 ? ', ...' : ''}) - every one changes. If one line was meant, address it (\`${lines[0]}s/.../.../\`) or anchor the pattern on text only that line holds.`);
                        break;
                    }
                }
                if (notes.length) break;
            }
            if (notes.length) break;
        }
    }
    if (notes.length)
    {
        row({ mode: 'probe', kind: 'sed-multi-match', reason: 'probe: sed-multi-match', detail: { branch: 'sed-multi-match' } });
        out.results.push({ guard: `${SELF}.js`, code: 0, stderr: '', stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: notes.join('\n') } }) });
    }
    return out;
}
// The routes of the dispatcher's own blocks, each the step that gets the work done where the block stopped it.
const SEAT_WRITE_ROUTE = 'run the read form of the command (git diff, git status, a dry run), or put the change in your report for the caller to apply';
const FOREGROUND_WAIT_ROUTE = 'run the same command with run_in_background: true, or watch the condition with the Monitor tool';
const ZSH_QUOTE_ROUTE = 'run the command with the bare pattern quoted, as the text gives it';
const TOO_LONG_ROUTE = 'run a smaller piece of the command that the guards can read';
const ZSH_ABORTS = 'zsh expands a bare pattern in this command, and aborts the whole command when it matches nothing';
const CREDENTIAL_MASKED = 'A credential is masked here';
