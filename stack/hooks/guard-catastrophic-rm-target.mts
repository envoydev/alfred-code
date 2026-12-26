import fs from 'fs';
import os from 'os';
import path from 'path';
import type { GitRead, Payload } from './guard-catastrophic-rm-types.mts';
import { reader } from './guard-catastrophic-rm-base.mts';


// A recursive flag: --recursive (GNU takes any prefix of it), a short cluster of rm's own letters containing r/R (-r, -R,
// -rf, -fr, -Rf, -rfv, and BSD's -rfP, -rfx, -rfW), or PowerShell's -Recurse and its prefixes. --force alone never recurses - and
// PowerShell's -Force is one word, not a cluster: read as letters it carried an r, so `rm -Force *`
// was judged a recursive wipe.
function hasRecursive(args: string[]): boolean
{
    return args.some(t => /^--r[a-z]*$/.test(t) || (/^-[fiIrRdvPWx]+$/.test(t) && /[rR]/.test(t))
        || /^-rec(?:u(?:r(?:se?)?)?)?(?::\$true)?$/i.test(t));
}

// The command words that delete: rm, and the PowerShell cmdlet with its aliases.
const REMOVE_VERBS = new Set(['rm', 'remove-item', 'ri', 'del', 'erase', 'rd', 'rmdir']);
// PowerShell parameters whose VALUE is a pattern or a name, never a target: `-Include *` narrows the
// delete to what matches under the path, so the `*` is not the cwd.
const VALUE_PARAMS = /^-(?:filter|include|exclude|credential|stream)$/i;

// Strip one layer of surrounding quotes.
function unquote(tok: string): string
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
function cleanTarget(tok: string): string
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
    const out: string[] = [];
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
const ANCHORS: { cwd: string, dirs: string[], holds: string[] } = { cwd: '', dirs: [], holds: [] };
function isAnchorPath(t: string): boolean
{
    // Only a LEADING tilde expands; one inside a segment is a name (Windows CI's 8.3 temp path `RUNNER~1`).
    if (!ANCHORS.dirs.length || /[$*?[{`]/.test(t) || t.startsWith('~') || !t) return false;
    let abs = path.resolve(ANCHORS.cwd || process.cwd(), t.replace(/\/\*$/, ''));
    try { abs = fs.realpathSync.native(abs); } catch { /* a path that does not exist yet is judged as written */ }
    const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);
    const a = fold(abs);
    const inside = (outer: string, inner: string) => inner === outer || inner.startsWith(outer.endsWith(path.sep) ? outer : outer + path.sep);
    return ANCHORS.dirs.some((d) => fold(d) === a) || ANCHORS.holds.some((d) => inside(a, fold(d)));
}
export function setAnchors(payload: Payload)
{
    const real = (p: string) => { try { return fs.realpathSync.native(p); } catch { return p ? path.resolve(p) : ''; } };
    const cwd = typeof payload.cwd === 'string' && payload.cwd ? real(payload.cwd) : '';
    const home = real(os.homedir());
    const project = process.env.CLAUDE_PROJECT_DIR ? real(process.env.CLAUDE_PROJECT_DIR) : '';
    ANCHORS.cwd = cwd;
    ANCHORS.dirs = [home, project, cwd].filter(Boolean);
    ANCHORS.holds = [home, project].filter(Boolean);
}

// Catastrophic, unrecoverable single targets: root, home, or a bare whole-dir glob.
export function isCatastrophic(tok: string): boolean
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
        || /^(?:(?:~|\.\.|\$HOME|\$\{HOME\}|\$PWD|\$\{PWD\})\/)?(?:\*\*|\.\*)$/.test(t) // `.*` holds .git, and `**` is `*`
        || t === '.git' || (t.endsWith('/.git') && !t.includes('$'));                 // the commits, stashes and reflog; a variable path is not judged
}

// A single-segment absolute path ('/usr', '/etc', '/var') - non-catastrophic alone, but
// a recursive rm naming TWO OR MORE of them is a system wipe each arg dodges individually.
function isTopLevelDir(tok: string): boolean
{
    return /^\/[^/]+$/.test(cleanTarget(tok));
}

// The targets a delete names are catastrophic: one unrecoverable target, or several top-level dirs.
const wipes = (paths: string[]): boolean => paths.some(isCatastrophic) || paths.filter(isTopLevelDir).length >= 2;

// A segment's command word and its arguments, past leading env-assignments and benign prefixes, so the
// verb must be the segment's COMMAND, not an argument to another program (no false positive on
// `echo rm -rf /` or a commit msg).
function commandOf(seg: string): { cmd: string, args: string[] }
{
    const tokens = seg.trim().split(/\s+/).filter(Boolean);
    // past a body's keyword, a group's opener, assignments and shell-writes.mts's one wrapper list (it tidies `tokens` in place)
    const i = reader().commandIndex(tokens);
    return { cmd: tokens[i] || '', args: tokens.slice(i + 1) };
}

// PowerShell reads `a, b` and `a,b` as one argument of two items: the words a comma joins are put together, then split.
const LIST_ITEM_RE = /(?:"[^"]*"|'[^']*'|[^,])+/g;
function commaJoined(args: string[]): string[]
{
    const out: string[] = [];
    for (const arg of args)
    {
        const last = out.at(-1);
        if (last !== undefined && (last.endsWith(',') || arg.startsWith(','))) out[out.length - 1] = last + arg;
        else out.push(arg);
    }
    return out;
}
// The path arguments of a delete or a listing: not a flag, not a pattern parameter's value. PowerShell's list items are
// judged beside the words as they stand, so reading the list only ever adds a path.
const namedPaths = (words: string[]): string[] => words.filter((a, k) => !a.startsWith('-') && !(k > 0 && VALUE_PARAMS.test(words[k - 1] as string)));
function pathArgs(args: string[], powershell: boolean = false): string[]
{
    const paths = namedPaths(args);
    return powershell ? [...paths, ...namedPaths(commaJoined(args)).flatMap((a) => a.match(LIST_ITEM_RE) ?? [])] : paths;
}

// find's own leading options, before the start points (`-D` takes a value; -E, -X, -s and a cluster with -d or -x are BSD's;
// a lone -d or -x is left to the filters below, which ask).
const FIND_LEAD = /^-(?:(?![dx]$)[EHLPXdsx]+|O\d*)$/;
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
function findItems(args: string[], i: number): string[]
{
    const items: string[] = [];
    for (; i < args.length; i++)
    {
        const t = (args[i] as string);
        const bare = unquote(t);
        if (bare === '(' || bare === '\\(') items.push('(');
        else if (bare === ')' || bare === '\\)') items.push(')');
        else if (t === '-o' || t === '-or' || t === ',') items.push('or');
        else if (t === '-delete') items.push('delete');
        else if (FIND_EXEC.has(t))
        {
            items.push(path.basename(unquote(args[i + 1] || '')) === 'rm' ? 'delete' : 'wide');
            while (i + 1 < args.length && !FIND_EXEC_END.has(args[i + 1] as string)) i++;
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
function judgeFind(items: string[], lo: number, hi: number, narrowedIn: boolean): { wipe: boolean, narrows: boolean }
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
function findWipes(args: string[]): boolean
{
    let i = 0;
    while (i < args.length && (FIND_LEAD.test(args[i] as string) || args[i] === '-D'))
    {
        i += args[i] === '-D' ? 2 : 1;
    }
    const starts: string[] = [];
    while (i < args.length && !/^(?:-|\\?[()!])/.test(unquote(args[i] as string))) starts.push(args[i++] as string);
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

// A commit message is data: git never runs it. The text before a quoted span ends in a `git commit`-like call's message flag (`-m`, `-am`, `--message=`),
// so the span is that message. A span of any other command is shell for this guard - a script a wrapper runs (`ssh host "cd /; rm -rf /"`, `docker exec c sh -c
// "..."`, `su -c`, `powershell -Command`) keeps being split at its separators, as it always was.
const MESSAGE_SPAN_PREFIX = /^\s*(?:[A-Za-z_]\w*=\S*\s+)*(?:\S*\/)?git\s+(?:-C\s+\S+\s+)*(?:commit|tag|merge|revert|cherry-pick|notes\s+(?:add|append))\b[\s\S]*?\s(?:-[A-Za-z]*m\s*|--message(?:=|\s+))$/;
// Split at the shell's separators (`;`, `|`, `&`, `&&`, `||`, a newline), kept at the odd indexes, except the ones inside a commit message: a message saying
// `a; rm -rf ..` is text, not a second command. Every other separator splits, quoted or not.
function splitOutsideMessages(text: string): string[]
{
    const spans = reader().quotedSpans(text);
    const spanAt = (i: number): [number, number] | undefined => spans.find(([from, to]) => from < i && i < to);
    const isMessage = new Map<number, boolean>();
    const parts: string[] = [];
    let last = 0;
    for (const m of text.matchAll(/[;|&]{1,2}|\n/g))
    {
        const span = spanAt(m.index);
        if (span)
        {
            if (!isMessage.has(span[0])) isMessage.set(span[0], MESSAGE_SPAN_PREFIX.test(text.slice(last, span[0])));
            if (isMessage.get(span[0])) continue;
        }
        parts.push(text.slice(last, m.index), m[0]);
        last = m.index + m[0].length;
    }
    parts.push(text.slice(last));
    return parts;
}

// The bodies of the command substitutions in a command - `$( ... )`, `<( ... )`, `>( ... )` and backticks, inside double quotes or outside any - each a script of
// its own with its own `cd`. A single-quoted opening, an escaped one, a `$((` arithmetic opening and a `<(` inside double quotes run nothing and give none. A body
// ends at its own closing parenthesis: one inside quotes or inside a nested substitution does not end it. The scan moves past a body once it has it, so a nested
// body is found when its parent is judged, so the work is linear per level and quadratic in the nesting depth (the dispatcher's 256-level limit bounds it). In PowerShell a backtick is an escape, never a substitution (`$( )` still is one).
function substitutionBodies(text: string, powershell: boolean): string[]
{
    const bodies: string[] = [];
    let single = false;
    let double = false;
    for (let i = 0; i < text.length; i++)
    {
        const c = text[i];
        if (c === '\\' && !single) { i++; continue; }
        if (c === "'" && !double) { single = !single; continue; }
        if (c === '"' && !single) { double = !double; continue; }
        if (single) continue;
        const open = c === '$' ? text[i + 1] === '(' && text[i + 2] !== '(' : !double && !powershell && (c === '<' || c === '>') && text[i + 1] === '(';
        if (open)
        {
            const end = bodyEnd(text, i + 2, powershell);
            bodies.push(text.slice(i + 2, end));
            i = end;
            continue;
        }
        if (c === '`' && !powershell)
        {
            const end = backtickEnd(text, i + 1);
            bodies.push(text.slice(i + 1, end));
            i = end;
        }
    }
    return bodies;
}
const backtickEnd = (text: string, from: number): number =>
{
    let j = from;
    for (; j < text.length && text[j] !== '`'; j++) if (text[j] === '\\') j++;
    return Math.min(j, text.length);
};
// The index of the parenthesis that closes a body opened before `from` (the text length for an unclosed one), reading its quotes and its nested groups.
function bodyEnd(text: string, from: number, powershell: boolean): number
{
    let depth = 0;
    for (let j = from; j < text.length; j++)
    {
        const c = text[j];
        if (c === '\\') { j++; continue; }
        if (c === "'") { const close = text.indexOf("'", j + 1); if (close < 0) continue; j = close; continue; } // a quote that never closes (an apostrophe in a comment, `$'it\'s'`) is a plain character
        if (c === '"') { j = quoteEnd(text, j + 1, powershell); continue; }
        if (c === '`' && !powershell) { j = backtickEnd(text, j + 1); continue; }
        if (c === '(') depth++;
        else if (c === ')') { if (depth === 0) return j; depth--; }
    }
    return text.length;
}
// The index of the double quote that closes a string opened before `from`; a substitution inside it has its own quotes and parentheses.
function quoteEnd(text: string, from: number, powershell: boolean): number
{
    for (let j = from; j < text.length; j++)
    {
        const c = text[j];
        if (c === '\\') { j++; continue; }
        if (c === '"') return j;
        if (c === '$' && text[j + 1] === '(') { j = bodyEnd(text, j + 2, powershell); continue; }
        if (c === '`' && !powershell) j = backtickEnd(text, j + 1);
    }
    return text.length;
}

// True if any segment is a recursive rm naming a catastrophic target, or naming
// several top-level system dirs at once - or a find or a piped listing that deletes the same.
export function isCatastrophicRm(command: string, powershell: boolean = false): boolean
{
    // a command substitution is a script of its own, judged with its own `cd`, whether or not a quote holds it
    if (/\$\(|[<>]\(|`/.test(command) && substitutionBodies(command, powershell).some((body) => isCatastrophicRm(body, powershell))) return true;
    // Split a compound command (`a && rm -rf / ; b`) into segments so each delete is inspected on its own;
    // the separators are kept (odd indexes) so a pipe can hand its listing to the remove after it.
    // Best-effort: a target the shell computes falls through to allow.
    const parts = splitOutsideMessages(reader().groupsAsCuts(command)); // a subshell or group's parens are cuts
    for (let k = 0; k < parts.length; k += 2)
    {
        let { cmd, args } = commandOf(parts[k] as string);
        let verb = cmd.toLowerCase();
        // `cmd /c <command>` (Git Bash spells it `//c`) runs its command: read it as a wrapper (audit 2026-10-20 H6:
        // `cmd /c rd /s /q C:\` passed). A quoted command line is read as the command.
        if (/^(?:.*[\\/])?cmd(?:\.exe)?$/i.test(cmd))
        {
            const at = args.findIndex((a) => /^\/\/?[ck]$/i.test(a));
            if (at < 0) continue;
            if (isCatastrophicRm(args.slice(at + 1).join(' ').replace(/^"([\s\S]*)"$/, '$1'), powershell)) return true;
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

        const paths = pathArgs(args, powershell);
        if (!paths.length && k >= 2 && parts[k - 1] === '|')
        {
            const lister = commandOf(parts[k - 2] as string);
            if (LISTERS.has(lister.cmd.toLowerCase()) && (hasRecursive(args) || hasRecursive(lister.args))
                && !lister.args.some((a) => VALUE_PARAMS.test(a)))
            {
                const targets = pathArgs(lister.args, powershell);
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
function underGit(abs: string): boolean
{
    const fold = (s: string) => (process.platform === 'darwin' || process.platform === 'win32' ? s.toLowerCase() : s);
    const parts = abs.split(path.sep);
    for (let i = 1; i < parts.length; i++)
    {
        if (fold(parts[i] as string) !== '.git') continue;
        let st: import('fs').Stats | null = null;
        try { st = fs.statSync(parts.slice(0, i + 1).join(path.sep)); } catch { return false; }
        const rest = parts.slice(i + 1).join('/');
        if (!rest) return true;
        return st.isDirectory() && !GIT_TRANSIENT.test(rest) && !GIT_REGENERABLE.test(rest);
    }
    return false;
}
export function targetWipes(t: string, dir: string | null | undefined): string | false
{
    if (!t || /[$`]/.test(t)) return false;
    let p = String(t).replace(/[\\/]+\*$/, '');
    if (/[*?[\]{]/.test(p)) return false;
    p = reader().nativePath(p);
    if (!path.isAbsolute(p) && !dir) return false;
    const abs = path.resolve(dir || path.sep, p || '.');
    return isAnchorPath(abs) || underGit(abs) ? abs : false;
}
export function parsedWipe(read: GitRead | null | undefined): string | false
{
    if (!read || !read.parsed || !read.vars) return false;
    // the second readings of a command with a function are judged too: each can only add a doubt
    for (const { parsed, vars } of [{ parsed: read.parsed, vars: read.vars }, ...(read.others || [])])
    {
        for (const cmd of parsed.cmds)
        {
            for (const c of cmd.cands)
            {
                if (c.name !== 'rm' || !hasRecursive(c.argv)) continue;
                let options = true;
                for (let i = 0; i < c.argv.length; i++)
                {
                    const w = (c.argv[i] as string);
                    if (options && w === '--') { options = false; continue; }
                    if (options && w.startsWith('-') && w !== '-') continue;
                    const at = (c.args[i] as { s: number }).s;
                    // a body's `$1` / `$@` is each word its calls hand over, judged where the call stands
                    const held = reader().callWords(parsed, w, at);
                    if (held && held.cut) return 'more of what a function is handed than the guard reads';
                    for (const word of [{ raw: w, at }, ...(held ? held.words : [])])
                    {
                        const hit = targetWipes(vars.expand(word.raw, word.at), vars.pwdAt(word.at));
                        if (hit) return hit;
                    }
                }
            }
        }
    }
    return false;
}

// The target a blocked delete names, for the prompt's first sentence (guards ask, spec G4: the user sees what is at risk).
// The resolved path of a parsed rm; else the first catastrophic operand of an rm or find segment as written; else the
// command's own opening, cut at 80 characters, so the prompt never names nothing.
const TARGET_NAME_MAX = 80;
export function wipeTargetOf(parsed: string | false, command: string): string
{
    if (typeof parsed === 'string' && parsed) return parsed;
    const parts = reader().groupsAsCuts(command).split(/([;|&]{1,2}|\n)/);
    for (let k = 0; k < parts.length; k += 2)
    {
        const { cmd, args } = commandOf(parts[k] as string);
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
export function commandOpening(command: unknown): string
{
    const line = String(command || '').trim().replace(/\s+/g, ' ').replace(/`/g, "'");
    const stop = OPENING_SENTENCE_END.exec(line);
    const text = stop ? `${line.slice(0, stop.index).trimEnd()}...` : line;
    return text.length > TARGET_NAME_MAX ? `${text.slice(0, TARGET_NAME_MAX - 3).trimEnd()}...` : text;
}

// The safe route out of a submodule, for a denial whose target is its repository under `.git/modules/` (final review
// 2026-10-30, FB): that repository holds the submodule's own unpushed commits, so it goes last, by the user's hand.
export function submoduleRoute(target: unknown): string
{
    const m = typeof target === 'string' ? /[\\/]\.git[\\/]modules[\\/](.+)$/i.exec(target) : null;
    if (!m) return '';
    const dir = (m[1] as string).replace(/\\/g, '/');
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
