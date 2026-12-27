// away-acts-git.mts - whether a `git` command only reads: its verb and flags, no word that names a credential file, and a patch
// that shows none. The judge's own calls start nothing the other repository names.
// A flat hook module by contract (HOOK_MODULES).

import fs from 'node:fs';
import path from 'node:path';
import { absOf } from './away-acts-lands.mts';
import { namedPlace } from './away-acts-places.mts';
import {
    GIT_FORMAT_FLAG, GIT_NAMES_ONLY_FLAG, GIT_NAMES_PLUMBING, GIT_OUTSIDE, GIT_PATCH_FLAG, GIT_QUIET, GIT_QUIET_VERB, GIT_READ_FLAGS, WAY_PATCH,
} from './away-acts-reads-constants.mts';
import type { AwayTools, ReadCtx } from './away-acts-types.mts';
import { GIT_ABBREV_MIN, GIT_BAD_FLAGS } from './permission-park-constants.mts';

const GIT_DROPPED = (word: string): boolean => GIT_PATCH_FLAG.test(word) || GIT_NAMES_ONLY_FLAG.test(word) || GIT_FORMAT_FLAG.test(word) || word === '--graph';
const gitBad = (word: string): boolean =>
{
    const name = word.split('=')[0] as string;
    return name.startsWith('--') && name.length >= GIT_ABBREV_MIN && GIT_BAD_FLAGS.some((bad) => bad.startsWith(name));
};

// Each filter the repository's config names, emptied. git compares a file by its content where the file is as new as the index,
// and a clean filter is part of that, plumbing included. Reading the config runs nothing.
function noFilters(dir: string, tools: AwayTools): string[]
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
    const tree = (rev: string): boolean =>
    {
        try { tools.git(dir, [...quiet, 'rev-parse', '--verify', '--quiet', '--end-of-options', `${rev}^{tree}`]); return true; }
        catch { return false; }
    };
    const revs: string[] = [];
    let ranged = false;
    for (const word of head.filter((one) => !one.startsWith('-')))
    {
        const range = /^(.*?)(\.\.\.?)(.*)$/s.exec(word);
        const [from, to] = [range?.[1] || 'HEAD', range?.[3] || 'HEAD'];
        if (tree(word)) revs.push(word);
        else if (range && tree(from) && tree(to))
        {
            if (revs.length) throw new Error('a range beside a revision');
            ranged = true;
            revs.push(range[2] === '..' ? from : tools.git(dir, [...quiet, 'merge-base', from, to]).trim(), to);
        }
        else if (at < 0 && fs.existsSync(absOf(word, dir))) paths.push(word);
        else throw new Error(`${word} is neither a revision nor a path`);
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
        if (word === '-C' && argv.length) dir = path.resolve(dir, argv.shift() as string);
        else if (word !== '--no-pager') return 'other';
    }
    const verb = argv.shift() ?? '';
    if (!GIT_OUTSIDE.includes(verb)) return 'other';
    let paths = false;
    for (const word of argv)
    {
        if (word === '--') { paths = true; continue; }
        if (!paths && word.startsWith('-') && (!GIT_READ_FLAGS.test(word) || gitBad(word))) return 'other';
        if (word.startsWith('-') && !paths) continue;
        const after = word.slice(word.lastIndexOf(':') + 1);
        if ([word, after].some((one) => one && namedPlace(absOf(one, dir), ctx.shared))) return 'other';
    }
    const own = argv.slice(0, argv.includes('--') ? argv.indexOf('--') : argv.length);
    // A blob named by its hash prints its content and no name, so `show` takes commits and `<commit>:<path>` alone.
    if (verb === 'show') for (const rev of own) if (!rev.startsWith('-') && !rev.includes(':')) tools.git(dir, [...GIT_QUIET, 'rev-parse', '--verify', '--quiet', `${rev}^{commit}`]);
    const flags = own.filter((word) => word.startsWith('-'));
    const prints = verb === 'show' || verb === 'diff';
    const patch = (prints || verb === 'log') && (flags.some((word) => GIT_PATCH_FLAG.test(word)) || (prints && !flags.some((word) => GIT_NAMES_ONLY_FLAG.test(word))));
    if (!patch) return 'plain';
    const quiet = [...GIT_QUIET, ...noFilters(dir, tools)];
    const listed = verb === 'diff' ? diffNames(argv, dir, quiet, tools) : commitNames(verb, argv, dir, quiet, tools);
    const found = listed.split('\0').map((name) => name.trim()).filter(Boolean).find((name) => namedPlace(absOf(name, dir), ctx.shared));
    return found ? { way: WAY_PATCH(path.basename(found)) } : 'plain';
}
