// The words of a checkout, a restore or a clean that name paths, as git gets them once the shell and what carries the call
// are done with them (audit 2026-12-25, B14-2 and B14-3): an array, a brace list, `$PWD`, a `$` in single quotes, and what
// `xargs` or a `find` adds. A word nobody can read is UNKNOWN_WORD, which gitPlan and readLoss take as the whole tree.
import path from 'node:path';
import { reader } from './guard-catastrophic-rm-base.mts';
import { BARE_FORMAT_RE, BRACE_LIST_RE, BRACE_RANGE_RE, CARRIES_FILES, CD_CHAIN, DELETED_BESIDE_RE, DELETED_FILTER_RE, DELETED_LIST_RE, DIFF_FILTER_RE, SIDE_FLAGS, UNMERGED_FILTER_RE, FED_MAX, FILE_LISTERS, FIND_MIXED, FIND_NAME_RE, FIND_RUNS_RE, GIT_FILE_VERBS, GIT_LISTERS, GIT_OPTS, GIT_READS, INDEXED_ITEM_RE, LITERAL_DOLLAR_RE,
    MOVES_RE, OWN_FOLDER_RE, PATHSPEC_SPECIAL_RE, PATH_VERBS, PRINT_SPLIT_RE, PWD_SET_RE, QUOTED_RE, RAW_WORD_RE, SOURCES_RE, UNKNOWN_WORD, VAR_NAME_RE, WHOLE_USE_RE, WORDS_MAX, XARGS_FILE_RE, XARGS_HOLE_RE, XARGS_VALUE_RE } from './guard-catastrophic-rm-constants.mts';
import { gitIn, isFolder } from './guard-catastrophic-rm-effects.mts';
import { bindingOf } from './guard-catastrophic-rm-tree-words.mts';
import type { Carrier, GitCall, GitRead, PathWord, Refuse } from './guard-catastrophic-rm-types.mts';

type Cmd = GitCall['cmd'];
const textOf = (raw: string): string => reader().dequote(raw);
// Whether a place lies in the command as typed. A carried script (`eval "... '$f'"`) had its quotes read once already.
const isTyped = (read: GitRead, at: number): boolean => at < (read.regions[0]?.to ?? 0);

// A pathspec variable the same command assigned a LITERAL before the call is that literal (hooks review 2026-10-16,
// sessions 5e550114 and 5e550113: `F=src/big.ts; sed -i ... $F; npm test; git checkout -- $F` was judged as the whole
// tree and named a dirty file the command never touched). A loop or `read` variable, a `$(...)` value and an unset
// name stay unknowable - the whole tree.
export function wordValue(read: GitRead, word: string, at: number): string
{
    return !/\$/.test(word) || !read.literalAt ? word : word.replace(/\$\{([A-Za-z_]\w*)\}|\$([A-Za-z_]\w*)/g, (m: string, braced: string | undefined, bare: string | undefined) =>
    {
        const name = (braced || bare) as string;
        if (new RegExp(`\\bfor\\s+${name}\\b|\\bread\\b[^;&|\\n]*\\b${name}\\b|\\b${name}\\+=`).test(read.command)) return m;
        const value = read.literalAt(name, at);
        return value === null || value === '' ? m : value;
    });
}

// A name that holds a `$` of its own: git's `?` stands for it. Beside another character git matches with, it stays unread.
const dollarName = (name: string): string => (PATHSPEC_SPECIAL_RE.test(name) ? UNKNOWN_WORD : name.replaceAll('$', '?'));

const isArray = (read: GitRead, name: string): boolean =>
    (read.parsed?.assignEvents ?? []).some((event) => event.kind === 'set' && event.name === name && String(event.raw ?? '').startsWith('('));
// The items of an array the command wrote out once, before `at`, and names nowhere else; null for any other.
function arrayItems(read: GitRead, name: string, at: number): PathWord[] | null
{
    const { sets, lists, open } = bindingOf(read, name);
    const [only] = sets;
    if (open || lists.length || sets.length !== 1 || !only || only.prefix || only.at >= at || SOURCES_RE.test(read.command.slice(0, at))) return null;
    const list = String(only.raw ?? '');
    if (!list.startsWith('(') || !list.endsWith(')')) return null;
    const items = list.slice(1, -1).match(RAW_WORD_RE) ?? [];
    return items.length > WORDS_MAX || items.some((raw) => INDEXED_ITEM_RE.test(raw.replace(QUOTED_RE, 'x'))) ? null : items.map((raw) => ({ text: textOf(raw), raw }));
}

// Each word of a brace list, beside the word itself; a range (`{1..3}`) is read as `*`.
function braced(word: string): string[]
{
    const out = new Set([word]);
    const open = [word];
    for (let next = open.pop(); next !== undefined; next = open.pop())
    {
        const list = BRACE_LIST_RE.exec(next);
        if (list) for (const part of (list[2] as string).split(',')) open.push(`${list[1]}${part}${list[3]}`);
        else out.add(next.replace(BRACE_RANGE_RE, '*'));
        if (open.length + out.size > WORDS_MAX) return [word, UNKNOWN_WORD];
    }
    return [...out];
}

// The folder `$PWD` surely is: no word before the call moves the shell, or a `cd` chain joined by `&&` alone does.
function ownFolder(read: GitRead, at: number): string | null
{
    const before = read.command.slice(0, at);
    if (PWD_SET_RE.test(before) || (MOVES_RE.test(before) && !CD_CHAIN.test(before)) || (read.parsed?.assignEvents ?? []).some((event) => event.name === 'PWD')) return null;
    return read.vars?.pwdAt(at)?.replaceAll(path.sep, '/') ?? null;
}

// One path word as the shell hands it to git. `raw` null: a name git printed, which no shell reads.
function filled(read: GitRead, call: GitCall, { text, raw }: PathWord, item: boolean = false): string[]
{
    if (raw === null) return [text.includes('$') ? dollarName(text) : text];
    const typed = call.via === null && isTyped(read, call.at);
    let word = text;
    if (text.includes('$') || text.includes('`'))
    {
        if (typed && LITERAL_DOLLAR_RE.test(raw)) return [dollarName(text)];
        if ([...text.matchAll(VAR_NAME_RE)].some((m) => isArray(read, m[1] as string)))
        {
            const use = item ? null : WHOLE_USE_RE.exec(text);
            const items = use ? arrayItems(read, (use[1] ?? use[2]) as string, call.at) : null;
            return items ? items.flatMap((one) => filled(read, call, one, true)) : [UNKNOWN_WORD];
        }
        const folder = typed && OWN_FOLDER_RE.test(text) ? ownFolder(read, call.at) : null;
        if (folder !== null) word = text.replace(OWN_FOLDER_RE, () => folder);
    }
    const value = wordValue(read, word, call.at);
    return raw.replace(QUOTED_RE, '').includes('{') ? braced(value) : [value];
}

// Which words of the call name a path, as git reads its argv: no flag, no flag's value and no tree-ish before the `--`.
function pathPlaces(argv: string[], verb: string): boolean[]
{
    const { short, value } = GIT_OPTS[verb] ?? { short: '', value: [] };
    const dashes = argv.indexOf('--');
    let isValue = false;
    return argv.map((word, i) =>
    {
        if (dashes >= 0 && i >= dashes) return i > dashes;
        if (isValue) { isValue = false; return false; }
        if (word.length > 1 && word.startsWith('-'))
        {
            const letter = [...word].findIndex((c) => short.includes(c));
            isValue = word.startsWith('--') ? !word.includes('=') && value.some((name) => name.startsWith(word.slice(2))) : letter === word.length - 1;
            return false;
        }
        return dashes < 0 || verb !== 'checkout';
    });
}

// The paths a `find` can name, as pathspecs: its start points, narrowed to its `-name` where that is one plain test. Null where the words do not say them.
function foundPaths(words: string[], dir: string): PathWord[] | null
{
    let at = words.findIndex((word) => !/^-[HLP]$/.test(word));
    if (at < 0) at = words.length;
    const end = words.findIndex((word, i) => i >= at && /^[-(!,]/.test(word));
    const all = end < 0 ? [] : words.slice(end);
    if (all.some((word) => FIND_RUNS_RE.test(word))) return null;
    // `-not -path x` and `! -path x` only narrow, so they are left out of the reading
    const leftOut = (i: number): boolean => (all[i] === '!' || all[i] === '-not') && all[i + 1] === '-path';
    const tests = all.filter((_, i) => !leftOut(i) && !leftOut(i - 1) && !leftOut(i - 2));
    const starts = words.slice(at, end < 0 ? words.length : end);
    const named = tests.indexOf('-name');
    const name = named < 0 || tests.some((word) => FIND_MIXED.has(word)) ? '' : tests[named + 1] ?? '';
    const filesOnly = tests.some((word, i) => word === '-type' && tests[i + 1] === 'f');
    return (starts.length ? starts : ['.']).flatMap((start) =>
    {
        const here = /^\.\/?$/.test(start);
        // a start point is named too where its own name fits; `.` has no letter, and FIND_NAME_RE asks for one
        if (!FIND_NAME_RE.test(name) || PATHSPEC_SPECIAL_RE.test(start) || /[$`]/.test(start) || !(here || filesOnly) || isFolder(path.resolve(dir, start)) === false) return [start];
        const base = here ? '' : `${start.replace(/\/+$/, '')}/`;
        return [`:(glob)${base}**/${name}`, `:(glob)${base}**/${name}/**`];
    }).map((text) => ({ text, raw: text }));
}

// Whether a list is safe to take over files a step before it may still change. Files gone from the work tree hold nothing
// there. A side of an unmerged file (`--ours`, `--theirs`, no other form) loses no work a commit or the index does not hold.
function losesNothing(lister: GitCall, verbArgs: string[]): boolean
{
    const { sub, argv } = lister;
    // a revision or `--cached` compares with something else than the work tree's own index
    if (sub === 'ls-files') return argv.some((word) => DELETED_LIST_RE.test(word)) && argv.every((word) => DELETED_LIST_RE.test(word) || DELETED_BESIDE_RE.test(word) || !word.startsWith('-'));
    const filters = argv.filter((word) => DIFF_FILTER_RE.test(word));
    if (!filters.length) return false;
    const dashes = argv.indexOf('--');
    const plain = !argv.slice(0, dashes < 0 ? argv.length : dashes).some((word) => !word.startsWith('-') || word === '--cached' || word === '--staged' || word === '--merge-base');
    if (plain && filters.every((word) => DELETED_FILTER_RE.test(word))) return true;
    return filters.every((word) => UNMERGED_FILTER_RE.test(word)) && verbArgs.some((word) => SIDE_FLAGS.has(word));
}

// The files a plain `git diff --name-only` or `git ls-files` prints, asked of git itself. Null: another flag, a word nobody read, or no answer.
function listedByGit(read: GitRead, feeder: Cmd, refuse: Refuse | null, verbArgs: string[]): PathWord[] | null
{
    const call = read.calls.find((one) => one.cmd === feeder);
    const flags = call && GIT_LISTERS.get(call.sub);
    if (!refuse || !call || !flags || call.via || call.config.length || call.configEnv.length || call.gitDir || call.workTree) return null;
    // a step before the lister that may change its answer leaves it unknown, but for a list that loses nothing
    if (read.calls.some((one) => one.at < call.at && one.sub && !GIT_READS.has(one.sub)) && !losesNothing(call, verbArgs)) return null;
    const dashes = call.argv.indexOf('--');
    if (call.sub === 'diff' && !call.argv.includes('--name-only')) return null;
    if (call.argv.some((word, i) => /[$`]|\{[^{}]*(?:,|\.\.)/.test(word) || ((dashes < 0 || i < dashes) && word.startsWith('-') && !flags.test(word)))) return null;
    let printed;
    try { printed = gitIn(read.callDir(call))([call.sub as string, '-z', ...call.argv]); }
    catch (error) { refuse(error); return null; }
    return printed.length > FED_MAX ? null : printed.split('\0').filter(Boolean).map((text) => ({ text, raw: null }));
}

// What the command before the pipe prints, where that is one command whose words say it; null for any other.
function printedBy(read: GitRead, call: GitCall, refuse: Refuse | null): PathWord[] | null
{
    const feeder = call.cmd.stage === 1 ? call.cmd.elem?.cmds.find((cmd) => cmd.stage === 0) : undefined;
    const first = feeder?.cands.find((cand) => cand.via === null);
    if (!feeder || !first || call.cmd.redirs.some((redir) => redir.op.startsWith('<'))) return null;
    if (first.name === 'git') return listedByGit(read, feeder, refuse, call.argv);
    if (first.name === 'find') return foundPaths(first.argv, read.vars?.pwdAt(call.at) ?? '');
    if (first.name !== 'echo' && first.name !== 'printf') return null;
    const said = first.argv.filter((word) => !/^(?:-[neE]+|--)$/.test(word));
    // a printf format that does more than hand its words on makes names nobody read
    if (first.name === 'printf' && said[0]?.includes('%') && (!BARE_FORMAT_RE.test(said[0]) || (said[0] === '%s' && said.length > 2))) return null;
    return said.flatMap((word) => word.split(PRINT_SPLIT_RE)).filter((word) => word && word !== '%s').map((text) => ({ text, raw: text }));
}
// Whether the pipeline starts with a list of files: only then is a word `xargs git checkout` adds, with no `--`, surely no branch.
const startsWithFiles = (read: GitRead, call: GitCall): boolean => (call.cmd.elem?.cmds ?? []).some((cmd) => cmd.stage === 0
    && (cmd.cands.some((cand) => FILE_LISTERS.has(cand.name)) || read.calls.some((one) => one.cmd === cmd && GIT_FILE_VERBS.has(one.sub))));

// The word `xargs` puts each line in place of, or null where it adds them at the end.
function xargsHole(words: string[]): string | null
{
    for (let i = words.findIndex((word) => /(?:^|[\\/])xargs$/.test(word)) + 1; i < words.length && (words[i] as string).startsWith('-'); i++)
    {
        const word = words[i] as string;
        const hole = XARGS_HOLE_RE.exec(word);
        if (hole) return hole[1] || words[i + 1] || null;
        if (/^(?:-i|--replace)$/.test(word)) return '{}';
        const named = /^(?:-i|--replace=)(.+)$/.exec(word);
        if (named) return named[1] as string;
        if (XARGS_VALUE_RE.test(word)) i++;
    }
    return null;
}

// What hands this call more words than it shows, or null.
function carrierOf(read: GitRead, call: GitCall, refuse: Refuse | null): Carrier | null
{
    const before = call.cmd.words.slice(0, call.cand.at).map((token) => textOf(token.raw));
    if (call.xargs)
    {
        const hole = xargsHole(before);
        return { hole, adds: hole === null, files: startsWithFiles(read, call), names: before.some((word) => XARGS_FILE_RE.test(word)) ? null : printedBy(read, call, refuse) };
    }
    if (call.via === 'find')
    {
        const words = before.slice(before.findIndex((word) => /(?:^|[\\/])g?find$/.test(word)) + 1);
        const runs = words.findIndex((word) => FIND_RUNS_RE.test(word));
        return { hole: '{}', adds: false, files: true, names: foundPaths(runs < 0 ? words : words.slice(0, runs), read.callDir(call)) };
    }
    const runner = call.via === 'runner' ? before.map((word) => path.posix.basename(word)).find((word) => CARRIES_FILES.has(word)) : undefined;
    if (runner) return { hole: '{}', adds: !call.argv.some((word) => word.includes('{}')), files: runner !== 'parallel' || startsWithFiles(read, call), names: null };
    // `{}` in a script a carrier runs (`xargs -I{} sh -c 'git checkout -- {}'`) is the carrier's
    return isTyped(read, call.at) ? null : { hole: '{}', adds: false, files: false, names: null };
}
// `v1^{}` is a revision
const holds = (word: string, hole: string): boolean => (hole === '{}' ? word.replaceAll('^{}', '') : word).includes(hole);

// The argvs a git call is judged by. A call something carries is judged as it stands, as before, and once more with the
// words it is handed: those can only add a loss. `listed`: each word a carrier hands it was read.
export function argvsOf(read: GitRead, call: GitCall, refuse: Refuse | null): { argvs: string[][], listed: boolean }
{
    const words: PathWord[] = (call.argv || []).map((text, i) => ({ text, raw: call.args[i]?.raw ?? text }));
    const verb = call.sub as string;
    if (!PATH_VERBS.has(verb)) return { argvs: [words.map(({ text }) => wordValue(read, text, call.at))], listed: false };
    const places = pathPlaces(words.map(({ text }) => text), verb);
    const plain = (word: PathWord, i: number): string[] => (places[i] ? filled(read, call, word) : [wordValue(read, word.text, call.at)]);
    const own = words.flatMap(plain);
    const carrier = carrierOf(read, call, refuse);
    if (!carrier) return { argvs: [own], listed: false };
    const { hole, adds, files, names } = carrier;
    // no name, no run
    if (names && !names.length) return { argvs: [own], listed: true };
    // with no `--` the word may be a branch
    const unknown = verb !== 'checkout' || files || call.argv.includes('--') ? [UNKNOWN_WORD] : [];
    const put = words.flatMap((word, i) =>
    {
        if (hole === null || !places[i] || !holds(word.text, hole)) return plain(word, i);
        if (!names) return unknown.length ? unknown : plain(word, i);
        return names.flatMap((name) => (word.text === hole ? filled(read, call, name) : name.text.startsWith(':') ? [UNKNOWN_WORD] : filled(read, call, { text: word.text.replaceAll(hole, () => name.text), raw: name.raw })));
    });
    // a clean that is handed paths is judged as the whole folder already
    const more = !adds || verb === 'clean' ? [] : names ? names.flatMap((name) => filled(read, call, name)) : unknown;
    return { argvs: [own, [...put, ...more]], listed: names !== null };
}
