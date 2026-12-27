// The recursive deletes of one command, and the target the ask names: read from the text segment by segment, and from the
// parsed command with its variables and its own `cd`.
import { reader } from './guard-catastrophic-rm-base.mts';
import { COMPUTED_WORD_RE, LISTERS, LIST_ITEM_RE, OPENING_SENTENCE_END, OWN_REMOVE_RE, REMOVE_VERBS, TARGET_NAME_MAX, VALUE_PARAMS, WHOLE_WORD_RE } from './guard-catastrophic-rm-constants.mts';
import { findWipes } from './guard-catastrophic-rm-find.mts';
import { isCatastrophic, isTopLevelDir, targetWipes, wipes } from './guard-catastrophic-rm-paths.mts';
import { cutsQuotes, definesCommands, splitOutsideMessages, substitutionBodies } from './guard-catastrophic-rm-spans.mts';
import type { GitRead } from './guard-catastrophic-rm-types.mts';

// A recursive flag: --recursive (GNU takes any prefix of it), a short cluster of rm's own letters containing r/R (-r, -R,
// -rf, -fr, -Rf, -rfv, and BSD's -rfP, -rfx, -rfW), or PowerShell's -Recurse and its prefixes. --force alone never recurses - and
// PowerShell's -Force is one word, not a cluster: read as letters it carried an r, so `rm -Force *`
// was judged a recursive wipe.
function hasRecursive(args: string[]): boolean
{
    return args.some(t => /^--r[a-z]*$/.test(t) || (/^-[fiIrRdvPWx]+$/.test(t) && /[rR]/.test(t))
        || /^-rec(?:u(?:r(?:se?)?)?)?(?::\$true)?$/i.test(t));
}

// A segment's command word and its arguments, past leading env-assignments and benign prefixes, so the
// verb must be the segment's COMMAND, not an argument to another program (no false positive on
// `echo rm -rf /` or a commit msg). `whole`: no cut fell inside a quote, so a delete's quoted text is one word (`rm -rf "a / b"`).
function commandOf(seg: string, whole: boolean = false): { cmd: string, args: string[] }
{
    const written = whole && /["']/.test(seg) && OWN_REMOVE_RE.test(seg) && !COMPUTED_WORD_RE.test(seg) ? seg.match(WHOLE_WORD_RE) : null;
    const tokens: string[] = written ?? seg.trim().split(/\s+/).filter(Boolean);
    // past a body's keyword, a group's opener, assignments and shell-writes.mts's one wrapper list (it tidies `tokens` in place)
    const i = reader().commandIndex(tokens);
    return { cmd: tokens[i] || '', args: tokens.slice(i + 1) };
}

// PowerShell reads `a, b` and `a,b` as one argument of two items: the words a comma joins are put together, then split.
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

// True if any segment is a recursive rm naming a catastrophic target, or naming
// several top-level system dirs at once - or a find or a piped listing that deletes the same.
export function isCatastrophicRm(command: string, powershell: boolean = false): boolean
{
    // a command substitution is a script of its own, judged with its own `cd`, whether or not a quote holds it
    if (/\$\(|[<>]\(|`/.test(command) && substitutionBodies(command, powershell).some((body) => isCatastrophicRm(body, powershell))) return true;
    // Split a compound command (`a && rm -rf / ; b`) into segments so each delete is inspected on its own;
    // the separators are kept (odd indexes) so a pipe can hand its listing to the remove after it.
    // Best-effort: a target the shell computes falls through to allow.
    const parts = splitOutsideMessages(reader().groupsAsCuts(command), powershell || !definesCommands(command)); // a subshell or group's parens are cuts
    const whole = !cutsQuotes(command);
    for (let k = 0; k < parts.length; k += 2)
    {
        let { cmd, args } = commandOf(parts[k] as string, whole);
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
                // a listing goes through a link, so each target is its content
                if (wipes(targets.length ? targets.map((t) => `${t}/`) : ['.'])) return true;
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
// pass). A whole-dir glob (`.git/*`, `~/*`) is its directory.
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
// The target a blocked delete names, for the prompt's first sentence: the resolved path of a parsed rm; else the first
// catastrophic operand of an rm or find segment as written; else the command's own opening, so the prompt never names nothing.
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
// before a sentence end that has more text after it (the prompt would end the sentence there).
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
