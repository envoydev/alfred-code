// update-workspace.md: the re-check of children an earlier update joined, on the items this update added (2026-11-19).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { rescan } from '../scripts/install/workspace.mts';
import { askBlocks } from '../scripts/ask-blocks.mts';

const REFERENCES = path.join(import.meta.dirname, '..', 'setup-plugin', 'references');
const body = (name: string) => fs.readFileSync(path.join(REFERENCES, `${name}.md`), 'utf8');
const flat = (text: string) => text.replace(/\s+/g, ' ');
const askLines = (text: string): string[][] => askBlocks(text).map((b) => b.body.trim().split('\n'));
const labelsOf = (block: string[]) => block.slice(1).map((l) => (/^- '(.*)' - /.exec(l) || [])[1]);

test('the re-check section names added.txt, its sources and the --only call', () =>
{
    const text = flat(body('update-workspace'));
    assert.match(text, /## Children joined earlier - re-checked on the items this update added/);
    assert.match(text, /every `new:` row whose verdict is `arrives` and for each offer taken as an `--add`/);
    assert.match(text, /stack-select\.js" --redundant --only "\$TMP\/added\.txt" --ignored-in <rel> --installed "\$TMP\/parent\.json"/);
    assert.match(text, /that this run did NOT join \(not a `rescan:` row\) and that is not ignored/);
    assert.match(text, /No such row and no offer taken: the file stays empty, and this section runs nothing and asks nothing/);
    assert.match(text, /A grandchild is not checked here/);
    assert.match(text, /a missing file exits 2 with one line on stderr and no list, and an empty one prints nothing/);
});

test('the re-check ask is a second fit-style template: three options, the Recommended one first', () =>
{
    const asks = askLines(body('update-workspace')).filter((b) => /inherits <k> new item\(s\) from this update/.test(b[0] as string));
    assert.strictEqual(asks.length, 1);
    const ask = asks[0] as string[];
    assert.match(ask[0] as string, /fit none of its stacks: .* Ignore those here\?$/);
    assert.deepStrictEqual(labelsOf(ask), ['Ignore the <k> suggested (Recommended)', 'Keep everything inherited', 'Pick']);
});

test('unattended, the re-check keeps everything inherited, and the walk and the slow path run it', () =>
{
    const text = flat(body('update-workspace'));
    assert.match(text, /Whenever nobody answers this ask - `unattended: on` or no ask tool - take 'Keep everything inherited', as the join ask does/);
    assert.match(flat(body('update-slow-path')), /run its re-check on the added items too/);
});

test('a nested cascade row is named in the plan text and the close, and is no follow-up', () =>
{
    assert.match(flat(body('update-workspace')), /the cascade counts it `nested` \(`cascade: <rel>` and `nested`, with one `cascade: <rel> is part of this repository now` line, no `!!`\)/);
    const close = flat(body('update-close'));
    assert.match(close, /`gone-kept` \/ `nested`/);
    assert.match(close, /A `nested` row is a child that is part of this repository now: it is not unfinished and puts nothing on the follow-ups card/);
});

test('one first call scans every child of both checks, with one numbering', () =>
{
    const text = flat(body('update-workspace'));
    assert.match(text, /the evidence scan of every child checked in this run - the ones joined now and the ones re-checked below - \(one `scan-evidence\.js` per child, `<n>` its number across both, joined ones first/);
    assert.match(text, /its first call already scanned each child checked here, under the same `<n>`/);
});

test('added.txt is written once step 2\'s new-items answer is applied, on either path', () =>
{
    const text = flat(body('update-workspace'));
    assert.match(text, /Once step 2's new-items answer is applied \(either path\), before the installer call, write one line/);
    assert.ok(!/Once step 4's answers/.test(text));
});

test('the walk\'s bullet carries the conditions of both checks, and stays under its cap', () =>
{
    const walk = flat(body('update-walk'));
    assert.match(walk, /- With a `rescan:` row, run `update-workspace\.md`'s fit check now; with a joined child this run did not join and a non-empty `\$TMP\/added\.txt`, its re-check\./);
    assert.ok(body('update-walk').length <= 24000, 'the C15 cap');
});

test('the close reports the ignores of a re-checked child too', () =>
{
    assert.match(flat(body('update-close')), /report each project joined or re-checked by this update and the ignores applied to it, one line each/);
});

// T16 W4.4: a folder an earlier release left under the project is named, never changed. The old-name stamp is synthetic.
const LEGACY_TOP = fs.mkdtempSync(path.join(os.tmpdir(), 'rescan-legacy-'));
test.after(() => fs.rmSync(LEGACY_TOP, { recursive: true, force: true }));
const put = (rel: string, body = ''): void => { const file = path.join(LEGACY_TOP, rel); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, body); };
const tree = (): string[] => fs.readdirSync(LEGACY_TOP, { recursive: true }).map(String).sort();

test('rescan names a folder with the hook and no stamp, and one with another stamp, as legacy - and removes nothing', () =>
{
    put('.claude/alfred-code.stamp', 'sha: x\n');
    put('hooked/.claude/hooks/guard-stop-contract.js', 'x');
    put('renamed/.claude/old-name.stamp', 'sha: y\n');
    put('plain/.claude/settings.json', '{}');
    put('mixed/.claude/alfred-code.stamp', 'sha: z\n');
    put('mixed/.claude/old-name.stamp', 'sha: z\n');
    put('current/.claude/alfred-code.stamp', 'sha: z\n');
    put('current/.claude/hooks/guard-stop-contract.js', 'x');
    put('hooked/deeper/.claude/old-name.stamp', 'sha: y\n');
    const before = tree();
    const legacy: string[] = [];
    const rows = rescan(LEGACY_TOP, { env: { ALFRED_CODE_WORKSPACE: '1' }, log: () => {}, legacy });
    assert.deepStrictEqual(legacy, ['hooked', 'mixed', 'renamed'], 'sorted; a folder with the hook AND its own stamp is a current install; a legacy folder ends its branch');
    assert.ok(!rows.includes('hooked') && !rows.includes('renamed'), 'a legacy folder is no join row');
    assert.deepStrictEqual(tree(), before, 'nothing is removed or written');
});

test('rescan with no legacy list keeps its rows, and a folder it cannot read is not legacy', () =>
{
    assert.deepStrictEqual(rescan(LEGACY_TOP, { env: { ALFRED_CODE_WORKSPACE: '1' }, log: () => {} }).includes('hooked'), false);
    const legacy: string[] = [];
    fs.mkdirSync(path.join(LEGACY_TOP, 'bare', '.claude'), { recursive: true });
    rescan(LEGACY_TOP, { env: { ALFRED_CODE_WORKSPACE: '1' }, log: () => {}, legacy });
    assert.ok(!legacy.includes('bare'));
});

test('plan --rescan prints one `!! legacy install:` line per legacy folder', () =>
{
    const root = path.join(import.meta.dirname, '..');
    const out = execFileSync(process.execPath, [path.join(root, 'scripts', 'workspace.js'), 'plan', '--root', '.', '--rescan', '--source', root], { cwd: LEGACY_TOP, encoding: 'utf8', env: { ...process.env, ALFRED_CODE_WORKSPACE: '1' } });
    const lines = out.split('\n').filter((l) => l.startsWith('!! legacy install:'));
    assert.deepStrictEqual(lines, [
        '!! legacy install: hooked - run /alfred-code:init there',
        '!! legacy install: mixed - run /alfred-code:init there',
        '!! legacy install: renamed - run /alfred-code:init there',
    ]);
});

test('the walk reads those lines, and the close names them', () =>
{
    assert.match(flat(body('update-walk')), /\^!! legacy install: '/, 'the plan grep keeps the lines in view');
    const close = flat(body('update-close'));
    assert.match(close, /each `!! legacy install: <folder> - run \/alfred-code:init there` line of `\$TMP\/plan\.txt`, verbatim/);
});
