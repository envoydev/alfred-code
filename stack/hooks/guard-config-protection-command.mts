// guard-config-protection-command.mts - PreToolUse (Write|Edit|MultiEdit|NotebookEdit|Bash|PowerShell|Monitor, and a filesystem
// server's write_file / edit_file / move_file / append_file / copy_file under any registration name - SYS-02, FS_WRITE_TOOL in guard-config-protection-constants.mts).
// Two checks, on every route and under every stand-down: a write that switches a PROTECTIVE guard off asks the user
// (SYS-01, guardOffShell and guardOffFile), and so does a write to a project rule source or the workspace file (THE RULE STORE, below). The
// lint-config judge that shared this file - a change to an existing lint, format or strictness config, and the
// CONFIG-EDIT-ALLOW receipt that opened one - left in complexity stage 1 (B11): 0 fires in 442 sessions.
// So `guard-config-protection` in the hooks off-list, and the old ALFRED_CODE_CONFIG_PROTECT=0, switch nothing off.
import fs, { existsSync, realpathSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { docsRootEnv, reader, shell } from './guard-config-protection-base.mts';
import { AUTO_RUN_DENY, CLAUDE_DIR, COPY_FAMILY, CORE_PLUGIN, DOWNLOADS, EXTRACTS, FS_WRITE_TOOL, HOOKS_OFF_KEY, LAYS_NOTHING, PRESENCE_DENY, PS_EXPANDS, SCRIPT_DEPTH, STORE_RE, WATCHED_NAMES } from './guard-config-protection-constants.mts';
import { expandArchiveAsUnzip, foldCase, real, sedApplied, sourcesOf } from './guard-config-protection-helpers.mts';
import { guardConfigProtectionState } from './guard-config-protection-state.mts';
import type { Hit, Payload, Prelude, Scan, ScanTarget, State } from './guard-config-protection-types.mts';
import { copyLanded, extractLanded, findOverGuards, guardOffFs, judgeLanded, landedAt, pluginCliOff, removedCore, robocopyMirror } from './guard-config-protection-landed.mts';
import { AUTO_RUN_KEY, PRESENCE_KEY, allowAskLine, carriedState, fsPath, guardOffFile, isDirAt, judgeSwitch, merged, NOTHING_OFF, readOr, resolveIn, settingsAt, shownAs, stateOf, switchedOff, twinAt, under, wholeState } from './guard-config-protection-switches.mts';

const ENTRY_FILE = fileURLToPath(new URL('./guard-config-protection.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const require = createRequire(import.meta.url);

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running - envOf falls back to the bare ALFRED_CODE_ read (pre-2.0.0 behaviour) the same
// way.
guardConfigProtectionState.envOf = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
// The stand-downs are read (the prelude's gate contract, which tests/hook-prelude-setup.test.mts holds every hook to) and none is
// applied: the guard switch-off half (SYS-01, below) holds under every one of them. R86: a repo never set up gets no
// block row from that half.
let unsetRepo = false;
if (IS_MAIN) {
  try {
    const prelude = (require('./hook-prelude.mts') as unknown as Prelude);
    guardConfigProtectionState.envOf = prelude.envOf;
    prelude.standDown('guard-config-protection');
    unsetRepo = prelude.neverSetUp();
  } catch { /* an install without the prelude runs the hook unchanged */ }
}

// Git Bash / MSYS spell a Windows path in POSIX mount form; translate before any resolution.
// The translation is shell-writes.mts's one home (2.1.5 M8); without the module a path is taken as written.
guardConfigProtectionState.nativePath = (p) => String(p);
try { ({ nativePath: guardConfigProtectionState.nativePath } = require(path.join(import.meta.dirname, 'shell-writes.mts')) as typeof import('./shell-writes.mts')); } catch { /* an install without it */ }

try { guardConfigProtectionState.payload = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { process.exit(0); }
if (!guardConfigProtectionState.payload || typeof guardConfigProtectionState.payload !== 'object') process.exit(0);
// GATE 6 (hook-prelude.mts): a Cursor payload runs only the protective guards - read for the contract; SYS-01 holds under it.
try { (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).cursorStandDown(guardConfigProtectionState.payload, ENTRY_FILE); } catch { /* no prelude: run */ }

    // --- block telemetry (shared by every guard hook; keep the copies identical) ------------
    // A block costs a whole turn - the stderr goes back to the model and the work is re-done - so a
    // FALSE positive is 10-100x the cost of the gate itself, and until this existed the block rate was
    // the one number the stack could not measure (measured 2026-09-04: the hooks emit ~22-25ms and
    // nothing else). One JSONL row per block, written where the tool-usage instrument writes, so
    // scripts/analyze-usage.js can tally both from the same docs root. Best-effort in every direction:
    // telemetry never changes the verdict and never throws.
    (() => {
        let last = '';
        const w = process.stderr.write.bind(process.stderr) as unknown as (chunk: unknown, ...rest: unknown[]) => boolean;
        process.stderr.write = ((chunk: unknown, ...rest: unknown[]) => { last = String(chunk); return w(chunk, ...rest); }) as unknown as typeof process.stderr.write;
        const exit: typeof process.exit = process.exit.bind(process);
        process.exit = ((code?: number | string | null) =>
        {
            if ((code === 2 || global.BLOCK_VERDICT) && !unsetRepo)
            {
                try
                {
                    const root = process.env.CLAUDE_PROJECT_DIR || guardConfigProtectionState.payload.cwd || process.cwd();
                    // resolve, NOT join: an ABSOLUTE ALFRED_CODE_DOCS_PATH makes path.join('/a/b','/x/y')
        // '/a/b/x/y', so every ledger row landed in a doubled path that nothing reads (measured
        // across all ten guards). resolve honours an absolute value and still joins a relative one.
        const dir = (() => { try { return (require('./layout.mts') as typeof import('./layout.mts')).statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
                    fs.mkdirSync(dir, { recursive: true });
                    fs.appendFileSync(path.join(dir, `${String(guardConfigProtectionState.payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
                        ts: new Date().toISOString(),
                        hook: path.basename(ENTRY_FILE),
                        event: guardConfigProtectionState.payload.hook_event_name || guardConfigProtectionState.payload.tool_name || '',
                        tool: guardConfigProtectionState.payload.tool_name || '',
                        // WHO was blocked and on which call: a seat's block is its own row (audit 2026-10-10 C07, 5e550039 - seat
                        // blocks read as the main session's), and the call id joins the row to the transcript without a clock.
                        agent: guardConfigProtectionState.payload.agent_id || null,
                        tool_use_id: guardConfigProtectionState.payload.tool_use_id || null,
                        reason: ((global.BLOCK_VERDICT ? global.BLOCK_VERDICT.reason : last).split('\n')[0] as string).slice(0, 200),
          // A hook may name the BRANCH that fired and what matched, when it has more than one
          // (`global.BLOCK_DETAIL`, dropped by JSON.stringify when nothing set it). A block whose
          // cause cannot be reconstructed cannot be tuned - this is the field that reconstructs it.
          detail: global.BLOCK_DETAIL || undefined,
          // The decision, the class and the run of the block (verdictFields), so a count of prompts per run reads the ledger; {} where no verdict was set.
          ...(() => { try { return (require('./hook-prelude.mts') as unknown as Prelude).verdictFields(); } catch { return {}; } })(),
                    }) + '\n');
                }
                catch { /* telemetry is never allowed to break the gate */ }
            }
            exit(code);
        }) as typeof process.exit;
    })();

// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2.
function blockCall(input: Payload, cls: string, text: string, route?: unknown) {
  let code = 2;
  try { const p = (require('./hook-prelude.mts') as unknown as Prelude); code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-config-protection', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}

// The root stays the project dir, else the session folder: a sub-folder or a dotfiles home must not move it to a repository the folder is not the project of. The folder the
// cross-project guard roots on (layout.sessionRoot) is watched as well, in settingsAt, so the two guards never name different files for the allow list.
guardConfigProtectionState.ROOT = process.env.CLAUDE_PROJECT_DIR || guardConfigProtectionState.payload.cwd || process.cwd();
guardConfigProtectionState.CWD = guardConfigProtectionState.payload.cwd || guardConfigProtectionState.ROOT;

guardConfigProtectionState.HOME_DIR = (() => { try { return (require('os') as typeof import('os')).homedir() || ''; } catch { return process.env.HOME || ''; } })();
guardConfigProtectionState.watched = null;
guardConfigProtectionState.HOOKS_DIR = path.join(guardConfigProtectionState.ROOT, CLAUDE_DIR, 'hooks');
guardConfigProtectionState.coreKeptNote = null;
// The command and its scan, read once for both checks; null when there is no shell reader or nothing to read.
let scanned: { command: string, scan: Scan } | null | undefined;
function shellScan(): { command: string, scan: Scan } | null {
  if (scanned !== undefined) return scanned;
  let command = String((guardConfigProtectionState.payload.tool_input || {}).command || '');
  if (/^PowerShell$/i.test(String(guardConfigProtectionState.payload.tool_name || ''))) command = command.replace(/\\/g, '/');
  try { scanned = shell && command.trim() ? { command, scan: shell.scanShell(command, { cwd: guardConfigProtectionState.CWD, landing: true }) } : null; } catch { scanned = null; }
  return scanned;
}
const cdNorm = (w: string): string => guardConfigProtectionState.nativePath(reader().unquote(w)); // one function: the anchor cache is keyed by it
// The folder the shell stands in where target t stands, `cwd` moved by every cd before it; null when a cd the shell computes hides it.
function anchorOf(scan: Scan, t: ScanTarget, cwd: string): string | null {
  const anchor = reader().anchorAt(scan.cds, t.index, cwd, cdNorm);
  return anchor === null ? null : path.resolve(anchor || cwd);
}
// A word as the shell expands it where target t stands, not yet joined to a folder; null when the shell computes it.
function spelledAt(scan: Scan, t: ScanTarget, word: string | undefined): string | null {
  const raw = scan.expandVars(String(word || ''), t.index);
  if (!raw || reader().isVar(raw) || /[$`]/.test(raw)) return null;
  return guardConfigProtectionState.nativePath(raw.replace(/^~(?=[\\/])/, guardConfigProtectionState.HOME_DIR || '~'));
}
// A spelled word on the folder it is read from; null when it is relative and that folder is unknown.
const joinedTo = (folder: string | null, spelled: string | null): string | null =>
  spelled === null || (folder === null && !path.isAbsolute(spelled)) ? null : path.resolve(folder || guardConfigProtectionState.CWD, spelled);
// A word as the shell resolves it where target t stands; null when the shell computes it.
function wordAt(scan: Scan, t: ScanTarget, word: string | undefined): string | null {
  return joinedTo(anchorOf(scan, t, guardConfigProtectionState.CWD), spelledAt(scan, t, word));
}
// THE INDEX ROUTES (whole-branch review I1). A list that git tracks is closed, and one it does not track opens folders, so a git call that changes only the index flips
// the verdict with no write the scan above sees: `git mv <src> <variables.json>` lays the source down at the file (judged as the `mv` it is), and `git rm --cached
// <variables.json>` leaves a list the file holds untracked, and so do `restore --staged`, `reset` and `update-index --force-remove` / `--remove` naming it (a bare `reset`
// names no path: the ceiling). The paths are the call's own words, resolved as the shell would (`-C` folders first, each on the one before it; a glob in the last
// name expanded), in the command and in the scripts it hands a shell (`bash -c`, `carriedScripts`); a word the shell computes is the same ceiling the copy routes keep.
// Pathspec magic (`:/`, `:(top)`), a glob in a folder name and an abbreviated long flag (`--cach`) are not read: no shared reader holds them.
// A list git does not track has no index entry to lose, so the verbs that only change the index ask where the trust verdict is not 'untracked'. No verdict (the module missing or throwing) is 'unknown', which asks.
function listTrust(file: string): string {
  try { return (require('./variables-trust.mts') as typeof import('./variables-trust.mts')).variablesTrust(file, { root: guardConfigProtectionState.ROOT }); }
  catch { return 'unknown'; }
}
// The 'untracked' verdict is read BEFORE the command runs, so it exempts an index verb only where no git call of the whole command, its scripts included, can lay
// other content at the list (`git checkout <ref> -- <list> && git rm --cached <list>`). A closed set: any other subcommand, an alias, a call or a script the reader
// cannot read drops the exemption.
function laysNothing(call: import('./shell-writes.mts').GitCall): boolean {
  if (call.opaque || !call.sub) return false;
  if (LAYS_NOTHING.has(call.sub)) return true;
  const cut = call.argv.indexOf('--');
  const flags = (cut < 0 ? call.argv : call.argv.slice(0, cut)).filter((a) => a.startsWith('-'));
  // a long flag git reads as one of `names`, an abbreviation of it included
  const spells = (flag: string, names: string[]): boolean => { const given = flag.split('=')[0] as string; return given.length > 2 && given.startsWith('--') && names.some((name) => name.startsWith(given)); };
  if (call.sub === 'restore') return flags.some((a) => a === '--staged' || /^-[A-Za-z]*S/.test(a)) && !flags.some((a) => spells(a, ['--worktree', '--source']) || /^-[^-]*[Ws]/.test(a));
  if (call.sub === 'reset') return !flags.some((a) => spells(a, ['--hard', '--merge', '--keep']));
  return call.sub === 'update-index' && flags.length > 0 && flags.every((a) => a === '--force-remove' || a === '--remove');
}
function onlyLaysNothing(command: string, cwd: string, depth = 0): boolean {
  if (!reader().gitCalls(command).every(laysNothing)) return false;
  const scripts = reader().carriedScripts(command, { cwd });
  if (scripts.unread?.length || (scripts.length && depth >= SCRIPT_DEPTH)) return false;
  return scripts.every((script) => onlyLaysNothing(script.text, script.cwd || cwd, depth + 1));
}
// A pathspec with magic or a glob, paths on stdin and `read-tree` reach the mode file in words this hook does not resolve. Where git tracks it, git says
// whether the words name it, and what cannot be asked counts as named.
function unnamedModeHit(sub: string, flags: string[], words: string[], folder: string): Hit | null {
  const whole = sub === 'read-tree' || flags.some((a) => a === '--stdin' || a.startsWith('--pathspec-from-file'));
  if (!whole && !words.some((w) => /^:|[*?[]/.test(w))) return null;
  const file = settingsAt(path.join(guardConfigProtectionState.ROOT, CLAUDE_DIR, WATCHED_NAMES.local));
  if (!file || listTrust(file.abs) === 'untracked') return null;
  if (!whole) {
    try {
      const named = execFileSync('git', ['-c', 'core.fsmonitor=false', 'ls-files', '--full-name', '--', ...words], { cwd: folder, encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
      if (!/(?:^|[\n/])\.claude\/settings\.local\.json(?:\n|$)/.test(named)) return null;
    } catch { /* git cannot say: the words count as naming it */ }
  }
  const held = stateOf(readOr(file.abs));
  const hit = switchedOff(file, NOTHING_OFF, { ...NOTHING_OFF, autoRun: held.autoRun, presence: held.presence });
  return hit && { ...hit, untracks: true };
}
// `exempt` answers for the top command, and the scripts it carries are judged with that one answer.
function gitIndexHit(scan: Scan, command: string, cwd: string = guardConfigProtectionState.CWD, depth = 0, exempt: () => boolean = () => onlyLaysNothing(command, cwd)): Hit | null {
  for (const call of reader().gitCalls(command)) {
    const sub = String(call.sub || '');
    const cut = call.argv.indexOf('--');
    const flags = cut < 0 ? call.argv : call.argv.slice(0, cut);
    const words = [...flags.filter((a) => !a.startsWith('-')), ...(cut < 0 ? [] : call.argv.slice(cut + 1))];
    // the verbs that take a path out of the index and leave the file: `rm --cached`, `restore --staged` (a short cluster may hold the S), `reset` with paths, `update-index`'s removals
    const leavesFile = (sub === 'rm' && flags.includes('--cached')) || (sub === 'restore' && flags.some((a) => a === '--staged' || /^-[A-Za-z]*S[A-Za-z]*$/.test(a))) || sub === 'reset'
      || (sub === 'update-index' && flags.some((a) => a === '--force-remove' || a === '--remove')) || sub === 'read-tree';
    if (call.opaque || (sub !== 'mv' && !leavesFile)) continue;
    let dry = false; // the last of `-n` / `--dry-run` and `--no-dry-run` wins
    for (const flag of flags) { if (flag === '--no-dry-run') dry = false; else if (flag === '--dry-run' || /^-[A-Za-z]*n[A-Za-z]*$/.test(flag)) dry = true; }
    if ((sub === 'mv' || sub === 'rm') && dry) continue;
    const at = { index: call.at } as ScanTarget;
    let folder = anchorOf(scan, at, cwd);
    for (const d of call.dirs) { const spelled = spelledAt(scan, at, String(d)); if (spelled !== null) folder = joinedTo(folder, spelled); }
    const resolveWord = (word: string | undefined): string | null => joinedTo(folder, spelledAt(scan, at, word));
    if (sub === 'mv') {
      for (const l of copyLanded('mv', reader().copyPlan('mv', call.argv), resolveWord)) { const hit = judgeLanded(l, { how: 'a git mv' }); if (hit) return hit; }
      continue;
    }
    const unnamed = unnamedModeHit(sub, flags, words, folder || cwd);
    if (unnamed) return unnamed;
    for (const word of words) {
      for (const abs of sourcesOf(word, resolveWord) || []) {
        for (const l of landedAt(abs, abs)) {
          const file = settingsAt(l.at);
          const held = file ? stateOf(readOr(file.abs)) : NOTHING_OFF;
          // the mode file's auto-run words count only while git does not track it, so untracking it lays them down
          const laid = file?.kind === 'variables' ? held : file && path.basename(file.abs) === 'settings.local.json' ? { ...NOTHING_OFF, autoRun: held.autoRun, presence: held.presence } : null;
          const hit = file && laid ? switchedOff(file, NOTHING_OFF, laid) : null;
          if (hit && (!exempt() || listTrust((file as { abs: string }).abs) !== 'untracked')) return { ...hit, untracks: true };
        }
      }
    }
  }
  if (depth >= SCRIPT_DEPTH) return null;
  for (const script of reader().carriedScripts(command, { cwd })) {
    const from = script.cwd || cwd;
    const hit = gitIndexHit(reader().scanShell(script.text, { cwd: from, landing: true }), script.text, from, depth + 1, exempt);
    if (hit) return hit;
  }
  return null;
}
function guardOffShell(): Hit | null {
  const read = shellScan();
  if (!read) return null;
  const { command, scan } = read;
  const viaIndex = gitIndexHit(scan, command); // a throw is judgeSwitch's: it asks where the call names the list
  if (viaIndex) return viaIndex;
  let carriedTexts: string[] = [];
  try { carriedTexts = reader().carriedScripts(command, { cwd: guardConfigProtectionState.CWD }).map((sc) => sc.text); } catch { carriedTexts = []; }
  const cliOff = pluginCliOff([command, ...carriedTexts]);
  if (cliOff) return cliOff;
  const mirrored = robocopyMirror(command, guardConfigProtectionState.CWD) || findOverGuards(command, guardConfigProtectionState.CWD);
  if (mirrored) return mirrored;
  const norm = (t: string) => guardConfigProtectionState.nativePath(reader().unquote(t));
  let carried: State | null = null;
  const carriedNow = () => (carried || (carried = carriedState(command, scan)));
  // Every path an EARLIER step of this command fills (a redirect, a tee, a copy's destination, a mkdir - never a removal,
  // a move's own source or the call being judged): a source it names is judged on what the command carries.
  let written: Array<{ at: string, index: number, argv: string[] | undefined }> | null = null;
  const writtenBefore = (step: ScanTarget) => (abs: string) => {
    if (!written) {
      written = [];
      for (const t of scan.targets) {
        if (t.verb === 'rm' || /^a move OUT/.test(String(t.what || ''))) continue;
        const raw = scan.expandVars(String(t.raw || ''), t.index);
        if (!raw || reader().isVar(raw)) continue;
        const anchor = reader().anchorAt(scan.cds, t.index, guardConfigProtectionState.CWD, norm);
        const spelled = guardConfigProtectionState.nativePath(raw.replace(/^~(?=[\\/])/, guardConfigProtectionState.HOME_DIR || '~'));
        if (anchor === null && !path.isAbsolute(spelled)) continue;
        written.push({ at: foldCase(real(path.resolve(anchor || guardConfigProtectionState.CWD, spelled))), index: t.index, argv: t.argv });
      }
    }
    const a = foldCase(real(abs));
    return written.some((w) => w.index < step.index && (!step.argv || w.argv !== step.argv) && (w.at === a || under(w.at, a) !== null || under(a, w.at) !== null)) ? carriedNow() : null;
  };
  // one shape makes the mode file's new text from its old one alone: a `jq` or `sed` filter with no option that reads only it, then a move back onto it
  const made = /^\s*(?:jq|sed) (?:'([^'$]*)'|[\w.|]+) (\S*settings\.local\.json) > (\S+)(?: &&|;) (?:mv|cp) \3 \2\s*$/.exec(command);
  const ownInput = !!made && !/ALFRED|AUTO_|\binputs?\b|(?<![.\w])env\b/.test(made[1] || '');
  // The download program of the command each plain redirect stands on, read once for all of them.
  let downloads: Map<number, string | undefined> | null = null;
  const downloadAt = (at: number): string | undefined => {
    if (!downloads) {
      downloads = new Map();
      for (const cmd of scan.cmds ?? []) {
        const name = cmd.cands.map((cand) => cand.name.toLowerCase()).find((n) => DOWNLOADS.has(n));
        for (const redir of cmd.redirs) if (!redir.op.includes('>>') && !downloads.has(redir.at)) downloads.set(redir.at, name);
      }
    }
    return downloads.get(at);
  };
  const done: Set<unknown> = new Set();
  for (const t of scan.targets) {
    const resolveWord = (word: string | undefined) => wordAt(scan, t, word);
    const verb = String(t.verb || '').toLowerCase();
    if (t.verb === 'rm' || /^a move OUT/.test(String(t.what || ''))) {
      // a removal switches no guard off, but a settings file that enables the core takes its key with it
      const gone = resolveWord(t.raw);
      const hit = gone && removedCore(gone);
      if (hit) return hit;
      continue;
    }
    const ctx = { carried: writtenBefore(t), how: `a ${verb}`, ownInput };
    if (Array.isArray(t.argv) && (COPY_FAMILY.has(verb) || reader().PS_COPY.has(verb) || EXTRACTS.has(verb) || PS_EXPANDS.has(verb))) {
      if (done.has(t.argv)) continue; // one call names several targets: its plan is read once
      done.add(t.argv);
      const dests = scan.targets.filter((x) => x.argv === t.argv).map((x) => x.raw);
      const landed = PS_EXPANDS.has(verb) ? extractLanded('unzip', expandArchiveAsUnzip(t.argv), resolveWord, dests)
        : EXTRACTS.has(verb)
        ? extractLanded(verb, t.argv, resolveWord, dests)
        : copyLanded(verb, reader().PS_COPY.has(verb) ? reader().psCopyPlan(verb, t.argv) : reader().copyPlan(verb, t.argv), resolveWord);
      // rsync takes a long option cut short, and any `--del...` or `--remove-source-files` removes
      // A word the shell builds, or words `xargs` adds, may be such an option or another source: no copy of those is exempt
      const unsure = (verb === 'rsync' && t.argv.some((a) => /^--(?:del|remove-s)/.test(a))) || Boolean(t.xargs) || t.argv.some((a) => /[$`]/.test(a));
      for (const l of landed) { const hit = judgeLanded(l, { ...ctx, unsure }); if (hit) return hit; }
      continue;
    }
    const abs = resolveWord(t.raw);
    if (!abs) continue;
    // `curl URL > f` is the same download as `curl -o f URL`: the program whose own output this redirect takes
    const fetched = verb !== '>' ? [verb].find((name) => DOWNLOADS.has(name))
      : downloadAt(t.index);
    if (fetched) {
      // what a download writes does not exist when the hook fires
      const landed = isDirAt(abs) || /[\\/]$/.test(String(t.raw)) ? landedAt(abs, null, { any: true }) : landedAt(abs, null);
      for (const l of landed) { const hit = judgeLanded(l, { how: `a ${fetched} download` }); if (hit) return hit; }
      continue;
    }
    const twin = twinAt(abs);
    if (twin) return twin;
    const file = settingsAt(abs);
    if (!file) continue;
    const beforeText = readOr(file.abs);
    const before = stateOf(beforeText);
    if (t.what === 'an in-place edit' && beforeText != null) {
      const edited = sedApplied(command, beforeText);
      if (edited && edited.applied) {
        const hit = switchedOff(file, before, wholeState(edited.text));
        if (hit) return hit;
        continue;
      }
    }
    // `dd if=<file> of=<settings>` lays that file down
    const ddIn = verb === 'dd' && Array.isArray(t.argv) ? t.argv.find((a) => a.startsWith('if=')) : null;
    const after = ddIn ? merged([carriedNow(), stateOf(readOr(resolveWord(ddIn.slice(3)) || ''))]) : carriedNow();
    const hit = switchedOff(file, before, after);
    if (hit) return hit;
    // What a script, a pipe or a concatenation leaves is not in the command, so a saved presence word may be turned with no key named.
    // Limit: `dd of=`, `ruby -e File.write` and `ex -sc` name no write target here and pass.
    if (before.presence && after.presence === undefined) return { ...file, added: [], twins: [], all: false, unread: 'a command whose result this hook cannot read' };
  }
  return null;
}
// A write that grows the outside allow list (the key of variables.json, or the settings env variable): a listed folder is read and written with no ask from the next call on.
function allowDenial(off: Hit) {
  global.BLOCK_DETAIL = { branch: 'allow-list', file: off.shown, added: off.allowAdded || [], ...(off.unread ? { unread: true } : {}) };
  blockCall(guardConfigProtectionState.payload, 'critical',
    `Asking: this ${off.untracks ? 'command' : 'write'} ${allowAskLine(off)} - ` +
    `a listed folder outside the workspace is read and written with no ask from the next call on, so listing one is the user's call. Approve only if the user asked for it.\n`);
}
function guardOffDenial(off: Hit) {
  if (off.allowAdded) return allowDenial(off);
  const twins = off.twins || [];
  const what = [...(off.added.length ? [`adds ${off.added.join(', ')} to ${HOOKS_OFF_KEY}`] : []), ...(off.all ? ['sets disableAllHooks: true'] : []),
    ...(off.core && !off.cli ? [`switches the ${CORE_PLUGIN} plugin off in enabledPlugins (false, or no longer true)`] : []),
    ...(twins.length ? [`wires a copied twin of ${twins.map((n) => `.claude/hooks/${n}.js`).join(', ')}, which the plugin's own stands down for`] : []),
    ...(off.twinFile ? [`puts a copy of ${off.twinFile}.js where the plugin's own stands down for it once a project settings entry names it`] : [])].join(' and ');
  const guarded = [...off.added, ...twins, ...(off.twinFile ? [off.twinFile] : [])];
  global.BLOCK_DETAIL = { branch: 'guard-off', file: off.shown, guards: guarded, all: off.all, ...(off.core ? { core: true } : {}), ...(off.unread ? { unread: true } : {}) };
  blockCall(guardConfigProtectionState.payload, 'critical',
    (off.unread
      ? `Blocked: this write lands ${off.shown} by ${off.unread} - what it switches off is unknown, and a settings file can stand a protective guard down from the next call on.\n`
      : off.cli
        ? `Blocked: \`${off.shown}\` switches the ${CORE_PLUGIN} plugin off, which stands every Alfred Code guard down from the next session on.\n`
        : off.removed
          ? `Blocked: removing ${off.shown} takes its enabledPlugins entry for the ${CORE_PLUGIN} plugin with it, which stands every Alfred Code guard down from the next session on.\n`
        : `Blocked: this write to ${off.shown} ${what}, which stands ${off.all ? 'every hook' : off.core ? 'every Alfred Code guard' : guarded.length > 1 ? 'those guards' : 'that guard'} down from the next ${off.core && !off.all ? 'session' : 'call'} on.\n`) +
    `The protective guards stop what cannot be undone (a recursive rm or a discard, a credential read, a force push),\n` +
    `so switching one off is the user's call, never the model's.\n` +
    `Removing a guard from the list, or any other key, passes.\n`,
  );
}
{
  // A judge that throws asks when the call names a switch-off, and passes one that names none (judgeSwitch, -switches.mts).
  const switched = judgeSwitch(guardConfigProtectionState.payload, () => (FS_WRITE_TOOL.test(String(guardConfigProtectionState.payload.tool_name || '')) ? guardOffFs()
    : shell && shell.isShellTool(guardConfigProtectionState.payload.tool_name) ? guardOffShell() : guardOffFile()));
  if (switched && (switched.autoRun || switched.presence)) { global.BLOCK_DETAIL = { branch: switched.autoRun ? 'auto-run-write' : 'presence-write', file: switched.shown };   // no ask, no receipt
    blockCall(guardConfigProtectionState.payload, 'critical', switched.autoRun ? `Blocked: this write leaves ${AUTO_RUN_KEY} at 1 in ${switched.shown} - ${AUTO_RUN_DENY}.\n`
      : `Blocked: this write changes ${PRESENCE_KEY} in ${switched.shown} - ${PRESENCE_DENY}.\n`); }
  if (switched) guardOffDenial(switched);
}

// ---- THE RULE STORE (workspace stage 4c) -------------------------------------------------------------------------------
// The rule loader sends what <project>/.alfred/stack/rules holds, and .alfred/workspace.json decides what a child inherits,
// so a write to a rule file, the rules or stack folder itself (an rm -r or a mv of either takes every rule out) or a workspace
// file, or the data-class guard's list (.alfred/.sensitive-paths, its own reason), asks the user - the path's shape decides, as spelled and as resolved, and a removal of .alfred whole is not this
// check's (it is the data root). A read writes nothing and passes. Cursor's preToolUse does not enforce an ask: exit 2 there.
function storeWrite() {
  const ti = guardConfigProtectionState.payload.tool_input || {};
  const name = String(guardConfigProtectionState.payload.tool_name || '');
  const read = !FS_WRITE_TOOL.test(name) && shell && shell.isShellTool(name) ? shellScan() : null;
  // a copy reads its source and removes nothing, so only its destination is a write into the store
  const targets = FS_WRITE_TOOL.test(name) ? (/__copy_file$/.test(name) ? [ti.destination] : [ti.path, ti.source, ti.destination]).map(fsPath)
    : read ? read.scan.targets.map((t) => wordAt(read.scan, t, t.raw))
      : [ti.file_path, ti.notebook_path].map((t) => (typeof t === 'string' && t ? resolveIn(t) : null));
  const hit = targets.find((t) => t && (STORE_RE.test(t) || STORE_RE.test(real(t))));
  return hit ? shownAs(hit) : null;
}
{
  let file = null;
  try { file = storeWrite(); } catch { file = null; /* fails open */ }
  if (file) {
    const clearList = /[\\/]\.sensitive-paths$/i.test(file);
    let cursor = false;
    try { cursor = (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).cursorHost(guardConfigProtectionState.payload); } catch { cursor = typeof guardConfigProtectionState.payload.cursor_version === 'string'; }
    if (cursor) blockCall(guardConfigProtectionState.payload, 'critical', `hand this edit to the user: ${file} is ${clearList ? 'the data-class guard\'s list of cleared paths' : 'a project rule source'}`);
    const reason = clearList
      ? `${file} is your list of sensitive and cleared paths for the data-class guard - a '!' line lets a dump or document be read without asking. Confirm this write only if you made this change.`
      : `${file} is a project rule source (or the workspace file): confirm this write, or make the change with /alfred-code:configure`;
    // The list of cleared paths switches a protective guard off for a path (critical); a rule source or the workspace file can be restored (routine).
    if (clearList) blockCall(guardConfigProtectionState.payload, 'critical', reason);
    blockCall(guardConfigProtectionState.payload, 'routine', reason);
  }
}
if (guardConfigProtectionState.coreKeptNote) process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: guardConfigProtectionState.coreKeptNote } }));
