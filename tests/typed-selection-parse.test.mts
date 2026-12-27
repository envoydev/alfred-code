// The grammar of a typed selection (scripts/typed-selection/parse.mts): each line a user can type, with the rows it names or the line that stops it.
import assert from 'node:assert/strict';
import test from 'node:test';
import { parse, sameLine, withAnswers } from '../scripts/typed-selection/parse.mts';
import type { Command, Layer, Typed } from '../scripts/typed-selection/types.mts';

const shown = (typed: Typed[]): string => typed.map((t) => `${t.verb} ${t.name}${t.layer === null ? '' : `/${t.layer}`}`).join(' ');
// What a line reads as, in one string: its rows, its areas, `none`, or the problem.
function read(command: Command, text: string): string
{
    const p = parse(text, command);
    if (p.kind === 'change') return shown(p.typed);
    if (p.kind === 'areas') return `areas ${[...p.numbers, ...p.layers].join(',')} names ${shown(p.typed)}`.trim();
    return p.kind === 'wrong' ? `! ${p.problem}` : 'none';
}
const typedOf = (text: string): Typed[] =>
{
    const p = parse(text, 'configure');
    assert.ok(p.kind === 'change', text);
    return p.typed;
};

const SKILLS = ['csharp', 'dotnet', 'dotnet-project-setup', 'dotnet-web-backend', 'dotnet-minimal-api', 'dotnet-web-error-handling', 'dotnet-data-access', 'dotnet-authentication', 'dotnet-security',
    'dotnet-console-apps', 'dotnet-testing'];
const AGENTS = ['aspnet-solution-designer', 'aspnet-implementer', 'aspnet-verifier', 'dotnet-build-error-resolver', 'dotnet-test-failure-resolver'];
const rows = (names: string[], layer: Layer): string => names.map((n) => `add ${n}/${layer}`).join(' ');

const LINES: [Command, string, string][] = [
    // One layer word covers its whole list, after it or before it.
    ['configure', `add ${SKILLS.join(' ')} skills and add ${AGENTS.join(' ')} agents`, `${rows(SKILLS, 'skills')} ${rows(AGENTS, 'agents')}`],
    ['configure', 'add skills a b and agents c d', 'add a/skills add b/skills add c/agents add d/agents'],
    ['configure', 'add a b skills and c d agents', 'add a/skills add b/skills add c/agents add d/agents'],
    ['configure', 'add a skill b c', 'add a/skills add b add c'],
    ['configure', 'add sqlite', 'add sqlite'],
    ['configure', 'ADD Sqlite, NPM Skills', 'add sqlite/skills add npm/skills'],
    ['configure', 'add  csharp\n skill', 'add csharp/skills'],
    ['configure', 'please add just the sqlite skill only', 'add sqlite/skills'],
    ['configure', 'drop sqlite skill, then add npm skill', 'drop sqlite/skills add npm/skills'],
    // The example the released configure.md gives.
    ['configure', 'add angular-material skill only', 'add angular-material/skills'],
    // A trailing full stop or colon is no part of a name.
    ['configure', 'add sqlite.', 'add sqlite'],
    ['configure', 'add: sqlite, npm skills.', 'add sqlite/skills add npm/skills'],
    // A word that turns the line stops it: read as filler or as a name, it would add or drop what the user holds back.
    ...['keep', 'not', 'no', 'without', 'except', 'but', 'instead', 'dont', 'never', 'leave', 'retain', 'excluding', 'than'].map((w): [Command, string, string] => ['configure', `drop sqlite, ${w.toUpperCase()} typescript`, `! '${w}' is not read - a line holds names to add or drop, and nothing that limits or turns them`]),
    ['update', 'add npm but not typescript', '! \'but\' is not read - a line holds names to add or drop, and nothing that limits or turns them'],
    ['uninstall', 'sqlite keep.', '! \'keep\' is not read - a line holds names to add or drop, and nothing that limits or turns them'],
    ['configure', 'drop sqlite, don\'t touch npm', '! \'dont\' is not read - a line holds names to add or drop, and nothing that limits or turns them'],
    ['configure', 'add not-a-word no-x', 'add not-a-word add no-x'],
    ['configure', 'add sqlite sqlite skill', 'add sqlite/skills'],
    ['configure', 'add a skill drop b rule remove c', 'add a/skills drop b/rules drop c'],
    ['configure', '', 'none'],
    ['configure', '--docs-versioning local', 'none'],
    ['configure', '--docs-versioning', 'none'],
    ['configure', '--docs-versioning=git add sqlite skill', 'add sqlite/skills'],
    ['update', 'add sqlite skill --docs-versioning local', 'add sqlite/skills'],
    ['uninstall', 'dotnet-wpf skill', 'drop dotnet-wpf/skills'],
    ['uninstall', 'drop dotnet-wpf skill', 'drop dotnet-wpf/skills'],
    ['uninstall', 'sqlite remove npm', 'drop sqlite drop npm'],
    // The lines that stop.
    ['configure', 'add', '! \'add\' names no item'],
    ['configure', 'add only', '! \'add\' names no item'],
    ['configure', 'drop skills', '! \'skills\' names no item'],
    ['configure', 'add skills agents c', '! \'skills\' names no item'],
    ['configure', 'add a skill drop a skill', '! \'a\' stands in an add and in a drop'],
    ['configure', 'sqlite skill', '! \'sqlite\' stands before any add or drop'],
    ['configure', 'add a --force', '! \'--force\' is no flag of this command'],
    ['configure', '--docs-versioning add', '! \'add\' is no docs versioning - it is git or local'],
    ['configure', 'add $HOME', '! \'$\' is in no item\'s name'],
    ['configure', 'add `a`', '! \'`\' is in no item\'s name'],
    ['validate', '--docs-versioning git add a', '! \'--docs-versioning\' is no flag of this command'],
    ['update', 'switch docs versioning to git', '! one line asks for docs versioning and for a change - type them as two'],
    ['update', 'switch docs versioning to git and add sqlite', '! one line asks for docs versioning and for a change - type them as two'],
    ['uninstall', 'add sqlite', '! uninstall adds nothing - /alfred-code:configure adds an item'],
    // status names areas.
    ['status', 'skills agents', 'areas skills,agents names'],
    ['status', '1,2', 'areas 1,2 names'],
    ['status', 'all', 'areas 1,2,3,4,5,6,7,8 names'],
    ['status', 'environment usage docs', 'areas 6,7,8 names'],
    ['status', 'sqlite', 'areas  names add sqlite'],
    ['status', '9', '! \'9\' is no area - they are 1 to 8'],
    ['status', 'drop x', '! status changes nothing, so it takes no \'drop\' - /alfred-code:configure adds and drops'],
];
for (const [command, text, expected] of LINES) test(`${command} ${text.slice(0, 60).replace(/\s+/g, ' ')}`, () => assert.strictEqual(read(command, text), expected));

test('a line of 60 names reads whole, and one of one name too', () =>
{
    const names = Array.from({ length: 60 }, (_, i) => `item-${i}`);
    assert.strictEqual(typedOf(`add ${names.join(' ')} skills`).length, 60);
    assert.strictEqual(typedOf('add item-1').length, 1);
});

// The words a walk sends after a naming answer: the asked name leaves its list, the picked row is a group at the end.
const ANSWERED: [string, string, { name: string; layer: Layer | null }[], string][] = [
    ['add skills dotnet-testing csharpp', 'csharpp', [{ name: 'csharp', layer: 'skills' }], 'add skills dotnet-testing add csharp skill'],
    ['add dotnet-testing csharpp skills', 'csharpp', [{ name: 'csharp', layer: 'skills' }], 'add dotnet-testing skills add csharp skill'],
    ['drop csharpp skill', 'csharpp', [{ name: 'csharp', layer: 'skills' }], 'drop csharp skill'],
    ['add angular-conventions npm', 'angular-conventions', [{ name: 'angular-conventions', layer: 'rules' }, { name: 'angular-conventions', layer: 'skills' }], 'add npm add angular-conventions rule add angular-conventions skill'],
    ['add csharpp npm skills', 'csharpp', [], 'add npm skills'],
];
for (const [line, asked, picks, after] of ANSWERED)
    test(`answered: ${line}`, () =>
    {
        const now = withAnswers(typedOf(line), [{ asked, picks }]);
        assert.ok(sameLine(now, typedOf(after)), shown(now));
        assert.ok(!sameLine(now, typedOf(`${after} add extra`)), 'one name more is another line');
        assert.ok(!sameLine(now, typedOf(line)), 'the line as typed is another line');
    });

test('the last name left out leaves no line; an answer to a name the line does not hold changes nothing', () =>
{
    assert.deepStrictEqual(withAnswers(typedOf('add csharpp skill'), [{ asked: 'csharpp', picks: [] }]), []);
    assert.strictEqual(shown(withAnswers(typedOf('add npm skill'), [{ asked: 'zzz', picks: [{ name: 'a', layer: null }] }])), 'add npm/skills');
});
test('a picked row whose layer is not known matches by its name', () =>
{
    const now: Typed[] = [{ verb: 'add', name: 'csharp', layer: null }];
    assert.ok(!sameLine(now, typedOf('add csharp skill')));
    assert.ok(sameLine(now, typedOf('add csharp skill'), new Set(['csharp'])));
});
