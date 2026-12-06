#!/usr/bin/env node
// @ts-check
// installer-managed - update overwrites local edits; put project policy in a separate hook file.
// PreToolUse gate: block a recursive `rm` of a catastrophic, unrecoverable target.
// The filesystem has no reflog, so this is the rm analog of the protected-branch
// force-push guard (guard-protected-force-push.js) - a deterministic, catastrophic,
// irreversible event enforced by a hook, not left to prose. Reads the tool-call
// JSON on stdin; exit 2 blocks (stderr fed back to the model), exit 0 allows.
//
// Scope is deliberately narrow - it fires ~never in normal work. A recursive rm
// (-r / -R / --recursive, with or without -f) is blocked when a target is:
//   - the filesystem root:   /   /.   or   /*
//   - the home directory:    ~   ~/   ~/*   $HOME   ${HOME}   $HOME/*   (quoted too,
//     including a quoted prefix with the glob outside: "$HOME"/* )
//   - the current dir itself:  *   ./*   .   ./   $PWD   ${PWD}   $PWD/*   (`rm -rf .`
//     / `rm -rf $PWD` wipes the cwd's contents)
//   - the parent dir:  ..   ../   ../*   (wipes the cwd and every sibling beside it - the same
//     unrecoverable class as '.', and `./..` was already caught while a bare `..` walked past)
// '..' and '.' segments are collapsed first, so a path that resolves to root (`/home/../`)
// or to the cwd (`./.`, `././`) is caught despite the literal text never being `/` or `.`. A recursive rm is
// also blocked when it names MULTIPLE single-segment absolute paths (`/usr /lib /etc
// /var`) - the multi-arg system wipe each dir dodges individually.
// An ordinary `rm -rf bin obj node_modules .playwright` is left alone - blocking it
// would be a false positive. Non-recursive rm, and rm of any single specific path, pass.
// The PowerShell spellings count the same (Remove-Item / ri / del / erase / rd / rmdir with -Recurse),
// and so do the Windows roots: a drive (C:\, C:/), its Git Bash / Cygwin / WSL mounts (/c, /cygdrive/c,
// /mnt/c) and $env:USERPROFILE / $env:HOME.
// A LITERAL `find <start> ... -delete` (or `-exec` / `-execdir` / `-ok` running rm) deletes what it walks,
// so its start points are judged by the same target set (2.1.5 M1: `find ~ -delete` passed while `rm -rf ~`
// was blocked). Only the `-o` / `,` alternative that holds the action is judged, and a filter test (`-name`, `-path`,
// `-mtime`, ...) narrows it only when it comes BEFORE the action in that alternative - find evaluates left to right,
// so `find ~ -delete -name x` deletes everything - with `-a` binding tighter than `-o` and a `\( ... \)` group
// judged the same way inside (it narrows when every one of its alternatives does). An unbalanced group, which
// find refuses to run, keeps the whole-expression rule. `-type`, the depth options, `-xdev` and `-prune` do not
// narrow. Ceiling: a filter under `!` (`! -name x`) is still read as narrowing, though it deletes all but x.
// A PowerShell `Get-ChildItem <target> | Remove-Item` with `-Recurse` on either side is judged by the same target
// set (the lister's path is the target, a `-Filter` / `-Include` / `-Exclude` narrows it).
// The command is read by shell-writes.mts's `gitText`, the one reader every git guard shares (2.1.6 seam review M3): a
// verb counts only as a COMMAND WORD, past a wrapper (`timeout 5`, `sudo`, `nohup`, `env A=1`), inside `if` / `for` bodies,
// `bash -c '...'`, a heredoc or here-string into a shell, `eval`, a script FILE a shell runs and a git alias, each from the
// directory a leading `cd` moved it to. Out of model (an honest mistake never writes these): a target a substitution
// computes (`bash -c "$(echo ...)"`, `source <(...)`), a delete over ssh or inside `docker exec`, `xargs rm` fed a listing,
// `find -exec sh -c ...` and text past the scan budget.
// The git half (main() below) reads EVERY git call in the command from its argv - flags anywhere, a
// tree-ish before the paths - and judges each by what it would destroy: the dirty paths a discard
// names, what `clean -n` of the same flags lists (ignored files included) and a stash entry. One block names
// every loss. Ceilings: a git probe past its 5s timeout fails open like every hook here, and a command with more
// destructive git calls than the scan budget's `gitJudged` reads the rest as one whole-tree discard. A reflog
// expire, a prune and a gc are not read (complexity stage 1 B6: 0 fires in 442 sessions).
'use strict';
{
    const found = /^(\d+)\.(\d+)\.(\d+)/.exec(process.versions.node);
    if (found && !(Number(found[1]) > 26 || (found[1] === '26' && (Number(found[2]) > 13 || (found[2] === '13' && Number(found[3]) >= 1)))))
    {
        try { require('fs').writeSync(2, '!! alfred-code needs Node 26.13.1 or newer to load its TypeScript; this is Node ' + found[1] + '.' + found[2] + '.' + found[3] + '. Update Node, then start Claude Code or run the command again.\n'); } catch { /* no stderr to write to */ }
        process.exit(1);
    }
}
const fs = require('fs');
const path = require('path');

/** @typedef {NodeJS.ProcessEnv} Env */
/** @typedef {{ why: string, advice: string }} Harm */
/** @typedef {{ tool_name?: string | undefined, tool_input?: { command?: unknown } | null | undefined, cwd?: string | undefined, hook_event_name?: string | undefined, agent_id?: string | undefined, tool_use_id?: string | undefined, session_id?: string | undefined, transcript_path?: string | undefined }} Payload */
/**
 * @typedef {object} Prelude
 * @property {(input: Payload, reason: string, options: { guard: string, cls: string, route?: string | undefined }) => unknown} askOrBlock
 * @property {(input: Payload, decision: unknown) => number} blockExitCode
 * @property {() => object} verdictFields
 */
/** @typedef {{ kind: 'tree', paths: string[], target: string | undefined }} TreePlan */
/** @typedef {{ kind: 'clean', dry: string[], paths: string[] }} CleanPlan */
/** @typedef {{ kind: 'stash', all?: boolean, ref?: string }} StashPlan */
/** @typedef {TreePlan | CleanPlan | StashPlan} Plan */
/** @typedef {{ kind: string, rows: string[], named?: boolean | undefined, cwd?: string | undefined }} Loss */
/** @typedef {{ kind: string, rows: string[], named: boolean }} Group */
/** @typedef {{ name: string, value?: string | undefined }} GitEntry */
/** @typedef {{ short: string, value: string[], flags: string[] }} GitSpec */
/** @typedef {(argv: string[]) => string} GitRun */
/** @typedef {(argv: string[], opts?: import('child_process').ExecFileSyncOptions) => [string, string[], import('child_process').ExecFileSyncOptions]} GitSafe */
/** @typedef {{ STASH_ROW_RE: RegExp, TREE_ROW_RE: RegExp, discardCleared: (request: object) => unknown }} Consent */
/** @typedef {import('./shell-writes.mts').GitCall} GitCall */
/** @typedef {Omit<import('./shell-writes.mts').GitText, 'callDir'> & { callDir: (call: GitCall) => string }} GitRead */

// STACK HOOK GATES - they live in hook-prelude.mts, whose header lists them, never inlined in every
// hook. Fail-open on purpose - no prelude, no project dir or a malformed settings file all leave
// this hook running.
/** @type {(env: Env, suffix: string) => string | undefined} */
let envOf = (env, suffix) => env[`ALFRED_CODE_${suffix}`];
// R86: a repo never set up keeps this guard live but gets no block row (R54) - false fails open to logging.
let unsetRepo = false;
if (require.main === module) {
  let off = false;
  try {
    const prelude = require('./hook-prelude.mts');
    envOf = prelude.envOf;
    off = prelude.standDown('guard-catastrophic-rm');
    unsetRepo = prelude.neverSetUp();
  } catch { /* an install without the prelude runs the hook unchanged */ }
  // Outside the try: the shell-guard dispatcher runs this file in-process, where that catch would swallow the exit.
  if (off) process.exit(0);
}
// The docs root: <data root>/docs - a leftover ALFRED_CODE_DOCS_PATH (retired in 2.8.0) read first (hook-prelude.mts envOf).
// data-root-reader (meta/shared-rules.json): the data root is always .alfred. An absolute ALFRED_CODE_DATA_PATH is a
// harness's scratch and is kept; anything else is .alfred.
/** @param {Env} [env] @returns {string} */
const dataRoot = (env = process.env) => { const raw = String(envOf(env, 'DATA_PATH') || '').trim().replace(/\\/g, '/'); return /^(?:\/|[A-Za-z]:\/)/.test(raw) ? raw.replace(/\/+$/, '') || '.alfred' : '.alfred'; };
const docsRootEnv = () => envOf(process.env, 'DOCS_PATH') || `${dataRoot()}/docs`;

// The reader every git guard shares (heredoc bodies are data there, carried scripts are shell); never a second, weaker
// reader here - without it the command is asked about below (askUnread).
/** @type {typeof import('./shell-writes.mts')} */
// @ts-expect-error - null until the require below; a missing module reaches no reader, since main() asks (askUnread) before one runs
let shellWrites = null;
try { shellWrites = require('./shell-writes.mts'); } catch { /* askUnread, once the command is read */ }
// A missing shell-writes.mts (only on a broken install): this guard has no reader, so it reads the raw text alone. A
// command that can break something it cannot undo goes to the user's permission prompt with that harm named and an
// honest recommendation; every other command runs as before. Never a block, and never a prompt for a command that is
// safe: the guard is there to help the task along, not to stall it (the user's ruling, 2026-11-19, on the hooks
// audit's Q6 - a block stalled an auto-run and the repair, which runs through the shell).
/** @param {string} command @param {(command: string) => { why: string, advice: string } | null} judge */
function askUnread(command, judge)
{
    const harm = judge(command);
    if (!harm) process.exit(0);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'ask',
        permissionDecisionReason: `${harm.why}. ${harm.advice} (shell-writes.mts is missing beside ${require('path').basename(__filename)}, so this guard read the text only; /alfred-code:update repairs the install.)` } }));
    process.exit(0);
}
// One command's words per segment, read off the raw text: a split on && || ; & | and newlines, quotes dropped from a
// word. Only the words of one segment are judged together, so `rm -rf dist && cd ..` is no recursive delete of `..`. A
// script typed for another shell (`bash -c '...'`, `eval '...'`) is unwrapped first and judged by its own words.
const CARRIER = /(?:^|[\s;&|(])(?:sudo\s+)?(?:(?:ba|z|da|k)?sh|pwsh|powershell)(?:\.exe)?(?:\s+-[a-zA-Z]+)*?\s+-(?:[a-zA-Z]*c|command)\s+|(?:^|[\s;&|(])eval\s+/g;
/** @param {unknown} c @returns {string[][]} */
const segmentsOf = (c) => String(c).replace(CARRIER, ';').split(/&&|\|\||[;&|\n]/).map((s) => s.trim().split(/\s+/).filter(Boolean)
    .map((w) => w.replace(/^['"]+|['"]+$/g, ''))).filter((w) => w.length);
// The verb after `git` (or `sudo git`), past git's own options; -C and -c take a value.
/** @param {string[]} w @returns {{ verb: string | undefined, rest: string[] } | null} */
const gitVerb = (w) =>
{
    let i = w[0] === 'sudo' ? 1 : 0;
    if (!/^git(?:\.exe)?$/.test(w[i] || '')) return null;
    for (i++; i < w.length && /** @type {string} */ (w[i]).startsWith('-'); i += /^-[Cc]$/.test(/** @type {string} */ (w[i])) ? 2 : 1);
    return i < w.length ? { verb: w[i], rest: w.slice(i + 1) } : null;
};
const RM_TARGETS = new Set(['/', '/*', '~', '~/', '~/*', '$HOME', '${HOME}', '$HOME/', '${HOME}/', '$HOME/*', '${HOME}/*',
    '.', './', './*', '..', '../', '../*', '*', '$PWD', '${PWD}', '$PWD/', '$PWD/*', '${PWD}/*']);
const PIPED_SCRIPT = /\|\s*(?:sudo\s+)?(?:(?:ba|z|da|k)?sh|pwsh|powershell)(?:\.exe)?(?=\s*(?:$|[;&|)]|-[a-zA-Z]*s\b))/;
/** @param {unknown} c @returns {Harm | null} */
const RM_HARM = (c) =>
{
    if (PIPED_SCRIPT.test(String(c)))
        return { why: 'This pipes a script into a shell, and what it runs cannot be seen here', advice: 'Recommended: approve only if you trust where the script comes from.' };
    for (const w of segmentsOf(c))
    {
        const at = w[0] === 'sudo' ? 1 : 0;
        const args = w.slice(at + 1);
        if (/^(?:rm|rmdir|del|rd|erase|remove-item|ri)$/i.test(w[at] || '')
            && args.some((a) => /^-[a-zA-Z]*[rR][a-zA-Z]*$/.test(a) || /^(?:--recursive|-recurse|\/s)$/i.test(a))
            && args.some((a) => RM_TARGETS.has(a) || /^[A-Za-z]:\\?$/.test(a)))
            return { why: 'This recursively deletes the root, the home dir, the current or parent dir or everything in it, which cannot be undone', advice: 'Recommended: deny.' };
        const g = gitVerb(w);
        if (g && ((g.verb === 'clean' && g.rest.some((a) => /^-[a-zA-Z]*f/.test(a) || a === '--force'))
            || (g.verb === 'reset' && g.rest.includes('--hard'))
            || (g.verb === 'checkout' && (g.rest.includes('--') || g.rest.includes('.')))
            || (g.verb === 'restore' && !(g.rest.some((a) => a === '--staged' || a === '-S') && !g.rest.some((a) => a === '--worktree' || a === '-W')))
            || (g.verb === 'stash' && ['drop', 'clear'].includes(/** @type {string} */ (g.rest[0])))))
            return { why: 'This drops uncommitted changes or a stash for good', advice: 'Recommended: approve if git status and git stash list show nothing you want to keep, else deny.' };
    }
    return null;
};
// Every git this guard runs: fsmonitor off, no optional locks (hook-prelude.mts gitSafe, audit 2026-10-20 H2) - the same two
// inline when the prelude is absent, since a protective read must not skip git or run a repository's own program.
const gitSafe = (() => { try { return /** @type {GitSafe} */ (require('./hook-prelude.mts').gitSafe); } catch { return /** @type {GitSafe} */ ((argv, opts = {}) => ['git', ['-c', 'core.fsmonitor=false', ...argv], { ...opts, env: { ...(opts.env || process.env), GIT_OPTIONAL_LOCKS: '0' } }]); } })();

// A recursive flag: --recursive, a short cluster of rm's own letters containing r/R (-r, -R, -rf,
// -fr, -Rf, -rfv), or PowerShell's -Recurse and its prefixes. --force alone never recurses - and
// PowerShell's -Force is one word, not a cluster: read as letters it carried an r, so `rm -Force *`
// was judged a recursive wipe.
/** @param {string[]} args @returns {boolean} */
function hasRecursive(args)
{
    return args.some(t => t === '--recursive' || (/^-[fiIrRdv]+$/.test(t) && /[rR]/.test(t))
        || /^-rec(?:u(?:r(?:se?)?)?)?(?::\$true)?$/i.test(t));
}

// The command words that delete: rm, and the PowerShell cmdlet with its aliases.
const REMOVE_VERBS = new Set(['rm', 'remove-item', 'ri', 'del', 'erase', 'rd', 'rmdir']);
// PowerShell parameters whose VALUE is a pattern or a name, never a target: `-Include *` narrows the
// delete to what matches under the path, so the `*` is not the cwd.
const VALUE_PARAMS = /^-(?:filter|include|exclude|credential|stream)$/i;

// Strip one layer of surrounding quotes.
/** @param {string} tok @returns {string} */
function unquote(tok)
{
    const t = tok.trim();
    if (t.length >= 2 && ((t[0] === '"' && t.endsWith('"')) || (t[0] === "'" && t.endsWith("'"))))
    {
        return t.slice(1, -1);
    }

    return t;
}

// Clean a token down to its comparable path: strip ALL quote characters - not just a
// fully-wrapping pair - so a quoted prefix with the glob outside the quotes (`"$HOME"/*`)
// collapses to the same '$HOME/*' as the unquoted form. Then collapse any '..' segments
// (literal-string matching would let '/home/../' and '/usr/../' resolve away to '/' at run
// time yet read as non-catastrophic here) and drop a trailing slash ('~/' -> '~'). $HOME
// stays literal because the string is unexpanded.
/** @param {string} tok @returns {string} */
function cleanTarget(tok)
{
    let t = unquote(tok).replace(/['"]/g, '');
    // A parameter's default or error form is the parameter when it is set (audit 2026-10-20 H6: `rm -rf "${HOME:?}"`
    // passed), and a `$(pwd)` / backtick `pwd` is the working directory, `$PWD`.
    t = t.replace(/\$\{([A-Za-z_]\w*):?[-?=][^}]*\}/g, '${$1}').replace(/\$\(\s*pwd(?:\s+-[LP])?\s*\)|`\s*pwd(?:\s+-[LP])?\s*`/g, '$PWD');
    // A Windows spelling uses backslashes: fold them only where the token is plainly a Windows path
    // (a drive, $env:, or ~\ / $HOME\) - in bash `\*` escapes the glob and names a file called '*'.
    if (/^(?:[A-Za-z]:|\$\{?env:|~\\|\$\{?HOME\}?\\)/i.test(t)) t = t.replace(/\\/g, '/');
    const absolute = t.startsWith('/');
    const trailingGlob = /\/\*$/.test(t);
    // Collapse '..' against earlier segments; '/home/..' -> '', './a/..' -> '.', 'a/../..' -> '..'.
    /** @type {string[]} */
    const out = [];
    for (const seg of t.split('/'))
    {
        if (seg === '..' && out.length && out[out.length - 1] !== '..' && out[out.length - 1] !== '')
        {
            out.pop();
        }
        else
        {
            out.push(seg);
        }
    }
    t = out.join('/');
    // A collapse that emptied an absolute path leaves bare '/' (or '/*' if it ended in a glob).
    if (absolute && (t === '' || t === '/'))
    {
        t = trailingGlob ? '/*' : '/';
    }

    return t.replace(/\/+$/, '') || (absolute ? '/' : t);
}

// The directories a literal path may not name (audit 2026-10-20 H6: the home directory spelled absolute passed): the
// home directory, the project root and the shell's cwd themselves, or any folder holding the home directory or the
// project (a folder holding only the cwd is often a scratch parent). Set by main from the payload; empty in a library
// caller. A path with a variable, a glob or a tilde is the symbolic rules' (below).
/** @type {{ cwd: string, dirs: string[], holds: string[] }} */
const ANCHORS = { cwd: '', dirs: [], holds: [] };
/** @param {string} t @returns {boolean} */
function isAnchorPath(t)
{
    // Only a LEADING tilde expands; one inside a segment is a name (Windows CI's 8.3 temp path `RUNNER~1`).
    if (!ANCHORS.dirs.length || /[$*?[{`]/.test(t) || t.startsWith('~') || !t) return false;
    let abs = path.resolve(ANCHORS.cwd || process.cwd(), t.replace(/\/\*$/, ''));
    try { abs = fs.realpathSync.native(abs); } catch { /* a path that does not exist yet is judged as written */ }
    /** @param {string} p */
    const fold = (p) => (process.platform === 'win32' ? p.toLowerCase() : p);
    const a = fold(abs);
    /** @param {string} outer @param {string} inner */
    const inside = (outer, inner) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
    return ANCHORS.dirs.some((d) => fold(d) === a) || ANCHORS.holds.some((d) => inside(a, fold(d)));
}
/** @param {Payload} payload */
function setAnchors(payload)
{
    /** @param {string} p */
    const real = (p) => { try { return fs.realpathSync.native(p); } catch { return p ? path.resolve(p) : ''; } };
    const cwd = typeof payload.cwd === 'string' && payload.cwd ? real(payload.cwd) : '';
    const home = real(require('os').homedir());
    const project = process.env.CLAUDE_PROJECT_DIR ? real(process.env.CLAUDE_PROJECT_DIR) : '';
    ANCHORS.cwd = cwd;
    ANCHORS.dirs = [home, project, cwd].filter(Boolean);
    ANCHORS.holds = [home, project].filter(Boolean);
}

// Catastrophic, unrecoverable single targets: root, home, or a bare whole-dir glob.
/** @param {string} tok @returns {boolean} */
function isCatastrophic(tok)
{
    // Drop '.' path segments (a no-op in a path) so './.', '././', and './*' read the
    // same as the bare cwd targets, then compare against the unrecoverable literals.
    const cleaned = (cleanTarget(tok) || '/').split('/').filter(s => s !== '.').join('/');
    const t = cleaned === '' ? '.' : cleaned;

    if (/^[A-Za-z]:(?:\/\*)?$/.test(t)) return true;                             // C:\  C:/  C:\*
    if (/^\/(?:cygdrive\/|mnt\/)?[A-Za-z](?:\/\*)?$/.test(t)) return true;            // /c  /cygdrive/c  /mnt/c
    if (/^\$\{?env:(?:userprofile|home|homedrive|systemdrive|systemroot|windir)\}?(?:\/\*)?$/i.test(t)) return true;
    // cmd's spellings of the same (audit 2026-10-30 HK-11: `cmd /c rd /s /q %USERPROFILE%` passed)
    if (/^(?:%homedrive%%homepath%|%(?:userprofile|homepath|systemdrive|systemroot|windir|cd)%)(?:\/\*?)?$/i.test(t)) return true;
    if (isAnchorPath(t)) return true;
    return t === '/' || t === '/*' || t === '/.'
        || t === '~' || t === '~/*'
        || t === '$HOME' || t === '${HOME}' || t === '$HOME/*' || t === '${HOME}/*'
        || t === '$PWD' || t === '${PWD}' || t === '$PWD/*' || t === '${PWD}/*'
        || t === '*' || t === './*' || t === '.' || t === '..' || t === '../*'
        || t === '.git' || (t.endsWith('/.git') && !t.includes('$'));                 // the commits, stashes and reflog; a variable path is not judged
}

// A single-segment absolute path ('/usr', '/etc', '/var') - non-catastrophic alone, but
// a recursive rm naming TWO OR MORE of them is a system wipe each arg dodges individually.
/** @param {string} tok @returns {boolean} */
function isTopLevelDir(tok)
{
    return /^\/[^/]+$/.test(cleanTarget(tok));
}

// The targets a delete names are catastrophic: one unrecoverable target, or several top-level dirs.
/** @param {string[]} paths @returns {boolean} */
const wipes = (paths) => paths.some(isCatastrophic) || paths.filter(isTopLevelDir).length >= 2;

// A segment's command word and its arguments, past leading env-assignments and benign prefixes, so the
// verb must be the segment's COMMAND, not an argument to another program (no false positive on
// `echo rm -rf /` or a commit msg).
/** @param {string} seg @returns {{ cmd: string, args: string[] }} */
function commandOf(seg)
{
    const tokens = seg.trim().split(/\s+/).filter(Boolean);
    // past a body's keyword, a group's opener, assignments and shell-writes.mts's one wrapper list (it tidies `tokens` in place)
    const i = shellWrites.commandIndex(tokens);
    return { cmd: tokens[i] || '', args: tokens.slice(i + 1) };
}

// The path arguments of a delete or a listing: not a flag, not a pattern parameter's value.
/** @param {string[]} args @returns {string[]} */
const pathArgs = (args) => args.filter((a, k) => !a.startsWith('-') && !(k > 0 && VALUE_PARAMS.test(/** @type {string} */ (args[k - 1]))));

// find's own leading options, before the start points (`-D` takes a value).
const FIND_LEAD = /^-(?:H|L|P|O\d*)$/;
// Expression words that do not narrow what find walks - traversal and depth options, the type test (every
// file of a kind is still the tree's content), the print actions and `-prune` / `-quit` (actions, not tests;
// `-delete` turns on `-depth`, under which `-prune` does nothing). `-mindepth 1` keeps the start point itself
// and still empties it.
const FIND_WIDE = new Set(['-mindepth', '-maxdepth', '-depth', '-d', '-xdev', '-mount', '-x', '-type', '-xtype', '-follow',
    '-noleaf', '-ignore_readdir_race', '-noignore_readdir_race', '-daystart', '-warn', '-nowarn', '-print', '-print0',
    '-ls', '-true', '-a', '-and', '!', '\\!', '-not', '-prune', '-quit']);
const FIND_WIDE_VALUE = new Set(['-mindepth', '-maxdepth', '-type', '-xtype']);
// The filter tests that take a value: it is consumed, so `-name "("` names a file and never opens a group.
const FIND_TEST_VALUE = /^-(?:i?name|i?path|i?wholename|i?regex|i?lname|[ac]?newer|newer[aBcmt][aBcmt]|[acm](?:time|min)|size|perm|user|group|uid|gid|links|inum|samefile|used|fstype|context)$/;
const FIND_EXEC = new Set(['-exec', '-execdir', '-ok', '-okdir']);
const FIND_EXEC_END = new Set([';', '\\;', '+', '\\']);

// The expression as find reads it, one item per primary: '(' / ')', 'or' (`-o`, `-or`, `,`), 'delete' (`-delete`,
// an exec of rm), 'filter' (a test that narrows) and 'wide' (everything that does not).
/** @param {string[]} args @param {number} i @returns {string[]} */
function findItems(args, i)
{
    /** @type {string[]} */
    const items = [];
    for (; i < args.length; i++)
    {
        const t = /** @type {string} */ (args[i]);
        const bare = unquote(t);
        if (bare === '(' || bare === '\\(') items.push('(');
        else if (bare === ')' || bare === '\\)') items.push(')');
        else if (t === '-o' || t === '-or' || t === ',') items.push('or');
        else if (t === '-delete') items.push('delete');
        else if (FIND_EXEC.has(t))
        {
            items.push(path.basename(unquote(args[i + 1] || '')) === 'rm' ? 'delete' : 'wide');
            while (i + 1 < args.length && !FIND_EXEC_END.has(/** @type {string} */ (args[i + 1]))) i++;
        }
        else if (FIND_WIDE.has(t)) { if (FIND_WIDE_VALUE.has(t)) i++; items.push('wide'); }
        else if (t.startsWith('-')) { if (FIND_TEST_VALUE.test(t)) i++; items.push('filter'); }
    }
    return items;
}

// One level of the expression, items[lo, hi): its alternatives split at this level's own 'or' (`-a` binds tighter),
// each walked left to right from `narrowedIn` - a filter before the group already narrows what reaches it. A delete
// reached before any filter in its alternative is a wipe; the level narrows only when every alternative holds a
// filter of its own.
/** @param {string[]} items @param {number} lo @param {number} hi @param {boolean} narrowedIn @returns {{ wipe: boolean, narrows: boolean }} */
function judgeFind(items, lo, hi, narrowedIn)
{
    let wipe = false;
    let narrowsAll = true;
    let narrowed = narrowedIn;
    let own = false;
    for (let k = lo; k <= hi; k++)
    {
        const it = k < hi ? items[k] : 'or';
        if (it === 'or') { if (!own) narrowsAll = false; narrowed = narrowedIn; own = false; }
        else if (it === 'filter') narrowed = own = true;
        else if (it === 'delete') { if (!narrowed) wipe = true; }
        else if (it === '(')
        {
            let close = k + 1;
            for (let d = 1; close < hi; close++)
            {
                if (items[close] === '(') d++;
                else if (items[close] === ')' && --d === 0) break;
            }
            const inner = judgeFind(items, k + 1, close, narrowed);
            if (inner.wipe) wipe = true;
            if (inner.narrows) narrowed = own = true;
            k = close;
        }
    }
    return { wipe, narrows: narrowsAll };
}

// A literal find that deletes what it walks, unfiltered: its start points are the delete's targets.
/** @param {string[]} args @returns {boolean} */
function findWipes(args)
{
    let i = 0;
    while (i < args.length && (FIND_LEAD.test(/** @type {string} */ (args[i])) || args[i] === '-D'))
    {
        i += args[i] === '-D' ? 2 : 1;
    }
    /** @type {string[]} */
    const starts = [];
    while (i < args.length && !/^(?:-|\\?[()!])/.test(unquote(/** @type {string} */ (args[i])))) starts.push(/** @type {string} */ (args[i++]));
    const items = findItems(args, i);
    if (!items.includes('delete') || !wipes(starts.length ? starts : ['.'])) return false;
    let depth = 0;
    let balanced = true;
    let topOr = false;
    for (const it of items)
    {
        if (it === '(') depth++;
        else if (it === ')') { if (depth === 0) balanced = false; else depth--; }
        else if (it === 'or' && depth === 0) topOr = true;
    }
    // An unbalanced group - find refuses to run it - keeps the whole-expression rule the guard had: any filter
    // narrows, unless an alternative sits outside every group.
    if (!balanced || depth !== 0) return !items.includes('filter') || topOr;
    return judgeFind(items, 0, items.length, false).wipe;
}

// A PowerShell listing piped into a remove: `Get-ChildItem <target> | Remove-Item -Recurse`.
const LISTERS = new Set(['get-childitem', 'gci', 'ls', 'dir', 'get-item', 'gi']);

// True if any segment is a recursive rm naming a catastrophic target, or naming
// several top-level system dirs at once - or a find or a piped listing that deletes the same.
/** @param {string} command @returns {boolean} */
function isCatastrophicRm(command)
{
    // Split a compound command (`a && rm -rf / ; b`) into segments so each delete is inspected on its own;
    // the separators are kept (odd indexes) so a pipe can hand its listing to the remove after it.
    // Best-effort: subshell/expansion forms fall through to allow.
    const parts = shellWrites.groupsAsCuts(command).split(/([;|&]{1,2}|\n)/); // a subshell or group's parens are cuts
    for (let k = 0; k < parts.length; k += 2)
    {
        let { cmd, args } = commandOf(/** @type {string} */ (parts[k]));
        let verb = cmd.toLowerCase();
        // `cmd /c <command>` (Git Bash spells it `//c`) runs its command: read it as a wrapper (audit 2026-10-20 H6:
        // `cmd /c rd /s /q C:\` passed). A quoted command line is read as the command.
        if (/^(?:.*[\\/])?cmd(?:\.exe)?$/i.test(cmd))
        {
            const at = args.findIndex((a) => /^\/\/?[ck]$/i.test(a));
            if (at < 0) continue;
            if (isCatastrophicRm(args.slice(at + 1).join(' ').replace(/^"([\s\S]*)"$/, '$1'))) return true;
            continue;
        }
        // cmd's own `rd` / `rmdir` / `del` / `erase` take `/s` for the whole tree and `/q` for no prompt - switches, never
        // paths (`/s /q` read as two top-level dirs)
        if (/^(?:rd|rmdir|del|erase)$/.test(verb) && args.some((a) => /^\/[A-Za-z]$/.test(a)))
        {
            args = args.map((a) => (/^\/s$/i.test(a) ? '-r' : /^\/[A-Za-z]$/.test(a) ? '-f' : a));
        }
        if (verb === 'find' || cmd.endsWith('/find'))
        {
            if (findWipes(args)) return true;
            continue;
        }
        if (!cmd || !(REMOVE_VERBS.has(verb) || cmd.endsWith('/rm')))
        {
            continue;
        }

        const paths = pathArgs(args);
        if (!paths.length && k >= 2 && parts[k - 1] === '|')
        {
            const lister = commandOf(/** @type {string} */ (parts[k - 2]));
            if (LISTERS.has(lister.cmd.toLowerCase()) && (hasRecursive(args) || hasRecursive(lister.args))
                && !lister.args.some((a) => VALUE_PARAMS.test(a)))
            {
                const targets = pathArgs(lister.args);
                if (wipes(targets.length ? targets : ['.'])) return true;
            }
            continue;
        }

        if (hasRecursive(args) && wipes(paths))
        {
            return true;
        }
    }

    return false;
}

// ---- the targets as the shell runs them (audit 2026-10-30 HK-08, HK-09, HK-10) ------------------------------------
// The segment test above reads each target as written, against the payload's cwd: `cd .. && rm -rf proj` deleted the
// project, `H=$HOME; rm -rf "$H"` and `rm -rf $(echo ~)` the home directory, and `rm -rf .git/*` the history, all passing.
// Here each recursive rm's operand is read from the parsed command: expanded through shell-writes.mts's one expander (a
// variable the command assigned, `$(echo <literal>)`, `$PWD`), resolved from where the shell stands after the command's
// own `cd` / `pushd`, then judged as a path - the home directory, the project, the cwd or a folder holding one, or
// anything at or under a repository's `.git` that is on disk (resolved, never the spelling: `my.git` and a missing repo
// pass). A whole-dir glob (`.git/*`, `~/*`) is its directory. What a stuck operation leaves in `.git` - `rebase-merge`,
// `rebase-apply`, `sequencer`, a `*.lock`, the `*_HEAD` markers - is no history, and removing it is the documented way out.
const GIT_TRANSIENT = /^(?:rebase-merge|rebase-apply|sequencer|[^/]*\.lock|MERGE_[A-Z_]+|CHERRY_PICK_HEAD|REVERT_HEAD|BISECT_[A-Z_]+|AUTO_MERGE)(?:\/|$)/;
// What git regenerates or keeps only as a leftover is no history either (final review 2026-10-30, FB - the lead's ruling):
// `refs/original` (filter-branch's backup refs, removed by hand by its own docs), one linked worktree's admin dir
// `worktrees/<name>` (what `git worktree prune` removes) and `lfs/tmp`. A submodule's repository `modules/<path>` (its
// unpushed commits) and `hooks` stay blocked; the denial names the submodule's safe route.
const GIT_REGENERABLE = /^(?:refs\/original|worktrees\/[^/]+|lfs\/tmp)(?:\/|$)/;
/** @param {string} abs @returns {boolean} */
function underGit(abs)
{
    /** @param {string} s */
    const fold = (s) => (process.platform === 'darwin' || process.platform === 'win32' ? s.toLowerCase() : s);
    const parts = abs.split(path.sep);
    for (let i = 1; i < parts.length; i++)
    {
        if (fold(/** @type {string} */ (parts[i])) !== '.git') continue;
        /** @type {import('fs').Stats | null} */
        let st = null;
        try { st = fs.statSync(parts.slice(0, i + 1).join(path.sep)); } catch { return false; }
        const rest = parts.slice(i + 1).join('/');
        if (!rest) return true;
        return st.isDirectory() && !GIT_TRANSIENT.test(rest) && !GIT_REGENERABLE.test(rest);
    }
    return false;
}
/** @param {string} t @param {string | null | undefined} dir @returns {string | false} */
function targetWipes(t, dir)
{
    if (!t || /[$`]/.test(t)) return false;
    let p = String(t).replace(/[\\/]+\*$/, '');
    if (/[*?[\]{]/.test(p)) return false;
    p = shellWrites.nativePath(p);
    if (!path.isAbsolute(p) && !dir) return false;
    const abs = path.resolve(dir || path.sep, p || '.');
    return isAnchorPath(abs) || underGit(abs) ? abs : false;
}
/** @param {GitRead | null | undefined} read @returns {string | false} */
function parsedWipe(read)
{
    if (!read || !read.parsed || !read.vars) return false;
    for (const cmd of read.parsed.cmds)
    {
        for (const c of cmd.cands)
        {
            if (c.name !== 'rm' || !hasRecursive(c.argv)) continue;
            let options = true;
            for (let i = 0; i < c.argv.length; i++)
            {
                const w = /** @type {string} */ (c.argv[i]);
                if (options && w === '--') { options = false; continue; }
                if (options && w.startsWith('-') && w !== '-') continue;
                const at = /** @type {{ s: number }} */ (c.args[i]).s;
                const hit = targetWipes(read.vars.expand(w, at), read.vars.pwdAt(at));
                if (hit) return hit;
            }
        }
    }
    return false;
}

// The target a blocked delete names, for the prompt's first sentence (guards ask, spec G4: the user sees what is at risk).
// The resolved path of a parsed rm; else the first catastrophic operand of an rm or find segment as written; else the
// command's own opening, cut at 80 characters, so the prompt never names nothing.
const TARGET_NAME_MAX = 80;
/** @param {string | false} parsed @param {string} command @returns {string} */
function wipeTargetOf(parsed, command)
{
    if (typeof parsed === 'string' && parsed) return parsed;
    const parts = shellWrites.groupsAsCuts(command).split(/([;|&]{1,2}|\n)/);
    for (let k = 0; k < parts.length; k += 2)
    {
        const { cmd, args } = commandOf(/** @type {string} */ (parts[k]));
        const verb = cmd.toLowerCase();
        if (verb === 'find' || cmd.endsWith('/find')) { const start = pathArgs(args)[0]; if (start) return start; continue; }
        if (!cmd || !(REMOVE_VERBS.has(verb) || cmd.endsWith('/rm'))) continue;
        const hit = pathArgs(args).find((a) => isCatastrophic(a) || isTopLevelDir(a));
        if (hit) return hit;
    }
    return commandOpening(command);
}
// The opening sits in a code span inside the prompt's first sentence, so a backtick becomes a quote and the text stops
// before a sentence end that has more text after it (the prompt would end the sentence there). A `.` ends a sentence only
// after a character that is no space and no dot: a `.` or `..` path word (`cd ..`, `. ./env.sh`) is no stop.
const OPENING_SENTENCE_END = /(?:(?<=[^\s.])\.|[!?])(?=\s)/;
/** @param {unknown} command @returns {string} */
function commandOpening(command)
{
    const line = String(command || '').trim().replace(/\s+/g, ' ').replace(/`/g, "'");
    const stop = OPENING_SENTENCE_END.exec(line);
    const text = stop ? `${line.slice(0, stop.index).trimEnd()}...` : line;
    return text.length > TARGET_NAME_MAX ? `${text.slice(0, TARGET_NAME_MAX - 3).trimEnd()}...` : text;
}

// The safe route out of a submodule, for a denial whose target is its repository under `.git/modules/` (final review
// 2026-10-30, FB): that repository holds the submodule's own unpushed commits, so it goes last, by the user's hand.
/** @param {unknown} target @returns {string} */
function submoduleRoute(target)
{
    const m = typeof target === 'string' ? /[\\/]\.git[\\/]modules[\\/](.+)$/i.exec(target) : null;
    if (!m) return '';
    const dir = /** @type {string} */ (m[1]).replace(/\\/g, '/');
    // a nested submodule's repository sits under its parent's (`modules/a/modules/b`): its commands run in the parent
    const names = dir.split(/\/+modules\/+/);
    const leaf = names.pop();
    const parent = names.join('/');
    const inParent = parent ? `git -C ${parent} ` : 'git ';
    const work = parent ? `${parent}/${leaf}` : leaf;
    return `To remove the submodule '${work}': check nothing in it is unpushed (\`git -C ${work} log --branches --not --remotes\` ` +
        `prints nothing), then \`${inParent}submodule deinit -f ${leaf}\` and \`${inParent}rm ${leaf}\`; .git/modules/${dir} is the ` +
        'user\'s to delete after that.\n';
}

// ---- a recursive delete through a runtime or another shell API (audit 2026-10-30 HK-11) ----------------------------
// `python3 -c "shutil.rmtree(os.path.expanduser('~'))"`, `node -e "fs.rmSync(os.homedir(), {recursive: true})"`, perl's
// `rmtree($ENV{HOME})`, ruby's `FileUtils.rm_rf(Dir.home)` and .NET's `[IO.Directory]::Delete($HOME, $true)` all passed:
// the runtime's script is read here the way shell-writes.mts reads a runtime's write (`runtimeScripts`, the one reader of
// them). A delete call that recurses, whose target the script names as the home directory, the cwd, the filesystem root
// or a literal path judged like an rm operand above, is the rm case. A target the script computes is not judged; a call
// inside a string literal is text.
const RT_HOME = [
    /^os\.path\.expanduser\(\s*(['"])~\1\s*\)$/, /^(?:pathlib\.)?Path\.home\(\s*\)$/, /^os\.environ\[\s*(['"])(?:HOME|USERPROFILE)\1\s*\]$/,
    /^os\.(?:environ\.get|getenv)\(\s*(['"])(?:HOME|USERPROFILE)\1\s*\)$/, /^(?:require\(\s*(['"])(?:node:)?os\1\s*\)|os)\.homedir\(\s*\)$/,
    /^process\.env(?:\.(?:HOME|USERPROFILE)|\[\s*(['"])(?:HOME|USERPROFILE)\1\s*\])$/, /^\$ENV\{\s*(['"]?)(?:HOME|USERPROFILE)\1\s*\}$/,
    /^glob\(\s*(['"])~\1\s*\)$/, /^Dir\.home$/, /^ENV\[\s*(['"])(?:HOME|USERPROFILE)\1\s*\]$/, /^\$(?:HOME|env:(?:HOME|USERPROFILE))$/i,
    /^\[(?:System\.)?Environment\]::GetFolderPath\(\s*(['"]?)UserProfile\1\s*\)$/i,
];
const RT_CWD = [/^os\.getcwd\(\s*\)$/, /^process\.cwd\(\s*\)$/, /^Dir\.pwd$/, /^\$PWD$/, /^\(?\s*Get-Location\s*\)?$/i, /^(?:pathlib\.)?Path\.cwd\(\s*\)$/];
// The calls that delete a tree, each with whether it recurses on its own (`always`) or only when its options say so.
// node's `rm` / `rmdir` on any receiver (`fs.`, `require('fs').`, `fsp.`): recursive only when its options say so.
const RT_DELETE = /(?:\b(shutil\.rmtree|File::Path::rmtree|rmtree|remove_tree|rimraf(?:\.sync)?|(?:fse|fsExtra|fs)\.(?:removeSync|remove|emptyDirSync|emptyDir)|FileUtils\.(?:rm_rf|rm_r|remove_dir|remove_entry(?:_secure)?|rmtree))|((?<=[\w$)\]])\.(?:rmSync|rmdirSync|rm|rmdir))|(\[(?:System\.)?IO\.Directory\]::Delete|\bDirectory\.Delete))(\s*\(|[ \t]+(?=\S))/g;
// The argument list after an opening paren (to its close), or a paren-less call's words to the end of its statement.
/** @param {string} body @param {number} from @param {boolean} paren @returns {string[] | null} */
function callArgs(body, from, paren)
{
    if (!paren)
    {
        const end = body.slice(from).search(/[;\n]/);
        return [body.slice(from, end < 0 ? body.length : from + end).trim()];
    }
    /** @type {string[]} */
    const args = [];
    let depth = 0;
    /** @type {string | null} */
    let q = null;
    let start = from;
    for (let i = from; i < body.length; i++)
    {
        const ch = /** @type {string} */ (body[i]);
        if (q) { if (ch === '\\') i++; else if (ch === q) q = null; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
        if ('([{'.includes(ch)) depth++;
        else if (')]}'.includes(ch))
        {
            if (depth === 0) { args.push(body.slice(start, i).trim()); return args; }
            depth--;
        }
        else if (ch === ',' && depth === 0) { args.push(body.slice(start, i).trim()); start = i + 1; }
    }
    return null; // unclosed: not a call this reader can judge
}
/** @param {unknown} expr @param {string} body @param {number} [depth] @returns {string | null} */
function runtimeTarget(expr, body, depth = 0)
{
    const e = String(expr || '').trim().replace(/;$/, '');
    if (RT_HOME.some((re) => re.test(e))) return '~';
    if (RT_CWD.some((re) => re.test(e))) return '.';
    const lit = /^(['"])([^'"\n]*)\1$/.exec(e) || /^os\.path\.expanduser\(\s*(['"])([^'"\n]*)\1\s*\)$/.exec(e) || /^(?:pathlib\.)?Path\(\s*(['"])([^'"\n]*)\1\s*\)$/.exec(e);
    if (lit) return /** @type {string} */ (lit[2]);
    // a name the script bound once to one of the above (`h = os.path.expanduser('~')` then `shutil.rmtree(h)`)
    const name = /^\$?([A-Za-z_]\w*)$/.exec(e);
    if (name && depth < 2)
    {
        const bind = new RegExp(`(?:^|[\\s;{(,])(?:(?:const|let|var|my)\\s+)?\\$?${name[1]}\\s*=\\s*([^;\\n]+)`, 'm').exec(body);
        if (bind) return runtimeTarget(bind[1], body, depth + 1);
    }
    return null;
}
/** @param {string} rawCommand @param {GitRead | null} read @param {Payload} payload @param {boolean} powershell @returns {boolean} */
function runtimeWipe(rawCommand, read, payload, powershell)
{
    const scripts = [];
    try { scripts.push(...shellWrites.runtimeScripts(read ? read.command : rawCommand)); } catch { /* unread: the segment test stands */ }
    if (powershell) scripts.push({ body: rawCommand, index: 0, runtime: 'pwsh', shellExpands: false, P: null });
    const cwd = path.resolve(payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd());
    for (const s of scripts)
    {
        const body = String(s.body || '');
        if (!/rmtree|remove_tree|rimraf|rm_r|remove_dir|remove_entry|\brm(?:Sync|dir|dirSync)?\s*\(|remove(?:Sync)?\s*\(|emptyDir|Delete\s*\(/.test(body)) continue;
        /** @type {(index: number) => boolean} */
        let inStr = () => false;
        try { inStr = shellWrites.codeStrings(body); } catch { /* every match counts */ }
        let vars = null;
        let dir = cwd;
        try
        {
            if (s.P) { vars = shellWrites.shellVars(s.P, { cwd }); dir = vars.pwdAt(s.index) || cwd; }
        }
        catch { vars = null; }
        for (const m of body.matchAll(RT_DELETE))
        {
            if (inStr(/** @type {number} */ (m.index))) continue;
            const args = callArgs(body, /** @type {number} */ (m.index) + m[0].length, /** @type {string} */ (m[4]).includes('('));
            if (!args || !args.length) continue;
            const recursive = m[1] ? true : m[2] ? args.slice(1).some((a) => /\brecursive\s*:\s*true\b/.test(a)) : args.slice(1).some((a) => /true/i.test(a));
            if (!recursive) continue;
            let t = runtimeTarget(args[0], body);
            if (t === null) continue;
            if (s.shellExpands && vars && /[$`]/.test(t)) t = vars.expand(t, s.index);
            if (isCatastrophic(t) || targetWipes(t, dir)) return true;
        }
    }
    return false;
}

// ---- git, read as git reads its argv -----------------------------------------------------------
// (shell-writes.mts `gitText` reads the words, the `-C` / `-c` options and the alias; a call's verb and argv come from it.)

// The verbs `gitPlan` can find a loss in - any other git call has nothing to lose and spawns nothing.
const LOSS_VERBS = new Set(['checkout', 'restore', 'reset', 'switch', 'clean', 'stash']);
// A `git stash list` or `show` beside the drop reads and moves nothing, so it is no second call: Claude checks the list
// in the same command (the user's session of 2026-11-27, `git stash list && git stash drop`).
const STASH_READ_SUBS = new Set(['list', 'show']);
/** @param {GitCall} c @returns {boolean} */
const stashRead = (c) => c.sub === 'stash' && STASH_READ_SUBS.has(String((c.argv || [])[0] || ''));
// A command that may run a call more than once: a shell loop (zsh's repeat too), xargs, find -exec, fd --exec / -x,
// parallel or watch, `for((` and zsh `foreach` too (fifth review R5-3). The word is read anywhere, an echo's or a comment's included: a false ask is the safe side
// (fourth review N7: a command-position reading missed `{ for`, `time for` and `! for`).
const LOOPED_RE = /(?:^|[\s;&|(`{!])(?:for|foreach|while|until|select|repeat|xargs|parallel|watch)(?=[\s;(]|$)|\s--?exec(?:dir)?\b|\s-x\s/;

// Per verb: the short letters and long names that take a VALUE, and the long names this guard reads. A
// long option may be cut to any unique prefix, as git's own parser allows (`git reset --har` is --hard).
/** @type {Record<string, GitSpec>} */
const GIT_OPTS = {
    checkout: { short: 'bB', value: ['orphan', 'conflict', 'pathspec-from-file'], flags: ['force', 'patch'] },
    restore: { short: 's', value: ['source', 'conflict', 'pathspec-from-file'], flags: ['staged', 'worktree', 'patch'] },
    switch: { short: 'cC', value: ['create', 'force-create', 'orphan', 'conflict'], flags: ['force', 'discard-changes'] },
    reset: { short: '', value: ['pathspec-from-file'], flags: ['hard'] },
    clean: { short: 'e', value: ['exclude'], flags: ['force', 'dry-run', 'quiet', 'interactive'] },
};

// One verb's argv as entries (`-f`, `--force`, each with its value when it takes one), the positionals,
// and the words after `--` (null when there is no `--`). Flags may sit anywhere before `--`.
/** @param {string[]} args @param {GitSpec} spec */
function parseGitArgs(args, spec)
{
    const known = [...spec.value, ...spec.flags];
    /** @param {string} name */
    const full = (name) =>
    {
        if (known.includes(name)) return name;
        const hits = known.filter((n) => n.startsWith(name));
        return name && hits.length === 1 ? /** @type {string} */ (hits[0]) : name;
    };
    /** @type {GitEntry[]} */
    const entries = [];
    /** @type {string[]} */
    const pos = [];
    /** @type {string[] | null} */
    let paths = null;
    for (let i = 0; i < args.length; i++)
    {
        const a = /** @type {string} */ (args[i]);
        if (paths) { paths.push(a); continue; }
        if (a === '--') { paths = []; continue; }
        if (a.startsWith('--'))
        {
            const eq = a.indexOf('=');
            const name = full(eq < 0 ? a.slice(2) : a.slice(2, eq));
            const value = eq >= 0 ? a.slice(eq + 1) : spec.value.includes(name) ? (args[++i] ?? '') : undefined;
            entries.push({ name: `--${name}`, value });
            continue;
        }
        if (a.length > 1 && a.startsWith('-'))
        {
            for (let k = 1; k < a.length; k++)
            {
                if (spec.short.includes(/** @type {string} */ (a[k])))
                {
                    entries.push({ name: `-${a[k]}`, value: a.slice(k + 1) || (args[++i] ?? '') });
                    break;
                }
                entries.push({ name: `-${a[k]}` });
            }
            continue;
        }
        pos.push(a);
    }
    /** @param {...string} names */
    const has = (...names) => entries.some((e) => names.includes(e.name));
    /** @param {...string} names */
    const values = (...names) => entries.filter((e) => names.includes(e.name) && e.value !== undefined).map((e) => e.value);
    /** @param {...string} names */
    const count = (...names) => entries.filter((e) => names.includes(e.name)).length;
    return { entries, pos, paths, has, values, count };
}

// What ONE git call would destroy, as a plan the loss reader in main() answers - or null when the call
// is no destructive form at all. `isRev(word)` says whether a word names a commit or tree: git's own
// rule for `checkout <tree-ish> <paths>` written without `--`.
/** @param {string} verb @param {string[]} args @param {(word: string) => boolean} isRev @returns {Plan | null} */
function gitPlan(verb, args, isRev)
{
    const p = parseGitArgs(args, GIT_OPTS[verb] || { short: '', value: [], flags: [] });
    /** @param {string} t */
    const prev = (t) => (t === '-' ? '@{-1}' : t);   // `-` is the previous branch to checkout and switch
    if (verb === 'checkout')
    {
        const forced = p.has('-f', '--force');
        const creates = p.has('-b', '-B', '--orphan');
        /** @type {string | undefined} */
        let source;
        /** @type {string[]} */
        let paths = [];
        if (p.has('--pathspec-from-file')) return { kind: 'tree', paths: [], target: undefined };   // paths unknowable: the whole tree
        if (p.paths) { source = p.pos[0]; paths = p.paths; }
        else if (creates) source = p.pos[0];
        else if (p.pos.length && isRev(prev(/** @type {string} */ (p.pos[0])))) { source = p.pos[0]; paths = p.pos.slice(1); }
        else paths = p.pos;
        if (paths.length || p.has('-p', '--patch')) return { kind: 'tree', paths, target: source && prev(source) };
        // a branch switch or a new branch carries the work along - unless forced, which overwrites it
        return forced ? { kind: 'tree', paths: [], target: source && prev(source) } : null;
    }
    if (verb === 'restore')
    {
        // the working tree is the default; --staged alone restores the index only
        if (p.has('-S', '--staged') && !p.has('-W', '--worktree')) return null;
        const paths = [...p.pos, ...(p.paths || [])];
        if (!paths.length && !p.has('--pathspec-from-file')) return null;   // git refuses a restore with no path
        return { kind: 'tree', paths, target: p.values('-s', '--source').pop() };
    }
    if (verb === 'reset') return p.has('--hard') ? { kind: 'tree', paths: [], target: p.pos[0] } : null;
    if (verb === 'switch')
    {
        if (!p.has('-f', '--force', '--discard-changes')) return null;
        const target = p.has('--orphan') ? undefined : p.pos[0];
        return { kind: 'tree', paths: [], target: target && prev(target) };
    }
    if (verb === 'clean')
    {
        const force = p.count('-f', '--force');
        if (!force || p.has('-n', '--dry-run')) return null;
        // The dry run of the SAME call is exactly what it removes. -q and -i are left out: quiet prints
        // nothing, interactive would wait on a prompt. Every -f is kept: a second one reaches nested repos.
        const dry = ['-c', 'core.quotePath=false', 'clean', '-n'];
        for (let k = 0; k < force; k++) dry.push('-f');
        for (const flag of ['-d', '-x', '-X']) if (p.has(flag)) dry.push(flag);
        for (const v of p.values('-e', '--exclude')) dry.push(`--exclude=${v}`);
        const paths = [...p.pos, ...(p.paths || [])];
        // an unexpanded variable is unknowable - judged as the whole directory rather than guessed
        if (paths.length && !paths.some((a) => /\$/.test(a))) dry.push('--', ...paths);
        return { kind: 'clean', dry, paths };
    }
    if (verb === 'stash')
    {
        if (args[0] === 'clear') return { kind: 'stash', all: true };
        if (args[0] !== 'drop') return null;
        const named = args.slice(1).find((a) => !a.startsWith('-')) || '0';
        return { kind: 'stash', ref: /^\d+$/.test(named) ? `stash@{${named}}` : named };
    }
    return null;
}

// What a plan destroys, read from git itself: [{ kind, rows, named }] - `rows` the lines the
// denial lists, `named` when the command named paths.
// `run(argv)` is git in the call's own directory; it throws when git cannot answer. `opAborted`: the same command aborts
// a merge, rebase, cherry-pick, revert or am in progress here before this call (below).
/** @param {Plan} plan @param {GitRun} run @param {boolean} [opAborted] @returns {Loss[]} */
function readLoss(plan, run, opAborted = false)
{
    /** @param {string} out */
    const lines = (out) => out.split('\n').filter(Boolean);
    if (plan.kind === 'stash')
    {
        const entries = lines(run(['stash', 'list']));
        if (plan.all) return [{ kind: 'stash', rows: entries }];
        return [{ kind: 'stash', rows: entries.filter((e) => e.startsWith(`${plan.ref}:`)) }];
    }
    if (plan.kind === 'clean')
    {
        // `git status` never lists an ignored file, so -x / -X deleted an ignored .env or .claude/ with
        // exit 0; the dry run of the same flags lists exactly what goes, ignored files included.
        const removed = lines(run(plan.dry)).map((l) => /^Would remove (.+)$/.exec(l)).filter(Boolean).map((m) => /** @type {RegExpExecArray} */ (m)[1]);
        const named = plan.paths.length > 0 && !plan.paths.some((a) => /\$/.test(a));
        return [{ kind: 'tree', rows: removed.map((f) => `clean removes ${f}`), named }];
    }
    // The PATHSPEC the command actually names. The gate used to ask only 'is the tree dirty', which made
    // its own prescribed escape - 'name the ONE file to revert instead of the whole tree' - unreachable:
    // `git restore .gitignore` was denied with all seven dirty files listed, six of which the command
    // never touched (measured live, twice in one session). `.` is the whole tree spelled as a path, and
    // an unexpanded variable is unknowable - both fall back to the whole-tree check rather than a guess.
    const whole = !plan.paths.length || plan.paths.some((a) => a === '.' || /\$/.test(a));
    const spec = whole ? [] : plan.paths;
    // -z: NUL-separated records, never C-quoted, so a non-ASCII name reads as written (the quoted
    // "caf\303\251.txt" never matched the target's ls-tree, and the untracked copy was overwritten).
    // A rename or copy record carries its source as the next field.
    const fields = run(['status', '--porcelain', '-z', ...(spec.length ? ['--', ...spec] : [])]).split('\0');
    /** @type {{ xy: string, file: string, orig?: string | undefined }[]} */
    const recs = [];
    for (let i = 0; i < fields.length; i++)
    {
        if (/** @type {string} */ (fields[i]).length < 4) continue;
        /** @type {{ xy: string, file: string, orig?: string | undefined }} */
        const rec = { xy: /** @type {string} */ (fields[i]).slice(0, 2), file: /** @type {string} */ (fields[i]).slice(3) };
        if (/[RC]/.test(rec.xy)) rec.orig = fields[++i];
        recs.push(rec);
    }
    // An untracked row is lost only to clean, or to a call whose TARGET tracks that path (git overwrites
    // it); a path checkout, a restore and a reset to HEAD never touch one (measured: the guard's own
    // untracked ledger turned every whole-tree verb into a false block).
    const loose = recs.filter((r) => r.xy === '??').map((r) => r.file);
    /** @type {Set<string>} */
    let clash = new Set();
    if (plan.target && loose.length)
    {
        // a target git cannot list, or one spelled as an option, keeps every untracked row - never pass on our own failure
        try
        {
            if (plan.target.startsWith('-')) throw new Error('an option, not a target');
            const tracked = run(['ls-tree', '-r', '-z', '--full-tree', '--name-only', plan.target, '--', ...loose]).split('\0').filter(Boolean);
            clash = new Set(loose.filter((p) => tracked.some((t) => t === p || (p.endsWith('/') && t.startsWith(p)))));
        }
        catch { clash = new Set(loose); }
    }
    // A row the aborted operation made is not the user's work: git refuses to start one with the index off HEAD, so a
    // staged-only row or an unmerged one is the operation's, and its abort drops it before this call runs (audit
    // 2026-10-10 C17, session 349e4825: `git merge --abort && git reset --hard origin/staging` was denied over the
    // conflicted merge's 37 index rows; split, the reset found 0). A row the work tree also changes is still judged.
    /** @param {string} xy */
    const opRow = (xy) => /^(?:DD|AU|UD|UA|DU|AA|UU)$/.test(xy) || (/^[MADRCT]$/.test(/** @type {string} */ (xy[0])) && xy[1] === ' ');
    const lost = recs.filter((r) => (r.xy === '??' ? clash.has(r.file) : r.xy !== '!!') && !(opAborted && opRow(r.xy)));
    return [{
        kind: 'tree',
        rows: lost.map((r) => `${r.xy} ${r.orig ? `${r.orig} -> ` : ''}${r.file}`),
        named: spec.length > 0,
    }];
}

// A discard the user's own typed word asked for, or one that loses only this session's own lines, runs unasked
// (discard-consent.mts, the user's request of 2026-11-27). No module, no transcript or a git that cannot answer: it asks.
/** @param {Payload} payload @param {Group[]} groups @param {Loss[]} losses @param {(cwd: string) => GitRun} gitIn @param {boolean} single @returns {boolean} */
function discardConsented(payload, groups, losses, gitIn, single)
{
    /** @type {Consent} */
    let consent;
    try { consent = /** @type {Consent} */ (/** @type {unknown} */ (require('./discard-consent.mts'))); } catch { return false; }
    /** @type {(text: string) => boolean} */
    let isHarness = () => false;
    try { isHarness = require('./hook-prelude.mts').harnessPrompt; } catch { /* no prelude: every typed row reads as typed */ }
    /** @param {Loss} loss @param {string} row */
    const diffOf = (loss, row) =>
    {
        if (!loss.cwd) return null;
        try
        {
            const run = gitIn(loss.cwd);
            const top = run(['rev-parse', '--show-toplevel']).trim();
            if (loss.kind === 'stash')
            {
                const ref = /** @type {string} */ (/** @type {RegExpExecArray} */ (consent.STASH_ROW_RE.exec(row))[1]);
                try { run(['rev-parse', '--verify', '--quiet', `${ref}^3`]); return null; } catch { /* no untracked part: judged */ }
                // The index the stash saved is a third copy unless it equals the base or the tree (review F10).
                /** @param {string} a @param {string} b */
                const same = (a, b) => { try { run(['diff', '--quiet', a, b]); return true; } catch { return false; } };
                if (!same(`${ref}^1`, `${ref}^2`) && !same(`${ref}^2`, ref)) return null;
                return { top, diff: run(['stash', 'show', '-p', '--no-color', '--no-ext-diff', ref]) };
            }
            const file = /** @type {RegExpExecArray} */ (consent.TREE_ROW_RE.exec(row))[3];
            return { top, diff: run(['diff', '--no-color', '--no-ext-diff', 'HEAD', '--', `:(top)${file}`]) };
        }
        catch { return null; }
    };
    return Boolean(consent.discardCleared({ transcriptPath: payload.transcript_path, groups, losses, diffOf, isHarness, single, seat: Boolean(payload.agent_id), callId: payload.tool_use_id || null }));
}

// The one exit of a PreToolUse block (guards ask, D1): the prelude asks or denies; with no prelude, today's exit 2.
/** @param {Payload} input @param {string} cls @param {string} text @param {string} [route] @returns {never} */
function blockCall(input, cls, text, route) {
  let code = 2;
  try { const p = /** @type {Prelude} */ (/** @type {unknown} */ (require('./hook-prelude.mts'))); code = p.blockExitCode(input, p.askOrBlock(input, text, { guard: 'guard-catastrophic-rm', cls, route })); }
  catch { process.stderr.write(text); }
  process.exit(code); // guard-ask: blockCall exit
}

function main()
{
    let payload;
    try
    {
        payload = JSON.parse(fs.readFileSync(0, 'utf8'));
    }
    catch
    {
        process.exit(0); // can't parse hook input -> don't block on a harness malfunction
    }
    if (!payload || typeof payload !== 'object')
    {
        process.exit(0); // a JSON scalar/null - nothing to judge
    }

    // --- block telemetry (shared by every guard hook; keep the copies identical) ------------
    // A block costs a whole turn - the stderr goes back to the model and the work is re-done - so a
    // FALSE positive is 10-100x the cost of the gate itself, and until this existed the block rate was
    // the one number the stack could not measure (measured 2026-09-04: the hooks emit ~22-25ms and
    // nothing else). One JSONL row per block, written where the tool-usage instrument writes, so
    // scripts/analyze-usage.js can tally both from the same docs root. Best-effort in every direction:
    // telemetry never changes the verdict and never throws.
    (() => {
        let last = '';
        const w = /** @type {(chunk: string | Uint8Array, ...rest: unknown[]) => boolean} */ (/** @type {unknown} */ (process.stderr.write.bind(process.stderr)));
        process.stderr.write = /** @type {typeof process.stderr.write} */ (/** @type {unknown} */ ((/** @type {string | Uint8Array} */ chunk, /** @type {unknown[]} */ ...rest) => { last = String(chunk); return w(chunk, ...rest); }));
        /** @type {typeof process.exit} */
        const exit = process.exit.bind(process);
        process.exit = (code) =>
        {
            if ((code === 2 || global.BLOCK_VERDICT) && !unsetRepo)
            {
                try
                {
                    // `path` is required at module scope above.
                    const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
                    // resolve, NOT join: an ABSOLUTE ALFRED_CODE_DOCS_PATH makes path.join('/a/b','/x/y')
        // '/a/b/x/y', so every ledger row landed in a doubled path that nothing reads (measured
        // across all ten guards). resolve honours an absolute value and still joins a relative one.
        const dir = (() => { try { return require('./layout.mts').statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, docsRootEnv(), 'hook-blocks'); } })();
                    fs.mkdirSync(dir, { recursive: true });
                    fs.appendFileSync(path.join(dir, `${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
                        ts: new Date().toISOString(),
                        hook: path.basename(__filename),
                        event: payload.hook_event_name || payload.tool_name || '',
                        tool: payload.tool_name || '',
                        // WHO was blocked and on which call: a seat's block is its own row (audit 2026-10-10 C07, 0498718d - seat
                        // blocks read as the main session's), and the call id joins the row to the transcript without a clock.
                        agent: payload.agent_id || null,
                        tool_use_id: payload.tool_use_id || null,
                        reason: (global.BLOCK_VERDICT ? global.BLOCK_VERDICT.reason : last).split('\n')[0]?.slice(0, 200),
          // A hook may name the BRANCH that fired and what matched, when it has more than one
          // (`global.BLOCK_DETAIL`, dropped by JSON.stringify when nothing set it). A block whose
          // cause cannot be reconstructed cannot be tuned - this is the field that reconstructs it.
          detail: global.BLOCK_DETAIL || undefined,
          // The decision, the class and the run of the block (verdictFields), so a count of prompts per run reads the ledger; {} where no verdict was set.
          ...(() => { try { return /** @type {Prelude} */ (/** @type {unknown} */ (require('./hook-prelude.mts'))).verdictFields(); } catch { return {}; } })(),
                    }) + '\n');
                }
                catch { /* telemetry is never allowed to break the gate */ }
            }
            exit(code);
        };
    })();

    const rawCommand = String(payload?.tool_input?.command ?? '');
    if (!shellWrites) askUnread(rawCommand, RM_HARM);

    // A marketplace removed with no --scope goes from EVERY settings scope, and the CLI uninstalls every plugin
    // installed from it, in every project on the machine (`claude plugin marketplace remove --help`: 'Omit to remove
    // it from every scope'). Measured 2026-10-06: a session asked to drop a retired key at user scope ran the bare
    // form and four plugins other projects used went with it. The scoped form passes; nothing is lost by naming it.
    // Read over the shared reader's text too, which joins every carried script (`bash -c '...'`), and the binary may be
    // spelled by its path (`/usr/local/bin/claude`) - both passed (audit 2026-10-08). Called once `read` exists, below.
    /** @param {string} text */
    const marketplaceGate = (text) => {
        const bare = text.replace(/'[^'\n]*'/g, (m) => m.replace(/[^\n]/g, 'x')).replace(/"[^"\n]*"/g, (m) => m.replace(/[^\n]/g, 'x'));
        for (const seg of bare.split(/&&|\|\||[;|&\n]/))
        {
            const m = /(?:^|[\s(/\\])claude(?:\.exe|\.cmd)?\s+plugins?\s+marketplace\s+(?:remove|rm)\b(.*)$/.exec(seg);
            if (!m || /(?:^|\s)(?:--scope(?:=|\s)|-h\b|--help\b)/.test(/** @type {string} */ (m[1]))) continue;
            global.BLOCK_DETAIL = { branch: 'marketplace-remove-unscoped' };
            blockCall(payload, 'route', withWipe('BLOCKED: `claude plugin marketplace remove` with no --scope removes the marketplace from EVERY scope and '
                + 'uninstalls every plugin installed from it, in every project on this machine. Name the scope the declaration '
                + 'sits at - `--scope user`, `project` or `local` (`claude plugin marketplace list --json` shows it) - and run it '
                + 'once per scope the user asked for.\n'), 'run `claude plugin marketplace remove <name> --scope user|project|local`, with the one scope the user asked for');
        }
    };

    // Git destroys uncommitted work with no undo, and this guard had ZERO git coverage: 225 lines
    // with no occurrence of `git`, so a destructive `git checkout --` replayed exit 0 against every
    // guard in the stack. These verbs are the same class as a recursive rm - the working tree
    // is the only copy - and unlike a commit there is no reflog entry to recover from.
    // Gated on ACTUAL loss: a clean tree has nothing to destroy, so the command passes. That is the
    // same arithmetic the commit gate's trivial-diff exemption uses, and it keeps the guard silent
    // in the overwhelmingly common case of resetting an already-clean checkout.
    // The same class, one step further: a FORCED checkout or switch overwrites the tree on its way to
    // another branch, and `stash drop` / `stash clear` destroy a recovery point itself.
    // Each is judged by what it would actually destroy: the dirty paths, what a `clean -n` of the same
    // flags lists and the stash entries it names.
    // EVERY git call in the command is read, as git reads its argv (flags anywhere, a tree-ish before
    // the paths): judging only the first let `git reset --hard && git clean -fd` delete an untracked
    // file the reset keeps, and the positional regex this replaced let a dozen discard spellings by.
    //
    // The command is read once by the shared reader (`gitText`): a quoted span, a heredoc body and an `echo`'d
    // sentence are data, a script a shell runs is shell. PowerShell's backslash is a literal path separator and its escape
    // is the backtick, while the reader takes a backslash for an escape and a backtick for a substitution (`src\a.txt`
    // named no file and its discard passed): the text goes in with the two swapped, a translation and no second parser.
    const powershell = /powershell/i.test(String(payload.tool_name || ''));
    const root = process.env.CLAUDE_PROJECT_DIR || payload.cwd || process.cwd();
    const read = /** @type {GitRead} */ (shellWrites.gitText(powershell ? rawCommand.replace(/\\/g, '\\\\').replace(/`([\s\S])/g, '\\$1') : rawCommand, path.resolve(payload.cwd || root)));
    // The recursive-delete verdict of the same command as the block text, or null. The prompt is the user's basis for a Yes,
    // so a lesser harm (a one-file discard, a marketplace removal) never speaks alone for a command that also deletes
    // a catastrophic target (final review 2026-11-26): that sentence goes first and the others follow as 'And ...'.
    /** @returns {{ detail: { branch: string } | undefined, text: string } | null} */
    const wipeReason = () =>
    {
        setAnchors(payload);
        const segmentWipe = isCatastrophicRm(shellWrites.blankHeredocs(powershell ? rawCommand.replace(/\\/g, '/') : read.command));
        // the parsed operands (HK-08..HK-10; never a PowerShell text, whose words the segment test reads) and a runtime's delete (HK-11)
        const parsed = !segmentWipe && !powershell && parsedWipe(read);
        const runtime = !segmentWipe && !parsed && runtimeWipe(rawCommand, powershell ? null : read, payload, powershell);
        if (!segmentWipe && !parsed && !runtime) return null;
        const shown = powershell || !read ? rawCommand : read.command;
        let target;
        try { target = wipeTargetOf(parsed, shown); }
        catch { target = commandOpening(shown); } // the name is a courtesy: a throw here must never let the delete through
        return {
            detail: parsed || runtime ? { branch: parsed ? 'rm-resolved-target' : 'runtime-delete' } : undefined,
            text: `Blocked: this command recursively deletes \`${target}\`.\n` +
                'The rule blocks a recursive rm of a catastrophic, unrecoverable target (/, ~, $HOME, the cwd, the project or a folder holding ' +
                'it, a bare *, a .git directory or anything in it, or several top-level system dirs at once - read after the command\'s ' +
                'own cd and the variables it sets) - or an unfiltered find -delete / -exec rm, a piped Remove-Item, or a runtime\'s ' +
                'recursive delete (rmtree, rmSync recursive, rm_rf, Directory.Delete), over one - the filesystem has no reflog. A house ' +
                'rule enforced here, no prose copy to consult. ' +
                'Delete a specific subdirectory by name, or filter the find (-name, -path) BEFORE its -delete / -exec, ' +
                'in the same -o branch, instead. A .git directory holds the unpushed commits, stashes and reflog: if the user ' +
                'wants it gone, they run that themselves.\n' + submoduleRoute(parsed),
        };
    };
    /** @param {string} text @returns {string} */
    const withWipe = (text) =>
    {
        let wipe;
        try { wipe = wipeReason(); }
        catch { return text; } // a failed rm read keeps the lesser harm's own ask, never lets the call through
        if (!wipe) return text;
        if (wipe.detail) global.BLOCK_DETAIL = wipe.detail;
        return `${wipe.text.replace(/\n?$/, '\n')}And ${text.replace(/^BLOCKED: |^Blocked: /, '')}`;
    };
    marketplaceGate(rawCommand);
    marketplaceGate(read.command);
    /** @type {Loss[]} */
    const losses = [];
    const { execFileSync } = require('child_process');
    const budget = shellWrites.newRun().budget;
    /** @type {GitCall[]} */
    const overCap = []; // the destructive calls past the cap: read conservatively below
    /** @param {string} gitCwd @returns {GitRun} */
    const gitIn = (gitCwd) => (argv) => execFileSync(...gitSafe(argv, { cwd: gitCwd, timeout: 5000, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, LC_ALL: 'C' } })).toString();
    // An abort earlier in the command, of an operation really in progress in that repo (its state file is there now),
    // keyed by the repo's top level - the reset after it is judged without that operation's rows (readLoss).
    /** @type {Record<string, string[]>} */
    const ABORTS = { merge: ['MERGE_HEAD'], 'cherry-pick': ['CHERRY_PICK_HEAD'], revert: ['REVERT_HEAD'], rebase: ['rebase-merge', 'rebase-apply'], am: ['rebase-apply'] };
    /** @type {Set<string | null>} */
    const aborted = new Set();
    /** @param {string} gitCwd @returns {string | null} */
    const topOf = (gitCwd) => { try { return gitIn(gitCwd)(['rev-parse', '--show-toplevel']).trim(); } catch { return null; } };
    // A pathspec variable the same command assigned a LITERAL before the call is that literal (hooks review 2026-10-16,
    // sessions 7376ac10 and 9968046e: `F=src/big.ts; sed -i ... $F; npm test; git checkout -- $F` was judged as the whole
    // tree and named a dirty file the command never touched). A loop or `read` variable, a `$(...)` value and an unset
    // name stay unknowable - the whole tree.
    /** @param {GitCall} call @returns {string[]} */
    const argvOf = (call) => (call.argv || []).map((/** @type {string} */ a) => (!/\$/.test(a) || !read.literalAt ? a : a.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (/** @type {string} */ m, /** @type {string | undefined} */ br, /** @type {string | undefined} */ bare) =>
    {
        const name = /** @type {string} */ (br || bare);
        if (new RegExp(`\\bfor\\s+${name}\\b|\\bread\\b[^;&|\\n]*\\b${name}\\b|\\b${name}\\+=`).test(read.command)) return m;
        const v = read.literalAt(name, call.at);
        return v === null || v === '' ? m : v;
    })));
    for (const call of read.calls)
    {
        const verb = call.sub;
        if (verb && ABORTS[verb] && (call.argv || []).includes('--abort'))
        {
            const gitCwd = read.callDir(call);
            try
            {
                const run = gitIn(gitCwd);
                const top = topOf(gitCwd);
                if (top && ABORTS[verb].some((n) => fs.existsSync(path.resolve(gitCwd, run(['rev-parse', '--git-path', n]).trim())))) aborted.add(top);
            }
            catch { /* no repo, no operation - nothing changes */ }
            continue;
        }
        if (!verb || !LOSS_VERBS.has(verb)) continue; // `git add`, `git status`, `git log`: nothing to lose, no git spawned
        if (!budget.judge()) { overCap.push(call); continue; }
        const gitCwd = read.callDir(call);
        // argv, never a shell string: the pathspec used to be single-quoted into an execSync line, and on
        // win32 that line runs through cmd.exe, where a single quote is a literal character - git was
        // asked about a file named 'seed.txt' with the quotes, found it clean, and `git restore <dirty
        // file>` passed on every Windows install (measured: the release CI's windows job). stdio: git's
        // own stderr is CAPTURED - inherited, a non-repo path printed `fatal: not a git repository` to the
        // user on a call this gate then PASSED. LC_ALL=C: the dry runs are read by their English words.
        const run = gitIn(gitCwd);
        /** @param {string} w */
        const isRev = (w) =>
        {
            if (!w || w.startsWith('-')) return false;
            try { run(['rev-parse', '--verify', '--quiet', `${w}^{tree}`]); return true; }
            catch { return false; }
        };
        const plan = gitPlan(verb, argvOf(call), isRev);
        if (!plan) continue;
        // A git that cannot answer (not a repo, git absent) is no loss - never block on our own failure.
        try { losses.push(...readLoss(plan, run, aborted.size > 0 && aborted.has(topOf(gitCwd))).map((l) => ({ ...l, cwd: gitCwd }))); }
        catch { /* nothing read, nothing claimed */ }
    }
    // Past the cap each call is still read as one whole-tree discard where it runs - and now ALSO by its own plan when
    // that is no tree plan: the whole-tree read counts no untracked file and reads no stash, so 48
    // judged calls then `git clean -fd` or `git stash clear` passed (audit 2026-10-08, replayed). A plan is read from the
    // argv alone (no rev lookup - a checkout's word is a path, judged as the whole tree anyway), once per directory and
    // kind, at most OVER_CAP_READS of them; past that the rest is a loss nobody read, never let through.
    const OVER_CAP_READS = 16;
    /** @param {string} why */
    const unread = (why) => losses.push({ kind: 'tree', rows: [why], named: false });
    /** @param {Plan} plan @param {string} gitCwd @param {Set<string>} seen */
    const overCapRead = (plan, gitCwd, seen) =>
    {
        const key = `${gitCwd}|${plan.kind}|${plan.kind === 'tree' ? '' : JSON.stringify(plan)}`;
        if (seen.has(key)) return;
        seen.add(key);
        if (seen.size > OVER_CAP_READS) { if (seen.size === OVER_CAP_READS + 1) unread(`more distinct git calls than the guard reads (${OVER_CAP_READS}) - not judged`); return; }
        try { losses.push(...readLoss(plan, gitIn(gitCwd))); }
        catch { /* nothing read, nothing claimed */ }
    };
    /** @type {Set<string>} */
    const seenOverCap = new Set();
    for (const call of overCap)
    {
        const gitCwd = read.callDir(call);
        overCapRead({ kind: 'tree', paths: [], target: undefined }, gitCwd, seenOverCap);
        let own = null;
        try { own = gitPlan(/** @type {string} */ (call.sub), argvOf(call), () => false); } catch { own = null; }
        if (own && own.kind !== 'tree') overCapRead(own, gitCwd, seenOverCap);
    }
    // Text the reader could not read (an alias git cannot answer, a subcommand xargs supplies, text past the scan budget
    // that names git) is judged as a whole-tree discard where the shell runs, as the scan budget promises
    // (hook-prelude.mts SCAN_LIMITS: 'never let through') - it passed unjudged before (audit 2026-10-08).
    if (read.unreadAt >= 0)
    {
        const gitCwd = path.resolve(payload.cwd || root);
        overCapRead({ kind: 'tree', paths: [], target: undefined }, gitCwd, seenOverCap);
    }

    // ONE block for the whole command: the losses grouped by what they destroy, every row named.
    /** @type {Map<string, Group>} */
    const groups = new Map();
    for (const l of losses)
    {
        if (!l.rows.length) continue;
        const g = groups.get(l.kind) || { kind: l.kind, rows: [], named: true };
        for (const r of l.rows) if (!g.rows.includes(r)) g.rows.push(r);
        g.named = g.named && Boolean(l.named);
        groups.set(l.kind, g);
    }
    // One discard or stash call alone, read whole: a ref the same command moves first is not the ref judged (review F4).
    // A loop or xargs runs one call many times (re-review N4).
    const single = overCap.length === 0 && read.unreadAt < 0 && !LOOPED_RE.test(read.command || rawCommand)
        && read.calls.filter((c) => c.sub && (LOSS_VERBS.has(c.sub) || c.sub === 'stash') && !stashRead(c)).length === 1;
    if (groups.size && !discardConsented(payload, [...groups.values()], losses, gitIn, single))
    {
        const kinds = [...groups.values()];
        /** @param {number} n */
        const entries = (n) => `entr${n === 1 ? 'y' : 'ies'}`;
        /** @param {Group} g */
        const head = (g) => (g.kind === 'stash'
            ? `this destroys ${g.rows.length} stash ${entries(g.rows.length)}: 'drop' deletes the stash ${entries(g.rows.length)}, and ${g.rows.length === 1 ? 'its' : 'their'} changes are gone.\nA dropped stash leaves no reflog entry to recover it from.`
            : `this discards uncommitted work in ${g.rows.length} file(s) under ${g.named ? 'the path(s) this command names' : 'the working tree'}, and there is\nno reflog for a working tree - once it is gone it is gone.`);
        const body = kinds.map((g, k) => `${k ? 'And ' : 'Blocked: '}${head(g)}\n` +
            g.rows.slice(0, 10).map((r) => `  ${r}`).join('\n') +
            (g.rows.length > 10 ? `\n  ... and ${g.rows.length - 10} more` : '')).join('\n');
        const one = kinds.length === 1 ? /** @type {Group} */ (kinds[0]).kind : '';
        const keep = one === 'stash' ? 'Keep the stash instead: leave it, or `git stash apply` it first.'
            : one === 'tree' ? 'Keep the work instead: `git stash -u`, or commit it.'
                : 'Keep it all instead: run none of it; `git stash -u` or commit the work first.';
        const narrow = one === 'stash' ? 'Narrow it: drop ONE named entry instead of every one.\n'
            : groups.has('tree') ? 'Narrow it: name the ONE file to revert instead of the whole tree.\n' : '';
        blockCall(payload, 'critical', withWipe(
            body +
            `\nA house rule enforced here, no prose copy to consult - same class as the recursive-rm gate in this file.` +
            `\n${keep}\n` + narrow +
            `Reverting these files with Edit or Write instead is the same discard. A line this session added itself - a debug\n` +
            `probe, a temporary log - is not that work: take out only those lines with Edit and leave the rest.\n`));
    }

    // PowerShell carries no `sh -c` script, and its Windows roots (`C:\`) must reach the target test as written - with
    // every backslash read as the path separator it is there (its escape is the backtick): `.\`, `.\*` and `..\` kept
    // the backslash and named no catastrophic target, so `Remove-Item -Recurse -Force .\` passed (audit 2026-10-08).
    const wipe = wipeReason();
    if (!wipe)
    {
        process.exit(0);
    }
    if (wipe.detail) global.BLOCK_DETAIL = wipe.detail;

    blockCall(payload, 'critical', wipe.text);
}

main();
