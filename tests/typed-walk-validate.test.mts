// validate with a typed selection: the head, the two calls around the walk, and one typed layer beside a reconciled one through to final.json.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import { approved, body, flat, headOf } from './typed-walk-fixture.mts';

test('validate: the head, the first call after the inventory, the second one before final', () =>
{
    headOf('validate');
    const file = body('commands/validate.md');
    const text = flat(file);
    const section = file.indexOf('### A line with items');
    assert.ok(section > file.indexOf('## 1. Find the install') && section < file.indexOf('## 2. Detect the project\'s stacks'));
    for (const part of [
        'run its call as `--for validate`, in a joined child after that file\'s read of the parent and with `--inherited "$TMP/parent.json"`', 'its reconcile ask is not put', 'No judgment row undoes the line',
        'Write every accepted add and remove of steps 3-7 and 9 to `$TMP/accepted.txt`', 'The second call is always made', '`back: <category> <name> - <why>`',
        '\'What the installer call does not do\' of `typed-change.md`',
    ]) assert.ok(text.includes(part), part);
    assert.ok(text.indexOf('The second call is always made') < text.indexOf('apply-plan.js" final'), 'before final');
});

test('the run-dir gate runs each call of a typed validate with no prompt', () =>
{
    const call = (more: string): string => `node "$TMP/repo/scripts/typed-selection.js" --for validate --words "drop dotnet-testing skill"${more} --installed "$TMP/installed.json"`;
    for (const ok of [`${call('')} --out "$TMP/typed.json"`, `${call('')} --accepted "$TMP/accepted.txt" --out "$TMP/typed.json"`, `${call(' --agreed clash')} --accepted "$TMP/accepted.txt" --out "$TMP/typed.json"`,
        `${call('')} --inherited "$TMP/parent.json" --out "$TMP/typed.json"`, `${call('')} --inherited "$TMP/parent.json" --accepted "$TMP/accepted.txt" --out "$TMP/typed.json"`])
        assert.ok(approved(ok), ok);
});

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'typed-validate-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const at = (name: string): string => path.join(dir, name);
const script = (name: string, ...args: string[]): string[] => spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', name), ...args], { encoding: 'utf8' }).stdout.trimEnd().split('\n');
const read = (...more: string[]): string[] => script('typed-selection.js', '--for', 'validate', '--words', 'drop dotnet-testing skill', ...more, '--installed', at('installed.json'), '--out', at('typed.json'));
const final = (): Record<string, string[]> => { script('apply-plan.js', 'final', '--installed', at('installed.json'), '--accepted', at('accepted.txt'), '--out', at('final.json')); return JSON.parse(fs.readFileSync(at('final.json'), 'utf8')); };
const start = (accepted: string): void =>
{
    for (const f of fs.readdirSync(dir)) fs.rmSync(at(f));
    fs.writeFileSync(at('installed.json'), JSON.stringify({ rules: [], agents: [], skills: ['csharp', 'dotnet-testing'], hooks: [], plugins: [], mcps: [] }));
    assert.strictEqual(read().at(-1), 'asks: 0');
    fs.appendFileSync(at('accepted.txt'), accepted);
};
test('a typed layer beside a reconciled one: final.json holds both', () =>
{
    start('+ agent security-auditor\n');
    assert.strictEqual(read('--accepted', at('accepted.txt')).at(-1), 'asks: 0');
    const made = final();
    assert.deepStrictEqual([made.agents, made.skills], [['security-auditor'], ['csharp']]);
});
test('a rule accepted after the line that needs the dropped skill: one ask, and each answer holds', () =>
{
    for (const [answer, rules, skills] of [['--refused', [], ['csharp']], ['--agreed', ['csharp-conventions'], ['csharp', 'dotnet-testing']]] as const)
    {
        start('+ rule csharp-conventions\n');
        assert.deepStrictEqual(read('--accepted', at('accepted.txt')).filter((l) => l.startsWith('ask ')), ['ask clash: rule csharp-conventions - needs skill dotnet-testing, which your line drops']);
        assert.strictEqual(read('--accepted', at('accepted.txt'), answer, 'clash').at(-1), 'asks: 0');
        const made = final();
        assert.deepStrictEqual([made.rules, made.skills], [rules, skills], answer);
    }
});
