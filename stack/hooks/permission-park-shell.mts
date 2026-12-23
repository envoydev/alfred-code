// The permission-park shell allow list: which shell calls the hook answers while the user is away. Pure: the files a
// call names are judged through the facts. Every doubt parks: a command the reader cannot place in a class, a word it
// cannot read, a wrapper, a redirect and a substitution are all off the list.
import path from 'node:path';
import { blankHeredocs, commandWords, heredocsOf, type CommandWord } from './shell-writes.mts';
import {
    COMMAND_MAX, FIND_BAD_FLAGS, GIT_READS, GLOB_CHARS, HELPERS, LINE_JOIN, NAME_PREFIX_OK, NODE_TEST_FLAG, NODE_TEST_NAME_FLAG,
    NODE_TEST_REPORTER_FLAG, OUTWARD_RE, PATHS_FLAG, PLAN_FLAG, PREFIX_ASSIGN, QUOTED_SPAN, READ_VERBS, RECEIPT_TAIL, DIFF_FLAGS, GREP_FLAGS, RG_FLAGS, SCRIPT_NAMES, SCRIPT_PREFIXES,
    SHELL_BAD_CHARS, SKILLS_UNDER_ROOT, TEE_WORD, EXIT_STATUS, NULL_REDIRECT, COMMAND_SPLIT, DELETE_PART, OPERAND, UNREADABLE_PATH,
} from './permission-park-constants.mts';
import { badGitFlag, wipName } from './permission-park-git.mts';
import { below, FOLD_DEFAULT, partsOf, readTargetOk, within } from './permission-park-paths.mts';
import type { FlagSpec, ParkFacts } from './permission-park-types.mts';

// One command of the call: its name as the reader gives it (no folder, lower case), its name as written, and its words.
interface Call
{
    name: string;
    rawName: string;
    argv: string[];
    raw: string[];
}

const hasOwn = (o: object, k: string): boolean => Object.prototype.hasOwnProperty.call(o, k);

// Whether a package script may run unattended: a build, test or lint name, present, and no body of it, its `pre` or its
// `post` names an outward word.
export function scriptAllowed(name: string, scripts: Record<string, string> | null): boolean
{
    try
    {
        if (!scripts || typeof name !== 'string' || !name) return false;
        const prefixed = SCRIPT_PREFIXES.some((p) => name.startsWith(p) && name.length > p.length);
        if (!SCRIPT_NAMES.includes(name) && !prefixed) return false;
        if (!hasOwn(scripts, name) || typeof scripts[name] !== 'string') return false;
        for (const key of [name, `pre${name}`, `post${name}`])
        {
            if (!hasOwn(scripts, key)) continue;
            const body = scripts[key];
            if (typeof body !== 'string' || OUTWARD_RE.test(body)) return false;
        }
        return true;
    }
    catch { return false; }
}

const unquoted = (raw: string): string => raw.replace(QUOTED_SPAN, '');

// One path word: inside the root and a readable file, as the word and as the part after its last colon (`HEAD:file`).
function pathWordOk(value: string, f: ParkFacts, fold: boolean): boolean
{
    const parts = [value];
    const colon = value.lastIndexOf(':');
    if (colon >= 0) parts.push(value.slice(colon + 1));
    return parts.every((p) => !p || readTargetOk(path.resolve(f.cwd, p), f, fold));
}

// The words after the command name: a flag word holds no path mark, an `--opt=value` value is a read target, and every
// operand is a read target that no tilde and no unquoted glob widens. `strictGlob` also refuses a quoted glob (a git pathspec).
function operandsOk(argv: string[], raw: string[], f: ParkFacts, fold: boolean, strictGlob = false): boolean
{
    let ended = false;
    for (let i = 0; i < argv.length; i++)
    {
        const value = argv[i] as string;
        const text = raw[i] as string;
        if (!ended && value === '--') { ended = true; continue; }
        if (!ended && value.length > 1 && value.startsWith('-'))
        {
            if (/[\\/~]/.test(value)) return false;
            const eq = value.indexOf('=');
            if (eq < 0 && !value.startsWith('--') && value.includes('.')) return false;
            if (eq >= 0 && value.slice(eq + 1) && !pathWordOk(value.slice(eq + 1), f, fold)) return false;
            continue;
        }
        if (text.startsWith('~') || GLOB_CHARS.test(unquoted(text)) || (strictGlob && GLOB_CHARS.test(value))) return false;
        if (!pathWordOk(value, f, fold)) return false;
    }
    return true;
}

const flagWords = (argv: string[]): string[] => argv.slice(0, argv.includes('--') ? argv.indexOf('--') : argv.length).filter((a) => a.length > 1 && a.startsWith('-'));

// A verb's flags by an allow list (FlagSpec): an exact long flag, a cluster of the listed letters, or a listed flag with its
// value as the next word. A flag in any other spelling parks, an abbreviation and a digit in a cluster included.
function flagsOk(argv: string[], spec: FlagSpec): boolean
{
    for (let i = 0; i < argv.length; i++)
    {
        const a = argv[i] as string;
        if (a === '--') return true;
        if (a.length < 2 || !a.startsWith('-')) continue;
        if (spec.long.includes(a) || spec.cluster.test(a)) continue;
        const value = hasOwn(spec.values, a) ? spec.values[a] : undefined;
        if (value) { if (!value.test(argv[++i] ?? '')) return false; continue; }
        return false;
    }
    return true;
}

// Whether no word that is no flag names a folder (the facts say which): a search or a compare of a folder walks it.
function noFolder(argv: string[], f: ParkFacts): boolean
{
    let ended = false;
    for (const a of argv)
    {
        if (!ended && a === '--') { ended = true; continue; }
        if (!ended && a.length > 1 && a.startsWith('-')) continue;
        if (a === '') continue;
        if (typeof f.isDir !== 'function' || f.isDir(path.resolve(f.cwd, a)) !== false) return false;
    }
    return true;
}

// Whether no word that is no flag names a folder with a dot part (`.claude`, `.alfred`): rg skips hidden names it finds in a
// walk, but searches in full a folder it is handed, settings and secrets files included.
function noHiddenFolder(argv: string[], f: ParkFacts, fold: boolean): boolean
{
    let ended = false;
    for (const a of argv)
    {
        if (!ended && a === '--') { ended = true; continue; }
        if (!ended && a.length > 1 && a.startsWith('-')) continue;
        if (a === '') continue;
        const abs = path.resolve(f.cwd, a);
        if (typeof f.isDir !== 'function' || f.isDir(abs) !== false)
        {
            const hidden = [abs, f.real(abs)].some((p) => (below(f.root, p, fold) ?? []).some((part) => part.startsWith('.')));
            if (typeof f.isDir !== 'function' || hidden) return false;
        }
    }
    return true;
}

// ls, cat, head, tail, wc, find: names or a file's own text, with the flags that run a command refused. grep and diff
// read files only: their flags are an allow list and no operand is a folder. rg walks a folder by its allow list's rules.
function readVerbOk(c: Call, f: ParkFacts, fold: boolean): boolean
{
    if (!READ_VERBS.includes(c.name)) return false;
    if (c.name === 'find' && c.argv.some((a) => FIND_BAD_FLAGS.test(a))) return false;
    if (c.name === 'rg' && !(flagsOk(c.argv, RG_FLAGS) && noHiddenFolder(c.argv, f, fold))) return false;
    if (c.name === 'grep' && !(flagsOk(c.argv, GREP_FLAGS) && noFolder(c.argv, f))) return false;
    if (c.name === 'diff' && !(flagsOk(c.argv, DIFF_FLAGS) && noFolder(c.argv, f))) return false;
    return operandsOk(c.argv, c.raw, f, fold);
}

// What `git add` and `git restore --staged` take: a file path, never a folder, a dot, a flag or a pathspec the shell or git widens.
function addPathOk(value: string, f: ParkFacts, fold: boolean): boolean
{
    if (!value || value.startsWith('-') || /[\\/]$/.test(value) || partsOf(value).every((p) => p === '.' || p === '..')) return false;
    const abs = path.resolve(f.cwd, value);
    if (!readTargetOk(abs, f, fold)) return false;
    return typeof f.isDir === 'function' && f.isDir(abs) === false;
}

// Whether git answers in the working folder: the branch lookup throws where there is no repository.
function inRepo(f: ParkFacts): boolean
{
    try { f.localBranch('HEAD'); return true; }
    catch { return false; }
}

function gitOk(c: Call, f: ParkFacts, fold: boolean): boolean
{
    if (c.name !== 'git') return false;
    const [verb, ...rest] = c.argv;
    const rawRest = c.raw.slice(1);
    if (verb === undefined) return false;
    // A word that opens with a colon is a pathspec with magic (`:(top).env`, `:!x`): git reads it past the name check.
    if (rest.some((a) => a.startsWith(':'))) return false;
    // A backslash is a glob escape to git (`'\\.env'` names `.env`) and a name character to the check: no pathspec holds one.
    if (verb !== 'commit' && rest.some((a) => a.includes('\\'))) return false;
    // Outside a repository `git diff <path> <path>` compares two folders or files with no index: it names the repository first.
    if (verb === 'diff' && !inRepo(f)) return false;
    if (GIT_READS.includes(verb)) return !flagWords(rest).some(badGitFlag) && operandsOk(rest, rawRest, f, fold, true);
    // The commit-did-not-land route: a wip branch made empty is deleted, with the safe flag only, and the paths the run staged are unstaged.
    if (verb === 'branch' && rest[0] === '-d') return rest.length === 2 && wipName(rest[1] as string);
    if (verb === 'restore')
    {
        const paths = rest.slice(2);
        return rest[0] === '--staged' && rest[1] === '--' && paths.length > 0 && operandsOk(rest, rawRest, f, fold, true) && paths.every((p) => addPathOk(p, f, fold));
    }
    if (verb === 'branch') return rest[0] === '--list' && rest.length <= 2 && operandsOk(rest.slice(1), rawRest.slice(1), f, fold) && !(rest[1] ?? '').startsWith('-');
    if (verb === 'stash') return rest.length === 1 && rest[0] === 'list';
    if (verb === 'add')
    {
        const paths = rest.slice(1);
        return rest[0] === '--' && paths.length > 0 && operandsOk(rest, rawRest, f, fold, true) && paths.every((p) => addPathOk(p, f, fold));
    }
    if (verb === 'commit') return rest.length >= 2 && rest.length % 2 === 0 && rest.every((a, i) => (i % 2 === 0 ? a === '-m' : true));
    if (verb === 'switch')
    {
        if (rest.length === 2 && rest[0] === '-c') return wipName(rest[1] as string);
        return rest.length === 1 && !(rest[0] as string).startsWith('-') && f.localBranch(rest[0] as string);
    }
    return false;
}

// Whether the working folder is the project root, since a package script is read from the root's package.json.
const atRoot = (f: ParkFacts, fold: boolean): boolean => below(f.root, f.real(path.resolve(f.cwd)), fold)?.length === 0;

// A package script takes the words after `--` as its own: npm appends them to the script body. Each is judged as `node --test`
// judges its words (testWordsOk), so `npm test -- .env` parks as `node --test .env` does.
function scriptRunOk(c: Call, f: ParkFacts, fold: boolean): boolean
{
    const viaArgs = (a: string[], raw: string[]): boolean => a.length === 0 || (a[0] === '--' && testWordsOk(a.slice(1), raw.slice(1), f, fold));
    if (c.name === 'npm')
    {
        if (c.argv[0] === 'test') return viaArgs(c.argv.slice(1), c.raw.slice(1)) && scriptAllowed('test', f.scripts);
        return c.argv[0] === 'run' && c.argv.length >= 2 && viaArgs(c.argv.slice(2), c.raw.slice(2)) && scriptAllowed(c.argv[1] as string, f.scripts);
    }
    if (c.name === 'pnpm' || c.name === 'yarn')
    {
        const a = c.argv[0] === 'run' ? c.argv.slice(1) : c.argv;
        return a.length === 1 && scriptAllowed(a[0] as string, f.scripts);
    }
    return false;
}

// A test glob node expands itself, quoted or not. It may widen inside a name, never to a dot name: a segment that opens with a
// dot or with a glob character can match `.env`, a brace makes words the check never saw, and a parenthesis opens an extended
// pattern (`@(.alfred)/@(.secrets)`) that names a folder the check never read.
function testGlobOk(value: string): boolean
{
    if (/[{()]/.test(value)) return false;
    if (!GLOB_CHARS.test(value)) return true;
    return partsOf(value).every((seg) => !seg.startsWith('.') && !GLOB_CHARS.test(seg.charAt(0)));
}

// The words a test runner takes: a flag only from the short list (a name pattern, a bare reporter), and each operand a read target
// that no tilde and no glob reaching a dot name widens.
function testWordsOk(argv: string[], raw: string[], f: ParkFacts, fold: boolean): boolean
{
    return argv.every((a, i) =>
    {
        if (a.startsWith('-')) return a.startsWith(NODE_TEST_NAME_FLAG) || NODE_TEST_REPORTER_FLAG.test(a);
        const text = raw[i] as string;
        return !text.startsWith('~') && testGlobOk(a) && pathWordOk(a, f, fold);
    });
}

function nodeTestOk(c: Call, f: ParkFacts, fold: boolean): boolean
{
    if (c.name !== 'node' || c.argv[0] !== NODE_TEST_FLAG) return false;
    return testWordsOk(c.argv.slice(1), c.raw.slice(1), f, fold);
}

// The places a helper call names with `--plan <path>` and `--paths <path>...`: each must be inside the project, since a
// helper writes where it is pointed.
function helperPlacesOk(args: string[], f: ParkFacts, fold: boolean): boolean
{
    const inside = (value: string | undefined): boolean => typeof value === 'string' && value !== '' && !value.startsWith('~')
        && within(f.root, f.real(path.resolve(f.cwd, value)), fold);
    for (let i = 0; i < args.length; i++)
    {
        const a = args[i] as string;
        if (a === PLAN_FLAG) { if (!inside(args[i + 1])) return false; }
        else if (a.startsWith(`${PLAN_FLAG}=`)) { if (!inside(a.slice(PLAN_FLAG.length + 1))) return false; }
        else if (a === PATHS_FLAG || a.startsWith(`${PATHS_FLAG}=`))
        {
            const list = a === PATHS_FLAG ? [] as string[] : [a.slice(PATHS_FLAG.length + 1)];
            for (let j = i + 1; j < args.length && !(args[j] as string).startsWith('--'); j++) list.push(args[j] as string);
            if (!list.length || !list.every(inside)) return false;
        }
    }
    return true;
}

// The stack's own helper scripts under the project, and the commit checkpoint's receipt in the project's skills or the account's.
function helperOk(c: Call, f: ParkFacts, fold: boolean): boolean
{
    if (c.name !== 'node') return false;
    const script = c.argv[0];
    if (!script || script.startsWith('-') || !helperPlacesOk(c.argv.slice(1), f, fold)) return false;
    const real = path.resolve(f.real(path.resolve(f.cwd, script)));
    if (HELPERS.some((h) => below(path.join(f.root, h), real, fold)?.length === 0)) return true;
    const tail = partsOf(RECEIPT_TAIL);
    const parts = partsOf(real);
    if (parts.length <= tail.length || !tail.every((t, i) => parts[parts.length - tail.length + i] === t)) return false;
    return within(path.join(f.root, SKILLS_UNDER_ROOT), real, fold) || (Boolean(f.accountSkills) && within(f.accountSkills, real, fold));
}

// A run book entry holds its first word as written, so `./gradlew test` matches `./gradlew test` and never `gradlew test`.
const runBookOk = (c: Call, f: ParkFacts, fold: boolean): boolean => operandsOk(c.argv, c.raw, f, fold) && f.runBook.some((e) => e.length === c.argv.length + 1 && e[0] === c.rawName && c.argv.every((a, i) => e[i + 1] === a));

// Each quoted heredoc's opener and body blanked; null where one is unquoted, since the shell expands its body.
function blanked(command: string): string | null
{
    const docs = heredocsOf(command);
    if (docs.some((d) => !d.quoted)) return null;
    let text = blankHeredocs(command, docs);
    for (const d of docs) text = text.slice(0, d.index) + ' '.repeat(d.openEnd - d.index) + text.slice(d.openEnd);
    return text;
}

// A call the reader places: no wrapper, nothing before the name but a `!`, argv and raw words in step.
function callOf(w: CommandWord, text: string): Call | null
{
    const words = w.cmd.words;
    const slice = (i: number): string => text.slice((words[i] as { s: number; e: number }).s, (words[i] as { s: number; e: number }).e);
    if (w.via !== null) return null;
    const before = words.slice(0, w.cand.at).map((_, i) => slice(i));
    if (before.some((b) => b !== NAME_PREFIX_OK)) return null;
    const raw = words.slice(w.cand.at + 1).map((_, i) => slice(w.cand.at + 1 + i));
    if (raw.length !== w.argv.length) return null;
    return { name: w.name, rawName: slice(w.cand.at), argv: w.argv, raw };
}

// The text with each null redirect and each `$?` token replaced by spaces of its length, so the character test reads the rest.
// A redirect inside a quote stays. The whole text stays where a quote or an escape does not pair up, since the reader cannot place
// its tokens. `$?` is blanked inside a double quote only: there it is part of one word, and the word's shape does not decide the verdict.
export function blankNullRedirects(text: string): string
{
    if (/['"\\]/.test(text.replace(QUOTED_SPAN, ''))) return text;
    const spaces = (match: string, lead: string): string => lead + ' '.repeat(match.length - lead.length);
    // `$?` is blanked only inside a double quote, where it stays part of one word. An unquoted one is a word of its own (`0`, `1`): it keeps its `$` and parks.
    const status = text.replace(QUOTED_SPAN, (span) => (span.startsWith('"') ? span.replace(EXIT_STATUS, spaces) : span));
    // Each quoted character, its marks and escapes included, reads as a letter: no token starts or ends beside one.
    const masked = status.replace(QUOTED_SPAN, (span) => 'x'.repeat(span.length));
    const units = status.split('');
    for (const m of masked.matchAll(NULL_REDIRECT))
        for (let i = (m.index as number) + (m[1] as string).length; i < (m.index as number) + m[0].length; i++) units[i] = ' ';
    return units.join('');
}

function judge(command: string, f: ParkFacts, fold: boolean): boolean
{
    if (typeof command !== 'string' || !command.trim() || command.length > COMMAND_MAX || LINE_JOIN.test(command)) return false;
    const blank = blanked(command);
    const text = blank === null ? null : blankNullRedirects(blank);
    if (text === null || SHELL_BAD_CHARS.test(text) || PREFIX_ASSIGN.test(text) || TEE_WORD.test(text)) return false;
    if (!readTargetOk(path.resolve(f.cwd), f, fold)) return false;
    const words = commandWords(text);
    if (!words.length) return false;
    for (const w of words)
    {
        const call = callOf(w, text);
        if (!call) return false;
        // Every class but the run book wants a bare name: `./npm` and `/tmp/git` are files the project holds, not the programs.
        const bare = call.rawName === call.name;
        const ok = runBookOk(call, f, fold) || (bare && (readVerbOk(call, f, fold) || gitOk(call, f, fold) || (atRoot(f, fold) && scriptRunOk(call, f, fold)) || nodeTestOk(call, f, fold) || helperOk(call, f, fold)));
        if (!ok) return false;
    }
    return true;
}

// True for a call of several parts where each part off the list deletes a folder of the session's own scratchpad and the rest
// is on the list. It words the park message alone: the call is parked either way, so a doubt is just no hint.
export function onlyScratchDelete(command: string, f: ParkFacts, sid: string, scratchpad: string, fold: boolean = FOLD_DEFAULT): boolean
{
    const folder = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '');
    const own = (operand: string): boolean =>
    {
        const p = folder(operand.replace(/^["']|["']$/g, ''));
        return !UNREADABLE_PATH.test(p) && ((scratchpad !== '' && p.startsWith(`${folder(scratchpad)}/`)) || (sid !== '' && p.includes(`/${sid}/scratchpad/`)));
    };
    const rest: string[] = [];
    let deletes = 0;
    for (const part of command.split(COMMAND_SPLIT).filter(Boolean))
    {
        if (DELETE_PART.exec(part)?.[1]?.match(OPERAND)?.every(own)) deletes += 1;
        else rest.push(part);
    }
    return deletes > 0 && rest.length > 0 && shellAllowed(rest.join(' && '), f, fold);
}

// Whether every command of a shell call is on the list.
export function shellAllowed(command: string, f: ParkFacts, fold: boolean = FOLD_DEFAULT): boolean
{
    try { return judge(command, f, fold); }
    catch { return false; }
}
