// The habits-dev-time text: its asks, the way a value travels, and the sums of its worked example through the script that makes them.
import assert from 'node:assert';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { askBlocks } from '../scripts/ask-blocks.mts';

const SKILLS = path.join(import.meta.dirname, '..', 'stack', 'skills');
const SKILL = fs.readFileSync(path.join(SKILLS, 'habits-dev-time', 'SKILL.md'), 'utf8');
const BLOCKS = askBlocks(SKILL);
const total = (input: string) => spawnSync(process.execPath, [path.join(SKILLS, 'dev-log-convert', 'scripts', 'total-time.js')], { input, encoding: 'utf8' });

test('the author question, the two profile questions, then the four questions, each with its first option marked', () =>
{
    assert.deepStrictEqual(BLOCKS.map((block) => block.options[0]?.label), [
        'None of them (Recommended)', 'Skip - do not ask again (Recommended)', 'Skip - do not ask again (Recommended)', 'Current changes (Recommended)',
        '<the branch\'s ticket> (Recommended)', 'No message (Recommended)', 'Without AI assistance (Recommended)',
    ]);
    assert.ok(BLOCKS.every((block) => block.options.length <= 4));
    assert.match(SKILL, /the first question with the header `Profile`/);
    assert.match(SKILL, /with the headers `Dev time`, `Tickets`, `Commit msg` and `Estimate`, as written/);
});

test('only the user\'s own commits count, and the survey shows whose each one is', () =>
{
    const survey = /^```bash\n(git status\n[\s\S]*?)\n```$/m.exec(SKILL)?.[1] ?? '';
    for (const line of ['git config --get-regexp \'^user[.](name|email)$\'', 'date \'+%F %H:%M %z\'', 'git stash list --date=iso-local']) assert.ok(survey.split('\n').includes(line), line);
    assert.match(survey, /^git log .*%an <%ae>.*%aN <%aE>.*%p.*Co-authored-by/m);
    const rules = SKILL.slice(SKILL.indexOf('### Whose work counts'), SKILL.indexOf('## 2. '));
    for (const said of [/only the user's commits count: in the scopes, the counts, the tickets, a story, the hours and the log/, /same name and another address counts, and is named/,
        /Every other author's commits are left out/, /The author decides, never the committer/, /A merge commit .* counts only for the conflicts/, /`Co-authored-by` line that names the user/, /Never print an address/])
        assert.match(rules, said);
    assert.match(SKILL, /A sub-ticket with no work of the user is left out and named/);
});

test('each scope says what it reads, in the table and in its option', () =>
{
    const table = SKILL.slice(SKILL.indexOf('### What each scope reads'), SKILL.indexOf('## 2. '));
    const scope = BLOCKS.find((block) => block.question.startsWith('Which work should'));
    assert.ok(scope);
    for (const { label, why } of scope.options)
    {
        const row = table.split('\n').find((line) => line.startsWith(`| ${label.replace(' (Recommended)', '')} |`));
        assert.ok(row, label);
        assert.strictEqual(/this branch alone/.test(why), /\| this branch,/.test(row), label);
        assert.strictEqual(/on every local branch/.test(why), /every local branch and worktree/.test(row), label);
    }
    for (const said of [/One commit on two branches .* counts once: same author, author date and subject/, /a squashed copy does not show that way/]) assert.match(SKILL, said);
    for (const said of [/'no work of yours in this repository's local branches'\. Never say 'no work'/, /Nothing is fetched/, /An id counts whole/, /how many local branches and worktrees, and by name those that hold work of the scope/,
        /With a detached HEAD, say so/, /what any of them has, in the local copy and in the remote's/, /say above the ask that no base was found/, /name the ticket as 'already in the base'/, /one can hide there/, /No branch name stands on a command line/]) assert.match(table, said);
});

test('what the repository does not say about the user\'s day, tree and stash has a rule', () =>
{
    for (const said of [/A day is a calendar day of this machine's clock/, /It is not counted\. .*'Changed today, written earlier, not counted: ABC-102, 1 commit'/, /With a merge, a rebase or a cherry-pick under way/, /A stash counts only where/]) assert.match(SKILL, said);
});

test('an answer the run gave saves nothing, and names its picks first', () =>
{
    assert.match(SKILL, /\*\*An answer the run gave saves nothing\*\*, `unknown` included/);
    assert.match(SKILL, /The FIRST line of the answer then names all four picks/);
});

test('a note of the save is passed on, the stash is read by its number, and only a ticket\'s time is rounded', () =>
{
    assert.match(SKILL, /A `note:` line: say it as it stands\. 'git does not ignore this file here' means that a commit would carry the text/);
    const survey = /^```bash\n(git status\n[\s\S]*?)\n```$/m.exec(SKILL)?.[1] ?? '';
    assert.ok(survey.split('\n').includes('git stash list'), 'the list with the numbers');
    assert.match(SKILL.slice(SKILL.indexOf('## 4. Collect'), SKILL.indexOf('## 5. ')), /`git stash show -p 'stash@\{<n>\}'`/);
    const estimating = fs.readFileSync(path.join(SKILLS, 'habits-dev-time', 'references', 'estimating.md'), 'utf8');
    assert.match(estimating, /^- Each ticket's time is a step of 15 minutes, or of 30 minutes from 4 hours up\. The sum is not rounded again\.$/m);
});

test('a value goes in on standard input through a quoted heredoc', () =>
{
    assert.match(SKILL, /^node "\$T" save --root \. --from - <<'TEXT'\nALFRED_CODE_DEVELOPMENT_EXPERIENCE=<text>\nALFRED_CODE_PROJECT_EXPERIENCE=<text>\nTEXT$/m);
    assert.strictEqual(SKILL.split('_EXPERIENCE=').length, 3, 'no other line carries a value');
});

test('the story of estimating.md: the script\'s total is the sum row in all four estimates', () =>
{
    const text = fs.readFileSync(path.join(SKILLS, 'habits-dev-time', 'references', 'estimating.md'), 'utf8');
    const rows = text.slice(text.indexOf('## Example 2')).split('\n').filter((line) => /^\| (?:ABC|Sum)/.test(line)).map((line) => line.split('|').slice(1, -1).map((cell) => cell.trim()));
    assert.strictEqual(rows.length, 5);
    const [sum, tickets] = [rows.at(-1) ?? [], rows.slice(0, -1)];
    for (const column of [1, 2, 3, 4])
    {
        const got = total(`${tickets.map((row, i) => `${i + 1} ${(row[0] ?? '').slice(0, 7)} (${row[column]}) - Worked.`).join('\n')}\n`);
        assert.strictEqual(got.status, 0, got.stderr);
        assert.ok(got.stdout.includes(`Total time: ${sum[column]}`), `${column}: ${got.stdout}`);
    }
});
