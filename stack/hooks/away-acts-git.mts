// away-acts-git.mts - whether a `git` command only reads: its verb, a closed list of options per verb, each revision a commit, no
// word that names a credential file, and a patch that shows none. The judge's own calls start nothing the other repository names.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import path from 'node:path';
import { absOf } from './away-acts-lands.mts';
import { dataNamed, namedPlace } from './away-acts-places.mts';
import { saidNo } from './away-acts-tools.mts';
import {
    GIT_FORMAT_FLAG, GIT_FORMAT_VALUE, GIT_NAMES_ONLY_FLAG, GIT_NAMES_PLUMBING, GIT_OUTSIDE, GIT_PATCH_FLAG, GIT_QUIET, GIT_QUIET_VERB, GIT_SIGNATURE,
    GIT_VERB_FLAGS, WAY_PATCH,
} from './away-acts-reads-constants.mts';
import type { AwayTools, ReadCtx } from './away-acts-types.mts';

const GIT_DROPPED = (word: string): boolean => GIT_PATCH_FLAG.test(word) || GIT_NAMES_ONLY_FLAG.test(word) || GIT_FORMAT_FLAG.test(word) || word === '--graph';
const RANGE = /^(.*?)(\.\.\.?)(.*)$/s;
// The verbs whose operands are revisions.
const REVISIONS: readonly string[] = ['diff', 'show', 'log'];

function flagTaken(verb: string, word: string): boolean
{
    const format = /^--(?:format|pretty)=(.*)$/s.exec(word);
    if (format) return (verb === 'log' || verb === 'show') && GIT_FORMAT_VALUE.test(format[1] as string) && !GIT_SIGNATURE.test(format[1] as string);
    if (word === '--oneline' || word === '--pretty') return verb === 'log' || verb === 'show';
    return Boolean(GIT_VERB_FLAGS[verb]?.test(word));
}

// Each operand before `--` is a commit, a range of two, or `<commit>:<path>`; anything else throws. A blob named by its hash
// prints its content and no name, and a path there is read as a path only where no revision has its name.
function revisions(words: readonly string[], dir: string, tools: AwayTools): void
{
    const commit = (rev: string): void => { tools.git(dir, [...GIT_QUIET, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{commit}`]); };
    for (const word of words)
    {
        const at = word.indexOf(':');
        const range = at < 0 ? RANGE.exec(word) : null;
        if (range) { commit(range[1] || 'HEAD'); commit(range[3] || 'HEAD'); }
        else if (at < 0) commit(word);
        else if (at > 0) commit(word.slice(0, at));
        else throw new Error('a path of the index');
    }
}

// A regular file in `dir` that git reads as no revision. A file that is not there, and a name git resolves, is false.
function fileNotRef(word: string, dir: string, tools: AwayTools): boolean
{
    try { if (word.includes(':') || !fs.lstatSync(absOf(word, dir)).isFile()) return false; }
    catch { return false; }
    try { tools.git(dir, [...GIT_QUIET, 'rev-parse', '--verify', '--quiet', '--end-of-options', word]); return false; }
    catch (error) { return saidNo(error); }
}

// Each filter the repository's config names, emptied. git compares a file by its content where the file is as new as the index,
// and a clean filter is part of that, plumbing included. Reading the config runs nothing.
export function noFilters(dir: string, tools: AwayTools): string[]
{
    const keys = tools.git(dir, [...GIT_QUIET, 'config', '--list', '--name-only', '-z']).split('\0');
    const names = [...new Set(keys.flatMap((key) => /^filter\.(.*)\.[^.]+$/s.exec(key)?.[1] ?? []))];
    if (names.some((name) => /[=\n]/.test(name))) throw new Error('a filter name no switch can empty');
    return names.flatMap((name) => ['clean=', 'smudge=', 'process=', 'required=false'].flatMap((key) => ['-c', `filter.${name}.${key}`]));
}

// The names a `git diff` would show a patch of, from the plumbing that takes its form. A form none takes throws.
function diffNames(argv: readonly string[], dir: string, quiet: readonly string[], tools: AwayTools): string
{
    const at = argv.indexOf('--');
    const head = at < 0 ? argv : argv.slice(0, at);
    const paths = at < 0 ? [] : argv.slice(at + 1);
    const revs: string[] = [];
    let ranged = false;
    for (const word of head.filter((one) => !one.startsWith('-')))
    {
        if (word.includes(':')) throw new Error('a diff of blobs');
        const range = RANGE.exec(word);
        if (!range) { revs.push(word); continue; }
        if (revs.length) throw new Error('a range beside a revision');
        ranged = true;
        const [from, to] = [range[1] || 'HEAD', range[3] || 'HEAD'];
        revs.push(range[2] === '..' ? from : tools.git(dir, [...quiet, 'merge-base', from, to]).trim(), to);
    }
    const cached = head.includes('--cached') || head.includes('--staged');
    if (revs.length > 2 || (revs.length === 2 && cached) || (ranged && revs.length !== 2)) throw new Error('a diff of this form');
    const verb = revs.length === 2 ? ['diff-tree', '-r', '--no-commit-id'] : revs.length || cached ? ['diff-index', ...(cached ? ['--cached'] : [])] : ['diff-files'];
    const from = cached && !revs.length ? ['HEAD'] : revs;
    return tools.git(dir, [...quiet, ...verb, ...GIT_NAMES_PLUMBING, ...from, '--', ...paths]);
}

// The names of a `show` or a `log -p`, which compare commits alone. The judge's flags stand last, so no format of the command's wins.
function commitNames(verb: string, argv: readonly string[], dir: string, quiet: readonly string[], tools: AwayTools): string
{
    const at = argv.indexOf('--');
    const head = (at < 0 ? argv : argv.slice(0, at)).filter((word) => !GIT_DROPPED(word));
    return tools.git(dir, [...quiet, verb, ...head, ...GIT_QUIET_VERB, ...(at < 0 ? [] : argv.slice(at))]);
}

// `git`: `-C` and `--no-pager` alone before a reading verb. A call that fails or times out throws.
export function gitRead(words: readonly string[], cwd: string, ctx: ReadCtx, tools: AwayTools): 'plain' | 'other' | { way: string }
{
    const argv = [...words];
    let dir = cwd;
    while (argv[0]?.startsWith('-'))
    {
        const word = argv.shift() as string;
        // git runs where the system takes the path, through each link in front of a `..`; a path that cannot be read throws.
        if (word === '-C' && argv.length) dir = fs.realpathSync.native(absOf(argv.shift() as string, dir));
        else if (word !== '--no-pager') return 'other';
    }
    const verb = argv.shift() ?? '';
    if (!GIT_OUTSIDE.includes(verb)) return 'other';
    const operands: string[] = [];
    let paths = false;
    for (let i = 0; i < argv.length; i += 1)
    {
        const word = argv[i] as string;
        if (!paths && word === '--') { paths = true; continue; }
        if (!paths && word.startsWith('-'))
        {
            if (verb === 'log' && word === '-n' && /^\d+$/.test(argv[i + 1] ?? '')) argv.splice(i, 2, `-n${argv[i + 1]}`);
            else if (!flagTaken(verb, word)) return 'other';
            continue;
        }
        const after = word.slice(word.lastIndexOf(':') + 1);
        if ([word, after].some((one) => one && (dataNamed(one) || namedPlace(absOf(one, dir), ctx.shared)))) return 'other';
        if (!paths) operands.push(word);
    }
    // `git diff a.txt`, a file there and no ref of that name, is the diff of that file: judged as `git diff -- a.txt`.
    if (verb === 'diff' && !paths && operands.length === 1 && fileNotRef(operands[0] as string, dir, tools))
    {
        argv.splice(argv.indexOf(operands[0] as string), 1);
        argv.push('--', operands.pop() as string);
    }
    if (REVISIONS.includes(verb)) revisions(operands, dir, tools);
    const flags = argv.slice(0, argv.includes('--') ? argv.indexOf('--') : argv.length).filter((word) => word.startsWith('-'));
    const prints = verb === 'show' || verb === 'diff';
    const patch = (prints || verb === 'log') && (flags.some((word) => GIT_PATCH_FLAG.test(word)) || (prints && !flags.some((word) => GIT_NAMES_ONLY_FLAG.test(word))));
    if (!patch) return 'plain';
    const quiet = [...GIT_QUIET, ...noFilters(dir, tools)];
    const listed = verb === 'diff' ? diffNames(argv, dir, quiet, tools) : commitNames(verb, argv, dir, quiet, tools);
    const names = listed.split('\0').map((name) => name.trim()).filter(Boolean);
    if (names.some(dataNamed)) return 'other';
    const found = names.find((name) => namedPlace(absOf(name, dir), ctx.shared));
    return found ? { way: WAY_PATCH(path.basename(found)) } : 'plain';
}
