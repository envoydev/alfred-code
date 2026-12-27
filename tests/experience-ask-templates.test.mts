// The experience ask (setup-plugin/references/experience-ask.md) and the places that put it: init after the plugins layer, configure after the agents row.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { askBlocks } from '../scripts/ask-blocks.mts';
import { configureText } from './configure-text-fixture.mts';
import { LAYER } from '../stack/skills/habits-dev-time/scripts/profile-constants.mts';

const read = (...rel: string[]): string => fs.readFileSync(path.join(import.meta.dirname, '..', 'setup-plugin', ...rel), 'utf8');
// configure.md is read with its steps 10 and 11 in place: they are a file of their own.
const flat = (...rel: string[]): string => (rel[1] === 'configure.md' ? configureText() : read(...rel)).replace(/\s*\n\s*/g, ' ');
const BLOCKS = askBlocks(read('references', 'experience-ask.md'));
const ASK = flat('references', 'experience-ask.md');
const [ME, TEAM] = ['Set for me on this machine', 'Set for the whole team'];

test('the five asks, in order, with their options', () =>
{
    assert.deepStrictEqual(BLOCKS.map((block) => block.options.map((o) => o.label)), [
        ['Skip (Recommended)', ME, TEAM],
        ['Keep as it is (Recommended)', ME, TEAM, 'Remove'],
        ['Leave it as it is (Recommended)', 'Full-stack developer, 8 years', 'Back-end developer, 3 years'],
        ['Leave it as it is (Recommended)', '5 years', 'Less than a year'],
        ['Keep them (Recommended)', 'Remove them'],
    ]);
    assert.deepStrictEqual(BLOCKS.slice(2, 4).map((block) => block.question.slice(0, block.question.indexOf('?') + 1)), ['Your development experience?', 'Your experience with this project?']);
});

test('the own option claims this machine, not that the text can never be committed', () =>
{
    for (const block of BLOCKS.slice(0, 2)) assert.strictEqual(block.options.find((o) => o.label === ME)?.why, 'kept in .claude/settings.local.json, on this machine');
    assert.doesNotMatch(ASK, /never committed|which git keeps out/);
    assert.match(ASK, /'note: git does not ignore this file here'/);
});

test('the team option hangs on the recommend line, and a refusal takes no other route', () =>
{
    assert.match(ASK, /Show 'Set for the whole team' only where the `recommend --experience` call of the walk printed `experience: team yes`/);
    assert.match(ASK, /`refused` or `not written` is named with its reason and tried by no other route/);
    assert.match(ASK, /Unattended, ask nothing and write nothing/);
});

test('no path and no other text of the project stands in a question or an option', () =>
{
    for (const block of BLOCKS) assert.ok(!/[<>]/.test(block.body), block.question);
    assert.match(ASK, /\*\*No path stands in a question or an option\*\*/);
    assert.match(ASK, /say `<why>` in the reply above the ask/);
});

test('no call of the file carries a value', () =>
{
    const calls = [...read('references', 'experience-ask.md').matchAll(/^\s*node .*$/gm)].map((m) => m[0].trim());
    assert.deepStrictEqual(calls, [
        'node "$TMP/repo/stack/skills/habits-dev-time/scripts/profile.js" save --root . --from "$TMP/experience.json"',
        'node "$TMP/repo/scripts/variables.js" set --root . --scope <scope> --from "$TMP/experience.json"',
        'node "$TMP/repo/stack/skills/habits-dev-time/scripts/profile.js" remove --root .',
        'node "$TMP/repo/scripts/variables.js" set --root . --scope <scope> <KEY>= ...',
    ]);
});

test('the removal names every file of the held lines, a parent\'s as shared by its other projects, and the team call reads the same list', () =>
{
    assert.match(ASK, /Build its file list from the `held:` lines of `show`/);
    assert.match(ASK, /\| `yours, in a parent folder` \| the file, with 'the other projects under it read this value too' \|/);
    assert.match(ASK, /for each key whose `\(team, this project\)` file is in the list, hidden behind an own value or not\. Leave out a key that the first call named `left in`/);
    const layers = Object.values(LAYER);
    for (const said of ['yours', 'yours, in a parent folder', 'team, this project', 'not removed from here', 'removed by hand alone'])
        assert.ok(ASK.includes(`\`${said}\``) && layers.some((layer) => layer.includes(said)), `${said} is a word of the script and of the ask`);
});

test('init asks after the plugins layer and writes after the installer', () =>
{
    assert.match(flat('references', 'init-install.md'), /applied at step 10a\. Then experience-ask\.md's\./);
    assert.match(flat('commands', 'init.md'), /With `habits-dev-time` among the picks, step 8 ends with one more ask\..* Step 10 writes that answer after the installer, beside the step-1 environment choices\./);
    assert.match(ASK, /Hold the answer\. Write it only after the installer has run/);
});

test('configure asks after the agents row, where the skill is installed or a value is set', () =>
{
    const configure = flat('commands', 'configure.md');
    assert.ok(configure.indexOf('**The agents row') < configure.indexOf('**The experience ask') && configure.indexOf('**The experience ask') < configure.indexOf('Then the keep-or-change consent'));
    assert.match(configure, /Only where `habits-dev-time` is installed or the environment view shows either experience key set/);
});
