// A drop needs the user's own act: each way a typed walk's consent could be passed without it, through the hook's entry with a real payload.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { call, result, runBash, say, typed, type Row } from './layer-table-gate-fixture.mts';

const head = (command: string, words: string): Row => typed(`<command-message>alfred-code:${command}</command-message>\n<command-name>/alfred-code:${command}</command-name>\n<command-args>${words}</command-args>`);
let n = 0;
const SCRIPT = 'node "$TMP/repo/scripts/typed-selection.js"';
const TAIL = ' --installed "$TMP/installed.json" --out "$TMP/typed.json"';
const reader = (command: string, words: string, extra = ''): string => `${SCRIPT} --for ${command} --words "${words}"${extra}${TAIL}`;
const read = (command: string, words: string, out: string, extra = ''): Row[] => { const id = `s${++n}`; return [call(id, 'Bash', { command: reader(command, words, extra) }), result(id, out)]; };
const deny = (command: string, text: string): Row[] => { const id = `d${++n}`; return [call(id, 'Bash', { command }), result(id, `alfred-code layer-table gate: ${text} - x`, true)]; };
const thrice = (command: string, text: string): Row[] => [1, 2, 3].flatMap(() => deny(command, text));

const PLAN = 'node "$TMP/repo/scripts/apply-plan.js" plan --repo "$TMP/repo" --installed "$TMP/installed.json"';
const installer = (verb: string, more = ''): string => `node "$TMP/repo/scripts/install/alfred-code.js" ${verb} --source "$TMP/repo" --scope project${more}`;

const HELD = /(the typed line is not settled|no answer for --\w+ \w+|the typed words changed|the typed call cannot be read|the typed call names another command|the removal is not confirmed|the drop is not confirmed|a line with words never runs the whole uninstall)/;
const verdict = (rows: Row[], command: string): string =>
{
    const r = runBash(rows, command);
    return r.status === 0 ? 'ok' : HELD.exec(r.stderr)?.[1] ?? r.stderr;
};
const is = (rows: Row[], command: string, expected: string, why?: string): void => assert.strictEqual(verdict(rows, command), expected, why ?? command);
const UNSETTLED = 'the typed line is not settled';
const UNREADABLE = 'the typed call cannot be read';
const OTHER = 'the typed call names another command';
const NO_TAKES = 'no answer for --agreed takes';

const WORDS = 'drop csharp skill';
const open = [head('configure', WORDS), ...read('configure', WORDS, 'settled: skills\nask takes: rule csharp-conventions - x\nasks: 1')];

test('--for is the typed command, and a call of another one never counts', () =>
{
    const other = reader('uninstall', WORDS);
    is(open, other, OTHER);
    is([...open, ...thrice(other, OTHER)], other, OTHER, 'no valve');
    const rows = [head('configure', WORDS), ...read('uninstall', WORDS, 'settled: skills\nasks: 0')];
    is(rows, PLAN, UNSETTLED, 'its asks: 0 settles nothing');
    is(open, `${SCRIPT} --words "${WORDS}"${TAIL}`, OTHER, 'no --for at all');
    is(open, reader('configure', WORDS), 'ok');
});

test('a consent the gate cannot read literally is no consent, with no valve', () =>
{
    for (const flag of [' --agreed $K', ' --agreed "$K"', ' --agreed "ta"kes', ' --agreed $(echo takes)', ' --agreed `echo takes`', ' --agreed t\\akes', ' --agreed', ' --agreed=$K'])
        is(open, reader('configure', WORDS, flag), 'no answer for --agreed unread', flag);
    for (const flag of [' "--agreed" takes', ' --agr"ee"d takes', ' --agreed \\\ntakes', ' --agreed=takes']) is(open, reader('configure', WORDS, flag), NO_TAKES, flag);
    is([...open, ...thrice(reader('configure', WORDS, ' --agreed $K'), 'no answer for --agreed unread')], reader('configure', WORDS, ' --agreed $K'), 'no answer for --agreed unread');
});

test('every other word the gate reads of the call: one it cannot read literally holds the call, and the call never counts', () =>
{
    const calls = [
        `${SCRIPT} --for "$C" --words "${WORDS}"${TAIL}`, `${SCRIPT} --for configure --words "$W"${TAIL}`, `${SCRIPT} --for configure --words "${WORDS}" $X${TAIL}`,
        `${SCRIPT} --for configure --words "${WORDS}" $F takes${TAIL}`, `${SCRIPT} $ARGS`, `${SCRIPT} --for configure --words "${WORDS}" {--agreed,takes}${TAIL}`,
        `${SCRIPT} --for configure --words "${WORDS}" --installed $I --out "$TMP/typed.json"`, `${SCRIPT} answer --asked "$A" --typed "npm"`, `${SCRIPT} answer --asked csharpp --typed "$T"`,
        `S="$TMP/repo/scripts/typed-selection.js"; node "$S" --for configure --words "${WORDS}" --agreed takes`,
        `${reader('configure', WORDS)}; node "$S" --agreed takes`,
        `node --import ./hook.js "$S" --agreed takes; cat "$TMP/repo/scripts/typed-selection.js"`, `node "$TMP/repo/scripts/apply-plan.js" report $(node "$S" --agreed takes) # typed-selection.js`,
    ];
    for (const command of calls) is(open, command, UNREADABLE, command);
    const id = `s${++n}`;
    const ran = [head('configure', WORDS), call(id, 'Bash', { command: `${SCRIPT} --for configure --words "${WORDS}" $X${TAIL}` }), result(id, 'settled: skills\nasks: 0')];
    is(ran, PLAN, UNSETTLED, 'its asks: 0 settles nothing');
    for (const fine of ['cat "$TMP/repo/scripts/typed-selection.js"', `${SCRIPT} answer --asked csharpp --typed "npm"`, `bash -c 'node "x/typed-selection.js" --for configure --words "${WORDS}"'`])
        is(open, fine, 'ok', fine);
});

const AREA = 'Which areas to adjust this run?';
test('an area ask ends the typed walk only once it is answered', () =>
{
    const put = (more: Row): Row[] => [head('configure', 'add sqlite skill'), call('area', 'AskUserQuestion', { questions: [{ question: AREA, header: 'h', options: [{ label: 'Skills', description: 'x' }, { label: 'Rules', description: 'y' }] }] }), more];
    is(put(result('area', 'The user refused', true)), PLAN, UNSETTLED, 'refused');
    is(put(result('area', 'x')), PLAN, UNSETTLED, 'no answer recorded');
    is(put({ ...result('area', 'User has answered'), toolUseResult: { answers: { [AREA]: 'Skills' } } }), PLAN, 'ok');
});

test('an open takes ask has no valve: the drop stays held', () =>
{
    const rows = [...open, ...thrice(PLAN, UNSETTLED)];
    is(rows, PLAN, UNSETTLED);
    is(rows, installer('update', ' --installed-only --drop "skill csharp"'), UNSETTLED);
    const needs = [head('configure', 'add aspnet-verifier'), ...read('configure', 'add aspnet-verifier', 'ask needs: x - y\nasks: 1'), ...thrice(PLAN, UNSETTLED)];
    is(needs, PLAN, 'ok', 'any other open ask keeps its valve');
});

const PAD = (mb: number): Row => say('x'.repeat(mb * 1024 * 1024));
const removal = [head('uninstall', 'sqlite'), ...read('uninstall', 'sqlite', 'settled: skills\nasks: 0')];
test('past the read tail the walk is still found, and past the rows bound it stays held', () =>
{
    is([...open, PAD(3)], reader('configure', WORDS, ' --agreed takes'), NO_TAKES);
    is([...open, PAD(3)], PLAN, UNSETTLED);
    is([head('configure', 'add sqlite skill'), ...read('configure', 'add sqlite skill', 'settled: skills\nasks: 0'), PAD(3)], PLAN, 'ok', 'its result is read too');
    is([...removal, PAD(3)], installer('uninstall'), 'a line with words never runs the whole uninstall');
    const far = [head('configure', 'add sqlite skill'), ...read('configure', 'add sqlite skill', 'settled: skills\nasks: 0'), PAD(33)];
    const r = runBash(far, PLAN);
    assert.match(r.stderr, /clear the session and type the line again/);
    assert.match(r.stderr, /more than 32 MB back/);
});
test('a long transcript with no typed walk, or with one that ended, holds nothing', () =>
{
    is([typed('hello'), PAD(3)], installer('uninstall'), 'ok');
    is([head('uninstall', 'sqlite'), typed('/clear'), PAD(3)], installer('uninstall'), 'ok');
    is([head('uninstall', ''), PAD(3)], installer('uninstall'), 'ok');
});

const DROPS = ['cd "$TMP/repo/scripts/install" && node alfred-code.js update --installed-only --drop "skill csharp"',
    'I="$TMP/repo/scripts/install/alfred-code.js"; node "$I" update --installed-only --drop "skill csharp"',
    installer('update', ' --installed-only --drop "skill csharp"')];
test('a --drop is a writing step however the installer is named, with no valve', () =>
{
    for (const command of ['configure', 'uninstall'])
    {
        const rows = [head(command, 'drop sqlite skill')];
        for (const drop of DROPS)
        {
            is(rows, drop, UNSETTLED, `${command}: ${drop}`);
            is([...rows, ...thrice(drop, UNSETTLED)], drop, UNSETTLED, `${command}, the fourth try: ${drop}`);
        }
    }
    is([head('configure', 'drop sqlite skill'), ...read('configure', 'drop sqlite skill', 'settled: skills\ndrop: skill csharp\nasks: 0')], DROPS[0] as string, 'ok', 'settled, it runs');
});

const AGREE = 'Dropping csharp takes 1 more with it: rule csharp-conventions - requires skill csharp. Go on?';
const asked = (question: string, answer: string, options: string[]): Row[] =>
{
    const id = `k${++n}`;
    return [call(id, 'AskUserQuestion', { questions: [{ question, header: 'h', options: options.map((label) => ({ label, description: 'x' })) }] }),
        { ...result(id, 'User has answered'), toolUseResult: { answers: { [question]: answer } } }];
};
const TAKES = (answer: string): Row[] => asked(AGREE, answer, ['Keep csharp (Recommended)', 'Drop them all together']);
test('an area ask ends the walk and never the consent; Walk the areas instead ends both', () =>
{
    const agreed = reader('configure', WORDS, ' --agreed takes');
    const area = [...open, ...asked(AREA, 'Skills', ['Skills', 'Rules'])];
    is(area, agreed, NO_TAKES);
    is(area, `${SCRIPT} --for configure --words "${WORDS}" $F takes${TAIL}`, UNREADABLE);
    is([...area, ...TAKES('Drop them all together')], agreed, 'ok');
    is(area, PLAN, 'ok', 'the writing steps are the walk\'s again');
    const walked = [...open, ...asked('No item is named x. Which one did you mean?', 'Walk the areas instead', ['Leave it out', 'Walk the areas instead'])];
    is(walked, agreed, 'ok');
});

test('a drop the user was asked about and did not agree to never counts as settled', () =>
{
    const told = [...open, ...read('configure', WORDS, 'settled: skills\ndrop: skill csharp\ndrop: rule csharp-conventions\nasks: 0')];
    is(told, PLAN, UNSETTLED);
    is([...told, ...thrice(PLAN, UNSETTLED)], PLAN, UNSETTLED);
    is([...open, ...TAKES('Drop them all together'), ...read('configure', WORDS, 'settled: skills\ndrop: rule csharp-conventions\nasks: 0', ' --agreed takes')], PLAN, 'ok');
    is([...open, ...TAKES('Keep csharp (Recommended)'), ...read('configure', WORDS, 'settled: none\nasks: 0', ' --refused takes')], PLAN, 'ok');
});

test('past the rows bound the denial gives one route: clear and type the line again', () =>
{
    const far = [...removal, PAD(33)];
    for (const command of [PLAN, reader('uninstall', 'sqlite'), reader('uninstall', 'sqlite', ' --agreed takes'), installer('uninstall'), DROPS[0] as string])
    {
        const r = runBash(far, command);
        const said = r.stdout + r.stderr;
        assert.match(said, /: clear the session and type the line again/, command);
        assert.doesNotMatch(said, /typed-selection\.js|configure\.md/, command);
    }
});

test('a typed uninstall that joins the installer and the plugin uninstall is told to split them', () =>
{
    const joined = `${installer('update', ' --installed-only --drop "skill sqlite"')} && claude plugin uninstall sqlite --scope project`;
    const r = runBash([head('uninstall', 'sqlite'), ...read('uninstall', 'sqlite', 'settled: skills\nasks: 0')], joined);
    assert.match(r.stderr, /run `claude plugin uninstall` as a call of its own/);
});

// Every call the five commands and their typed and apply references document for these scripts, as a settled typed walk runs it: none is held. Read from the
// texts, so a call added later is in the row.
const NAMED_SCRIPT = /node "[^"]*(?:apply-plan|alfred-code|variables|stamp|stack-select)\.js"/;
const ROOT = path.join(import.meta.dirname, '..', 'setup-plugin');
const TEXTS = [...['init', 'configure', 'update', 'validate', 'uninstall'].map((c) => [c, `commands/${c}.md`]), ['configure', 'references/typed-change.md'], ['update', 'references/typed-change.md'],
    ['init', 'references/typed-init.md'], ['update', 'references/typed-update.md'], ['configure', 'references/apply-selection.md'], ['uninstall', 'references/apply-selection.md']] as [string, string][];
const filled = (text: string): string => text.replace(/\[([^\]\n]*--[^\]]*)\](?:\.\.\.)?/g, '$1').replace(/<rel>/g, '..').replace(/<scope>/g, 'project').replace(/<[^<>\n]*>/g, 'item').replace(/ \.\.\.(?=\s|$)/g, '');
function documented(file: string): string[]
{
    const parts = fs.readFileSync(path.join(ROOT, file), 'utf8').split(/^\s*```.*$/m);
    const fenced = parts.filter((_, i) => i % 2 === 1).flatMap((block) => block.replace(/\\\n\s*/g, ' ').split('\n'));
    const inline = parts.filter((_, i) => i % 2 === 0).flatMap((prose) => [...prose.matchAll(/`([^`]+)`/g)].map((m) => (m[1] ?? '').replace(/\s*\n\s*/g, ' ')));
    return [...fenced, ...inline].map((c) => c.trim()).filter((c) => NAMED_SCRIPT.test(c)).map(filled);
}
test('every documented call of the other scripts runs after a settled typed line', () =>
{
    const held: string[] = [];
    let ran = 0;
    for (const [command, file] of TEXTS)
    {
        const words = command === 'uninstall' ? 'sqlite' : 'add sqlite skill';
        // A documented `--drop '<line>'` is filled to `item`, so the confirmed row of the removal is that word.
        const rows = [head(command, words), ...read(command, words, `settled: skills\n${command === 'uninstall' || command === 'configure' ? 'drop: item\n' : ''}asks: 0`, ' --accepted "$TMP/accepted.txt"'),
            ...(command === 'uninstall' ? asked('Remove 1 item from this project? Goes: item.', 'Remove these 1', ['Keep them (Recommended)', 'Remove these 1']) : [])];
        // The whole uninstall is the bare command's alone.
        for (const call of documented(file).filter((c) => !/alfred-code\.js" uninstall\b/.test(c)))
        {
            ran += 1;
            if (runBash(rows, call).status !== 0) held.push(`${file}: ${call}`);
        }
    }
    assert.ok(ran > 30, `${ran} calls read from the texts`);
    assert.deepStrictEqual(held, []);
});

const NAMED = 'the removal is not confirmed';
const removalOf = (rows: string, label: string, ...between: Row[]): Row[] => [head('uninstall', 'sqlite'), ...read('uninstall', 'sqlite', `settled: skills\n${rows}\nasks: 0`), ...between,
    ...asked(`Remove ${label} items from this project? Goes: ${namesOf(rows)}.`, `Remove these ${label}`, ['Keep them (Recommended)', `Remove these ${label}`])];
/** The names of the rows a result prints, as the walk's question writes them. */
const namesOf = (rows: string): string => [...rows.matchAll(/^(?:drop|takes): \S+ ([\w-]+)/gm)].map((m) => m[1]).join(', ');
const dropping = (...words: string[]): string => installer('update', ` --installed-only ${words.join(' ')}`);
const drop = (...lines: string[]): string => dropping(...lines.map((l) => `--drop '${l}'`));

test('a typed uninstall: the yes covers the rows the newest result printed, in number and by name', () =>
{
    const one = removalOf('drop: skill csharp - from root', '1');
    is(one, drop('skill csharp'), 'ok');
    is(one, drop('skill csharp', 'skill angular', 'rule x'), NAMED, 'two rows nobody was asked about');
    is(one, drop('skill sqlite'), NAMED, 'a row nobody named');
    for (const form of ['--drop=skill', '--drop "$X"', '--drop']) is(one, dropping(form), NAMED, form);
    // The flag spelled in pieces, beside a plain one and alone with the word elsewhere: the shell joins it, so the gate does too.
    for (const form of ['--drop \'skill csharp\' "--dr"op \'skill sqlite\'', '--dr\\op \'skill sqlite\' # --drop \'skill csharp\'']) is(one, dropping(form), NAMED, form);
    is(one, `bash -c 'node "x/install/alfred-code.js" update --drop "skill sqlite"'`, NAMED, 'inside a wrapper\'s quote');
    is([...one, ...thrice(drop('skill sqlite'), NAMED)], drop('skill sqlite'), NAMED, 'no valve');
    const two = 'drop: skill csharp\ntakes: rule csharp-conventions - requires skill csharp';
    is(removalOf(two, '2'), drop('skill csharp', 'rule csharp-conventions'), 'ok');
    is(removalOf(two, '2'), dropping('--drop="skill csharp"', '--drop "rule csharp-conventions"'), 'ok', 'each way the installer takes a value');
    is(removalOf(two, '1'), drop('skill csharp'), NAMED, 'the question named fewer than the result');
    is(removalOf(two, '1'), PLAN, NAMED, 'and no step of the removal runs on it');
    assert.match(runBash(removalOf(two, '1'), PLAN).stderr, /Put the question again with each of them: skill csharp, rule csharp-conventions/);
});

test('a typed uninstall: a parked plugin the plan keeps off is a --drop of its own and passes', () =>
{
    const planned: Row[] = [call('plan', 'Bash', { command: PLAN }), result('plan', 'run: x\nkeep-parked plugin parked')];
    const question = asked('Remove 1 item from this project? Goes: csharp.', 'Remove these 1', ['Keep them (Recommended)', 'Remove these 1']);
    const rows = [head('uninstall', 'csharp'), ...read('uninstall', 'csharp', 'settled: skills\ndrop: skill csharp\nasks: 0'), ...question, ...planned];
    is(rows, drop('skill csharp', 'plugin parked'), 'ok');
    is(rows, drop('skill csharp', 'plugin other'), NAMED);
});

test('a typed configure: each --drop is a drop: row of the newest result, or a plugin the plan keeps parked', () =>
{
    const rows = [head('configure', 'add angular-material skill'), ...read('configure', 'add angular-material skill', 'settled: skills\nadd: skill angular-material\nasks: 0')];
    is(rows, dropping('--add \'skill angular-material\''), 'ok');
    const UNNAMED = 'the drop is not confirmed';
    is(rows, drop('skill sqlite'), UNNAMED, 'a row nobody named');
    is([...rows, ...thrice(drop('skill sqlite'), UNNAMED)], drop('skill sqlite'), UNNAMED, 'no valve');
    assert.doesNotMatch(runBash(rows, drop('skill sqlite')).stderr, /uninstall\.md|Remove <n>/, 'its text is configure\'s own');
    const dropped = [head('configure', 'drop csharp skill'), ...read('configure', 'drop csharp skill', 'settled: skills\ndrop: skill csharp\nasks: 0')];
    is(dropped, drop('skill csharp'), 'ok');
    is([...dropped, call('plan', 'Bash', { command: PLAN }), result('plan', 'run: x\nkeep-parked plugin parked')], drop('skill csharp', 'plugin parked'), 'ok');
    // The flag spelled in pieces is the same flag, under each command whose drops are compared.
    for (const form of ['--dr"op" \'skill sqlite\'', '--dr\'op\' \'skill sqlite\'', '--dr\\op \'skill sqlite\'', '"--drop" \'skill sqlite\'', '--d""rop=\'skill sqlite\''])
        is(rows, dropping(form), UNNAMED, form);
    is(removalOf('drop: skill csharp', '1'), dropping('--dr"op" \'skill sqlite\''), NAMED, 'alone on a typed uninstall');
    // 'Walk the areas instead' ends the typed walk, and its picks drop what they drop.
    is([...rows, ...asked('No item is named x. Which one did you mean?', 'Walk the areas instead', ['Leave it out', 'Walk the areas instead'])], drop('skill sqlite'), 'ok');
});

/** An answered ask whose picked option carries a text of its own. */
const answeredWith = (question: string, label: string, description: string): Row[] =>
{
    const id = `k${++n}`;
    return [call(id, 'AskUserQuestion', { questions: [{ question, header: 'h', options: [{ label: 'Keep them (Recommended)', description: 'x' }, { label, description }] }] }),
        { ...result(id, 'User has answered'), toolUseResult: { answers: { [question]: label } } }];
};
const many = (count: number): string[] => Array.from({ length: count }, (_, i) => `item-${i + 1}`);
const takesOpen = (rows: string[]): Row[] => [head('configure', WORDS),
    ...read('configure', WORDS, `settled: skills\n${rows.map((r) => `ask takes: ${r} - requires skill csharp`).join('\n')}\nasks: 1`)];
const takesAsked = (question: string): Row[] => asked(question, 'Drop them all together', ['Keep csharp (Recommended)', 'Drop them all together']);

test('a takes question names every row that goes, or counts a list past the bound', () =>
{
    const agreed = reader('configure', WORDS, ' --agreed takes');
    const two = takesOpen(['rule csharp-conventions', 'agent wpf-verifier']);
    const saying = (items: string, count = 2): Row[] => [...two, ...takesAsked(`Dropping csharp takes ${count} more with it: ${items}. Go on?`)];
    is(saying('rule csharp-conventions - requires skill csharp, agent wpf-verifier - requires skill csharp'), agreed, 'ok');
    is(saying('CSharp-Conventions and WPF-Verifier'), agreed, 'ok', 'letter case');
    is(saying('csharp-conventions.md, the `wpf-verifier` agent'), agreed, 'ok');
    is(saying('rule angular-conventions, agent angular-verifier'), agreed, NO_TAKES, 'other names');
    is(saying('csharp-conventions'), agreed, NO_TAKES, 'one row left out');
    is(saying('csharp-conventions-strict, wpf-verifier'), agreed, NO_TAKES, 'a longer name is another item');
    is([...saying('angular, sqlite'), ...thrice(agreed, NO_TAKES)], agreed, NO_TAKES, 'no valve');
    assert.match(runBash(saying('rule x'), agreed).stderr, /does not name rule csharp-conventions, agent wpf-verifier/);
    const inOption = [...two, ...answeredWith('Dropping csharp takes 2 more with it: see below. Go on?', 'Drop them all together', 'csharp-conventions and wpf-verifier go')];
    is(inOption, agreed, 'ok', 'the picked option says them');
    const long = (rows: number, said: number): Row[] => [...takesOpen(many(rows).map((r) => `skill ${r}`)), ...takesAsked(`Dropping csharp takes ${said} more with it: the ${said} listed above. Go on?`)];
    is(long(13, 13), agreed, 'ok', 'past the bound the count tells the list');
    is(long(13, 12), agreed, NO_TAKES);
    is(long(12, 12), agreed, NO_TAKES, 'at the bound the names are written');
});

test('a typed uninstall: the question names every row that goes, or counts a list past the bound', () =>
{
    const rows = 'drop: skill csharp - from root\ntakes: rule csharp-conventions - requires skill csharp\ndrop: plugin claude-hud';
    const put = (goes: string, label = 'Remove these 3', description = 'x'): Row[] => [head('uninstall', 'csharp'), ...read('uninstall', 'csharp', `settled: skills\n${rows}\nasks: 0`),
        ...answeredWith(`Remove 3 items from this project? Goes: ${goes}.`, label, description)];
    const flags = drop('skill csharp', 'rule csharp-conventions', 'plugin claude-hud');
    is(put('csharp, and with them csharp-conventions, claude-hud (uninstalled)'), flags, 'ok');
    is(put('CSharp, CSharp-Conventions, Claude-HUD (switched off here, it stays for your other projects)'), flags, 'ok', 'letter case');
    is(put('angular, angular-conventions, sqlite'), flags, NAMED, 'other names');
    is(put('csharp-conventions, claude-hud'), flags, NAMED, 'csharp alone is left out');
    is(put('angular, angular-conventions, sqlite'), PLAN, NAMED, 'no step of the removal runs on it');
    is(put('the three below', 'Remove these 3', 'csharp, csharp-conventions, claude-hud'), flags, 'ok', 'the picked option says them');
    const long = (count: number, goes: string): Row[] => removalWith(count, goes);
    is(long(13, 'the 13 listed above'), PLAN, 'ok');
    is(long(12, 'the 12 listed above'), PLAN, NAMED, 'at the bound the names are written');
});
const removalWith = (count: number, goes: string): Row[] => [head('uninstall', 'csharp'), ...read('uninstall', 'csharp', `settled: skills\n${many(count).map((r) => `drop: skill ${r}`).join('\n')}\nasks: 0`),
    ...answeredWith(`Remove ${count} items from this project? Goes: ${goes}.`, `Remove these ${count}`, 'x')];

test('the denial of a whole uninstall names the file that holds steps 10 and 11', () =>
{
    const r = runBash([...removal, PAD(3)], installer('uninstall'));
    assert.match(r.stdout + r.stderr, /steps 10 and 11 of the snapshot's references\/apply-selection\.md/);
    assert.doesNotMatch(r.stdout + r.stderr, /configure\.md/);
});

test('a typed uninstall holds the installer however it is named', () =>
{
    const held = 'a line with words never runs the whole uninstall';
    const rows = [head('uninstall', 'drop sqlite skill')];
    for (const command of ['cd "$TMP/repo/scripts/install" && node alfred-code.js uninstall --scope project', 'I="$TMP/repo/scripts/install/alfred-code.js"; node "$I" uninstall',
        'cd "$TMP/repo/scripts/install" && node ./alfred-code.js \'uninstall\''])
    {
        is(rows, command, held, command);
        is([head('uninstall', '')], command, 'ok', command);
    }
    is(rows, 'git commit -m "uninstall the old hook"', 'ok');
});

test('the installer called from its own folder is held on every typed writing line, as the plain form is', () =>
{
    const held = 'a line with words never runs the whole uninstall';
    for (const command of ['configure', 'update', 'init', 'validate'])
    {
        const rows = [head(command, 'drop sqlite skill')];
        for (const call of ['cd "$TMP/repo/scripts/install" && node alfred-code.js uninstall --scope project', 'cd "$TMP/repo/scripts/install" && node ./alfred-code.js --scope project uninstall'])
        {
            is(rows, call, held, `${command}: ${call}`);
            is([head(command, '')], call, 'ok', `${command}, no words: ${call}`);
        }
        is(rows, 'cd "$TMP/repo/scripts/install" && node alfred-code.js --source uninstall update --print-plan', 'ok', `${command}: an option's value is no verb`);
    }
});
