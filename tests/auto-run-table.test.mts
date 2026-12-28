// The texts about auto-run say what AUTO_COLUMNS says: the command file, the skill and the run contract, the other places a
// user or a model reads about `on present` and `on away`, the git seed's changed line and the status words.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';

import { AUTO_COLUMNS } from '../stack/hooks/mode-words-constants.mts';
import { modesLine } from '../stack/hooks/session-status-build.mts';
import { onSessionStart } from '../stack/hooks/session-status.mts';
import { seedGitPreferences } from '../scripts/install/docs-shipped.mts';

isolateHookSuite();

const ROOT = path.join(import.meta.dirname, '..');
const read = (rel: string): string => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const flat = (rel: string): string => read(rel).replace(/\s+/g, ' ');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'auto-run-table-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

const COMMAND = 'setup-plugin/commands/mode/auto-run.md';
const SKILL = 'stack/skills/mode-auto-run/SKILL.md';
const CONTRACT = 'stack/hooks/guard-fresh-session-start-command.mts';
const rows = Object.entries(AUTO_COLUMNS);

test('the command file says each typed form of the table with its questions', () =>
{
    const clauses = flat(COMMAND).split(';');
    for (const [name, { typed, questions }] of rows)
        assert.ok(clauses.some((c) => c.includes(`\`${typed}\``) && c.includes(questions)), `${name}: \`${typed}\` - ${questions}`);
});

test('the skill holds the table with all four fields', () =>
{
    const table = read(SKILL).split('\n').filter((line) => line.startsWith('|'));
    for (const [name, { typed, questions, acts, parked }] of rows)
        assert.ok(table.some((line) => [`\`${typed}\``, questions, acts, parked].every((field) => line.includes(`${field}`))), `${name}: a row with ${typed}`);
});

// Pin: the run contract says who is asked by presence, in its own words.
test('the run contract asks under present and answers in every other form', () =>
{
    const text = read(CONTRACT);
    assert.match(text, /present \? `\(1\) \$\{PRESENT_ASKS\}/);
    assert.ok(text.includes('(1) Every stop takes its (Recommended) option'));
});

// Pin: the phrase stays only where a typed `present` does not make it false.
const PHRASE = 'whoever is at the terminal';
const EXEMPT: ReadonlyArray<readonly [string, string]> = [
    [CONTRACT, `', ${PHRASE}' : ''`],
    ['stack/hooks/guard-fresh-session-start-mode.mts', `'each ask takes its (Recommended) option or is parked, ${PHRASE}'`],
];
const CLOSED = /secret|guard-cross-project-write-command\.mts|shell-writes-state\.mts|shell-writes-find\.mts/i;
const joined = (text: string): string => text.replace(/\n[ \t]*(?:\/\/|\*)?[ \t]*/g, ' ').replace(/['"`] \+ ['"`]/g, '');

test(`no shipped file says '${PHRASE}' of a user who typed present`, () =>
{
    const files = execFileSync('git', ['ls-files', 'stack', 'setup-plugin'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter((f) => f && !CLOSED.test(f) && fs.existsSync(path.join(ROOT, f)));
    const found: string[] = [];
    for (const file of files)
    {
        let text = joined(read(file));
        for (const [where, sentence] of EXEMPT)
        {
            if (where !== file) continue;
            assert.strictEqual(text.split(sentence).length - 1, 1, `${file}: the exempt sentence stands once`);
            text = text.replace(sentence, '');
        }
        for (const sentence of text.split(/(?<=[.!?])\s+/))
            if (sentence.includes(PHRASE) && !sentence.includes('unless the user typed')) found.push(`${file}: ${sentence.slice(0, 160)}`);
    }
    assert.deepStrictEqual(found, []);
});

test('each mode command says how to switch during a run, with its own example', () =>
{
    for (const [name, example] of [['auto-run', 'auto-run on away'], ['auto-compact', 'auto-compact on'], ['scoring', 'scoring on'], ['guard-level', 'guard-level high']])
    {
        assert.ok(read(`setup-plugin/commands/mode/${name}.md`).split('\n').includes(
            `During a run type it as a plain message (\`${example}\`): it acts at once. The command acts at the next tool call; from another device it can wait for the turn's end - press Esc and type it, or use the plain message.`), name as string);
    }
});

test('the skill says what presence a run has, what an approved plan opens and what the close lists', () =>
{
    const skill = flat(SKILL);
    for (const part of [
        'A request started with /mode-auto-run from off has no saved presence: the 10-minute clock decides who is there. Type `auto-run on away` for a run without you.',
        '`Outside: read <folder> - <why>`', '`Outside: write <folder> - <why>`', '`Act: <command> - <why>`', 'Done alone while you were away:',
    ]) assert.ok(skill.includes(part), part);
    for (const gone of ['and walked away', 'No word of a prompt opens an act. A read', 'A read, create or edit outside the project']) assert.ok(!skill.includes(gone), gone);
});

test('the plan skill says both line forms and the short list an Act: line opens', () =>
{
    const skill = flat('stack/skills/habits-plan-writing/SKILL.md');
    for (const part of [
        '`Outside: read /srv/logs/other-app - ', '`Outside: write /srv/shared/dist - ', '`Act: docker stop web - ',
        '`rm`, `rmdir`, `mkdir`, `touch`, `sleep`, `docker|podman start|stop|restart <names>`, `docker|podman compose stop`',
        'no redirect, no glob and no variable', 'no `..`, no `--`, and no `rm` of a folder directly in the home folder', '`open these lines`',
        'a bare `yes` or `continue` opens none', 'closes the `Act:` lines again', 'It lifts the guard alone',
    ]) assert.ok(skill.includes(part), part);
});

test('the flows ask a present user once before the first task and repeat the plan lines in the approval', () =>
{
    assert.ok(flat('stack/skills/task-solve/SKILL.md').includes('Under `on present`: all in ONE first ask.'));
    const mechanics = flat('stack/skills/task-solve/references/step-mechanics.md');
    assert.ok(mechanics.includes('repeats each `Outside:` and `Act:` line of the plan, word for word'));
    assert.ok(mechanics.includes('With `on present` the blocked-task ask is put to them'));
    const modes = flat('stack/skills/task-solve-cross/references/execution-modes.md');
    assert.ok(modes.includes('put all open product choices in ONE ask before the first task'));
    assert.ok(modes.includes('repeats each `Outside:` and `Act:` line of the plan, word for word'));
});

test('the update close and the inventory name the two forms', () =>
{
    assert.ok(flat('setup-plugin/references/update-close.md').includes('Auto-run now does harmless acts by itself once you are away for 10 minutes, and lists them at the close. To keep them parked: ALFRED_CODE_HOOKS_OFF=permission-park:away-acts.'));
    const html = read('docs/alfred-code.html');
    assert.ok(html.includes('/alfred-code:mode:auto-run on [present|away]|off'));
    assert.ok(!html.includes('mode:auto-run on|off'));
});

test('the status words name a typed present or away, and nothing for the clock', () =>
{
    assert.strictEqual(modesLine({ autoRun: true, presence: 'present' }), 'Modes ON: auto-run on (present)');
    assert.strictEqual(modesLine({ autoRun: true, presence: 'away', guardLevel: 'low' }), 'Modes ON: auto-run on (away), guard level low');
    for (const presence of ['clock', undefined, 'loud']) assert.strictEqual(modesLine({ autoRun: true, presence }), 'Modes ON: auto-run', String(presence));
    assert.strictEqual(modesLine({ autoRun: false, presence: 'away' }), '');
});

test('the session start line carries who is there', () =>
{
    const root = path.join(TMP, 'start');
    fs.mkdirSync(root, { recursive: true });
    const line = (presenceOf: () => string): string => onSessionStart({ session_id: 's-presence', cwd: root, hook_event_name: 'SessionStart', source: 'startup' }, null,
        { env: { CLAUDE_PROJECT_DIR: root }, prelude: { autoRunFor: () => true, presenceOf } as never, history: null, fresh: null, uptime: () => 0 });
    assert.match(line(() => 'away'), /^Modes ON: auto-run on \(away\)/);
    assert.match(line(() => { throw new Error('unread'); }), /^Modes ON: auto-run(,|$)/);
});

test('the away banner says a local commit is done, not parked', () =>
{
    assert.ok(read('stack/hooks/guard-fresh-session-start-banner.mts').includes('a harmless act and a local commit are done and listed at the close; the rest waits for you: nothing leaves this machine.'));
});

test('past the workspace, a typed away does a plain read and every other act is skipped', () =>
{
    assert.ok(flat('stack/rules/alfred-security.md').includes('Under auto-run, ask a user who typed `on present`; after a typed `on away` do a plain read and name it in the close, never one of a credential place; else, unless their request names the step or an approved plan line opens it, skip it and list it for the user in the close.'));
    assert.ok(flat(SKILL).includes('After a typed `auto-run on away` do a plain read there and name it in the close, never one of a credential place; else, unless their request names it, skip it and list it.'));
});

// ---- the git seed -------------------------------------------------------------------------------------------------------------
const AWAY_LINE = 'A typed `auto-run on away` is that word for local commits: never for a push, a merge, a tag or an amend of a pushed commit.';
const OLD_SEED = (): string => read('scripts/install/git-seed-3.28.0.md').replace(/__TODAY__/g, '2026-12-20');
let seq = 0;
function seeded(body: string): { root: string, file: string, run: () => string, text: () => string }
{
    const root = path.join(TMP, `seed-${seq++}`);
    const file = path.join(root, 'GIT-PREFERENCES.md');
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(file, body);
    return { root, file, run: () => seedGitPreferences(root, file, () => {}), text: () => fs.readFileSync(file, 'utf8') };
}

test("3.28.0's untouched seed gets the away line, and a second run changes nothing", () =>
{
    const p = seeded(OLD_SEED());
    assert.match(p.run(), /updated consent/);
    assert.ok(p.text().includes(`so is a push or publish. ${AWAY_LINE}`), p.text());
    const first = p.text();
    assert.strictEqual(p.run(), 'present');
    assert.strictEqual(p.text(), first);
});

test('a git entry the user unlocked and rewrote keeps their words', () =>
{
    const mine = 'My rule: ask me on Fridays.';
    const p = seeded(OLD_SEED().replace('<!-- locked: consent -->\n', '').replace('- Scope: every commit, push, merge and publish', `- Scope: every commit, push, merge and publish\n- Note: ${mine}`));
    p.run();
    assert.ok(p.text().includes(mine), p.text());
});
