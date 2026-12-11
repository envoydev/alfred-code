// The commit gate's wip pass, decided from plain facts (stack-auto-run plan, task 4): while the user is away under auto-run, a
// commit of a failed step's work onto a wip branch the session's own `plan-status.js fail --wip-branch` recorded needs no
// review receipt. The pass is narrow on purpose - every condition below must hold, and a fact the gate could not read is a
// fact that fails it. Pure: the gate gathers the facts, this file only judges them.
import { WIP_BRANCH_RE } from './plan-status-wip.mts';
import { ADD_PATH_BAD, ADD_SUB, DIRECT_VERB_RE, END_OF_OPTIONS, GIT_ENV_RE, GIT_WORD, MESSAGE_FLAG, WIP_SUBJECT_PREFIX } from './guard-ungated-commit-wip-constants.mts';
import type { WipCall, WipFacts } from './guard-ungated-commit-wip-types.mts';

// What follows `commit`: one or more `-m <value>` pairs and nothing else - no path, no `-a`, no `--amend`, no attached value.
export function commitArgvClean(argv: string[]): boolean
{
    if (argv.length < 2 || argv.length % 2 !== 0) return false;
    return argv.every((word, i) => (i % 2 === 0 ? word === MESSAGE_FLAG : typeof word === 'string'));
}

// The first line of the first `-m` value, or null where the call has none.
export function wipSubject(argv: string[]): string | null
{
    const at = argv.indexOf(MESSAGE_FLAG);
    const value = at < 0 ? undefined : argv[at + 1];
    return value === undefined ? null : value.split(/\r?\n/)[0] ?? '';
}

export function wipPass(f: WipFacts): boolean
{
    const subject = wipSubject(f.argv);
    return f.autoRun && f.away && f.branch !== null && WIP_BRANCH_RE.test(f.branch) && f.recorded.includes(f.branch)
        && commitArgvClean(f.argv) && subject !== null && subject.startsWith(WIP_SUBJECT_PREFIX) && f.othersOnlyAdd;
}

// A call that stays in this repo with git's own settings: no -C, no -c, no config from the environment, no --git-dir or --work-tree, not a call the reader left opaque.
const plain = (c: WipCall): boolean => !c.opaque && !c.xargs && c.dirs.length === 0 && c.config.length === 0 && c.configEnv.length === 0 && !c.gitDir && !c.workTree;
// `git` directly followed by the verb: any global option between them (--exec-path, --namespace, --no-pager, -P) is another git.
const direct = (c: WipCall, text: string): boolean => typeof c.at === 'number' && typeof c.subAt === 'number' && DIRECT_VERB_RE.test(text.slice(c.at, c.subAt));
// `git add -- <files>` and nothing else, as the permission hook allows it: `--` first, so no flag at all (-A, -u, -f, --all), and
// each word after it a file name - never a dot, a glob, an absolute path (the move list is repo-relative), a pathspec with magic, a backslash, a `.` or `..` part (`src/..` is the folder above) or a trailing slash. A bare folder name (`src`) still passes here: only the permission hook, which parks a folder, stops it. These would carry
// the user's other files and other tasks' paths onto the wip branch.
const addsPlainly = (c: WipCall): boolean =>
    c.argv[0] === END_OF_OPTIONS && c.argv.length > 1 && c.argv.slice(1).every((p) => typeof p === 'string' && p !== '' && !ADD_PATH_BAD.test(p) && !/^(?:[\\/]|[A-Za-z]:)/.test(p) && !p.split(/[\\/]/).some((part) => part === '.' || part === '..'));

// Whether the rest of the command is only plain adds. The commit is the one commit call; every other git call is `add` with no
// force flag; each call is `git` and its verb with nothing between; every command word is `git`; no variable assignment and no
// GIT_ text: a switch, a stash, a reset, a `cd` or a second command in the same line moves the branch or the repo the gate read
// before the command ran. `text` is the command as the shell reader expanded it (the calls' positions index it); `raw` is what was typed.
export function onlyAddsBesideCommit(calls: WipCall[], commit: WipCall, words: string[], assignments: number, text: { raw: string; expanded: string }): boolean
{
    if (assignments > 0 || GIT_ENV_RE.test(text.raw) || GIT_ENV_RE.test(text.expanded)) return false;
    if (words.length === 0 || !words.every((w) => w === GIT_WORD)) return false;
    if (!calls.includes(commit) || !plain(commit) || !direct(commit, text.expanded)) return false;
    return calls.every((c) => c === commit || (c.sub === ADD_SUB && plain(c) && direct(c, text.expanded) && addsPlainly(c)));
}
