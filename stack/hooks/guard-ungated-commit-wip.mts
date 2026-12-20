// The commit gate's wip pass, decided from plain facts (stack-auto-run plan, task 4): while the user is away under auto-run, a
// commit of a failed step's work onto a wip branch the session's own `plan-status.js fail --wip-branch` recorded needs no
// review receipt. The pass is narrow on purpose - every condition below must hold, and a fact the gate could not read is a
// fact that fails it. Pure: the gate gathers the facts, this file only judges them.
import { WIP_BRANCH_RE } from './plan-status-wip.mts';
import {
    ADD_PATH_BAD, ADD_SUB, BRANCH_CREATE_FLAG, CURRENT_FOLDER, DIRECT_VERB_RE, END_OF_OPTIONS, GIT_ENV_RE, GIT_WORD, HEAD_REF, HEAD_SWITCHERS, HEAD_WORDS, HEADS_PREFIX, MESSAGE_FLAG, PREVIOUS_BRANCH, PREVIOUS_BRANCH_AS_REF, PREVIOUS_BRANCH_REF, PUSH_ALL_FLAG, PUSH_DELETE_LONG, PUSH_VALUE_FLAGS, REPO_FLAG_RE,
    REMOTES_PREFIX_RE, REPO_FLAG, REPO_FLAG_EQUALS, REVISION_SUFFIX_RE, SHORT_CLUSTER_RE, SHORT_DELETE_LETTER, SHORT_VALUE_LETTER, SUBJECT_SHOWN_MAX, TAGS_PREFIX, WIP_SUBJECT_PREFIX,
} from './guard-ungated-commit-wip-constants.mts';
import type { PushRef, PushTargets, WipCall, WipFacts, WipHit, WipTarget } from './guard-ungated-commit-wip-types.mts';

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

// The push check (wip-push-gate design, 2026-12-12): what a push sends, which words of a mover name a wip branch, and which
// range holds a wip commit going onto a branch that is not wip/. Pure: the gate reads git and hands the values here.

// The push's words past its flags: the remote first, then the refspecs. A value option takes its value with it; a word after `--` is a word.
export function pushPositionals(argv: string[]): string[]
{
    const words: string[] = [];
    for (let i = 0; i < argv.length; i++)
    {
        const a = String(argv[i]);
        if (a === END_OF_OPTIONS) { words.push(...argv.slice(i + 1).map(String)); break; }
        if (PUSH_VALUE_FLAGS.includes(a)) { i++; continue; }
        if (SHORT_CLUSTER_RE.test(a)) { if (readShortCluster(a).takesNext) i++; continue; }
        if (!a.startsWith('-')) words.push(a);
    }
    return words;
}

// A single-dash push word read letter by letter: `o` ends the cluster and takes the rest of the word as its value (`-fodraft`), or the next word where it is last (`-fo draft`); `d` before it deletes; any other letter is a flag with no value.
export function readShortCluster(word: string): { deletes: boolean, takesNext: boolean }
{
    let deletes = false;
    for (let i = 1; i < word.length; i++)
    {
        const letter = word.charAt(i);
        if (letter === SHORT_VALUE_LETTER) return { deletes, takesNext: i === word.length - 1 };
        if (letter === SHORT_DELETE_LETTER) deletes = true;
    }
    return { deletes, takesNext: false };
}

// Whether a push's own flags delete: a delete flag among the words that are not an option's value (the next word of a value flag, the value of a short `-o` cluster) and before `--`.
export function pushDeletes(argv: string[]): boolean
{
    for (let i = 0; i < argv.length; i++)
    {
        const a = String(argv[i]);
        if (a === END_OF_OPTIONS) break;
        if (PUSH_VALUE_FLAGS.includes(a)) { i++; continue; }
        if (a === PUSH_DELETE_LONG) return true;
        if (SHORT_CLUSTER_RE.test(a)) { const c = readShortCluster(a); if (c.deletes) return true; if (c.takesNext) i++; }
    }
    return false;
}

// Where a push's own flags end: the index of the first `--` that is no option's value (the next word of a value flag, or of a short `-o` cluster, is its value even
// when it reads `--`), else the word count. `pushDeletes` walks the same way.
export function optionsEnd(argv: string[]): number
{
    for (let i = 0; i < argv.length; i++)
    {
        const a = String(argv[i]);
        if (a === END_OF_OPTIONS) return i;
        if (PUSH_VALUE_FLAGS.includes(a)) { i++; continue; }
        if (SHORT_CLUSTER_RE.test(a) && readShortCluster(a).takesNext) i++;
    }
    return argv.length;
}

// The value of a push's `--repo` flag (`--repo=<r>` or `--repo <r>`), or null.
export function repoFlagValue(argv: string[]): string | null
{
    const flags = argv.slice(0, optionsEnd(argv));
    for (let i = 0; i < flags.length; i++)
    {
        const a = String(flags[i]);
        if (a.startsWith(REPO_FLAG_EQUALS)) return a.slice(REPO_FLAG_EQUALS.length);
        if (a === REPO_FLAG) return flags[i + 1] === undefined ? null : String(flags[i + 1]);
    }
    return null;
}

// The branches a push sends, read from its own words. A tag, a delete and a detached HEAD with no destination send no branch.
export function pushTargets(argv: string[], branch: string, upstream: string | null, remotes: readonly string[] = []): PushTargets
{
    const flags = argv.slice(0, optionsEnd(argv));
    if (flags.some((a) => PUSH_ALL_FLAG.test(a))) return { kind: 'all' };
    if (pushDeletes(argv)) return { kind: 'refs', targets: [] };
    // `--repo` names the remote, but a positional <repository> wins over it: the first word is the remote when it names a configured one, else every word is a refspec.
    const words = pushPositionals(argv);
    const specs = words.slice(flags.some((a) => REPO_FLAG_RE.test(a)) && !remotes.includes(words[0] ?? '') ? 0 : 1);
    const detached = branch === HEAD_REF;
    if (specs.length === 0) return { kind: 'refs', targets: detached && upstream === null ? [] : [{ src: HEAD_REF, dst: upstream ?? branch }] };
    const targets: PushRef[] = [];
    for (const spec of specs)
    {
        const body = spec.replace(/^\+/, '');
        const cut = body.indexOf(':');
        const src = cut < 0 ? body : body.slice(0, cut);
        const dst = cut < 0 ? null : body.slice(cut + 1);
        if (src === '' || dst === '') continue;
        if (src.startsWith(TAGS_PREFIX) || (dst !== null && dst.startsWith(TAGS_PREFIX))) continue;
        const from = HEAD_WORDS.includes(src) ? HEAD_REF : src;
        if (dst !== null) { targets.push({ src: from, dst: dst.startsWith(HEADS_PREFIX) ? dst.slice(HEADS_PREFIX.length) : dst }); continue; }
        if (from === HEAD_REF) { if (!detached) targets.push({ src: HEAD_REF, dst: branch }); continue; }
        targets.push({ src: from, dst: from.startsWith(HEADS_PREFIX) ? from.slice(HEADS_PREFIX.length) : from });
    }
    return { kind: 'refs', targets };
}

// Whether a non-flag word of a mover or branch-maker call names a wip branch: the word, or the word after its first `/` (`<remote>/wip/...`), once
// `refs/heads/` or `refs/remotes/<remote>/` and a revision suffix (`~2`, `^`) are dropped.
export function moverNamesWip(words: string[]): boolean
{
    return words.some((word) =>
    {
        if (word.startsWith('-')) return false;
        const name = (word.startsWith(HEADS_PREFIX) ? word.slice(HEADS_PREFIX.length) : word.replace(REMOTES_PREFIX_RE, '')).replace(REVISION_SUFFIX_RE, '');
        const slash = name.indexOf('/');
        return WIP_BRANCH_RE.test(name) || (slash >= 0 && WIP_BRANCH_RE.test(name.slice(slash + 1)));
    });
}

// The words of a `switch` or `checkout` call that are no flag; the previous branch `-` is one.
export function nonFlagWords(argv: string[]): string[]
{
    return argv.filter((a) => !a.startsWith('-') || a === PREVIOUS_BRANCH);
}

// Whether a `switch` or `checkout` call leaves HEAD on another branch or revision: a word that is no flag (the previous branch `-` too) names one.
// A path checkout moves nothing: `--` in its words, two words or more with no create flag (`HEAD a.txt`), or the one word `.`. A branch made from HEAD
// (`-b <name>`) keeps its commits, so it moves them only from a wip/ HEAD (`onWip`) or with a start point after the name.
export function movesHead(sub: string | null, argv: string[], onWip = false): boolean
{
    if (sub === null || !HEAD_SWITCHERS.includes(sub) || (sub === 'checkout' && argv.includes(END_OF_OPTIONS))) return false;
    const words = nonFlagWords(argv);
    if (argv.some((a) => BRANCH_CREATE_FLAG.test(a))) return onWip || words.length > 1;
    if (sub === 'checkout' && (words.length > 1 || words[0] === CURRENT_FOLDER)) return false;
    return words.length > 0;
}

// The branch or revision a `switch` or `checkout` moves to: its last word that is no flag (`-`, the previous branch, is one), or null.
export function headTarget(argv: string[]): string | null
{
    const words = nonFlagWords(argv);
    return words.length === 0 ? null : words[words.length - 1] ?? null;
}

// The `@{-N}` spelling of a word that names an earlier branch (`-` is `@{-1}`), else null; git reads the branch it names.
export function previousBranchRef(word: string | null): string | null
{
    if (word === PREVIOUS_BRANCH) return PREVIOUS_BRANCH_AS_REF;
    return word !== null && PREVIOUS_BRANCH_REF.test(word) ? word : null;
}

export const isWipBranch = (name: string): boolean => WIP_BRANCH_RE.test(name);

// The first target that goes onto a branch that is not wip/ and holds a subject opening `wip:`.
export function wipOntoNonWip(targets: WipTarget[]): WipHit | null
{
    for (const target of targets)
    {
        if (WIP_BRANCH_RE.test(target.dst)) continue;
        const subject = target.subjects.find((s) => s.startsWith(WIP_SUBJECT_PREFIX));
        if (subject !== undefined) return { dst: target.dst, subject };
    }
    return null;
}

// The refusal of a wip commit going onto a branch that is not wip/: the commit (72 characters at most) and the destination.
export function wipOntoText(hit: WipHit): string
{
    return `Blocked: git push - it carries the wip commit '${hit.subject.slice(0, SUBJECT_SHOWN_MAX)}' onto ${hit.dst}, which is not a wip/ branch. A wip: commit holds a failed step's unreviewed work.`;
}
