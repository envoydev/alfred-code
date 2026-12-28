// Layered native rules, Task 2: the picked rules written to .claude/rules as marked files (install/native-rules.mts).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { MARKER, CHILD_WINS_LINE } from '../scripts/install/native-rules-constants.mts';
import * as nativeImport from '../scripts/install/native-rules.mts';
import { seedRun, POSIX_ONLY, outAt, stepAt } from '../scripts/seed-sandbox.mts';
import { RULE_SEL } from './install-store-fixture.mts';

// The members of ./install/native-rules.mts this file uses, typed by hand: the module is plain JavaScript whose inferred
// types do not hold in a test that feeds it hostile and partial input.
interface NativeResult { written: string[]; updated: string[]; kept: string[]; skipped: string[]; stale: string[] }
interface PruneResult { removed: string[]; kept: string[] }
type SourceOf = (name: string) => string | null;
interface NativeRules
{
    withMarker(text: string): string;
    hasMarker(text: string): boolean;
    writeNative(options: { projectRoot: string; names: string[]; sourceOf: SourceOf; log: (line: string) => void }): NativeResult;
    pruneNative(options: { projectRoot: string; keep: string[]; childName: string | null; shipped: string[]; sourceOf: SourceOf; log: (line: string) => void }): PruneResult;
    nativeNames(options: { projectRoot: string; library: { rules: Record<string, string> }; ownPicks: string[]; memberPicks: string[]; chainRoots: string[]; child?: boolean }): string[];
    ensureChildWins(options: { projectRoot: string; hasChildren: boolean }): boolean;
    syncNative(options: { projectRoot: string; rulesDir: string; child: null | { holders: string[]; parentLines: string[] }; listedRules: string[]; heldRules: string[]; library: { rules: Record<string, string> }; shippedRules: string[]; hasChildren: boolean; serve?: boolean; tracked?: (rel: string) => boolean; writable?: (rel: string) => boolean; childTracked?: (rel: string) => boolean; keepAll?: boolean; log: (line: string) => void }): { written: string[]; updated: string[]; kept: string[]; removed: string[]; names: string[] };
}
const native = nativeImport as NativeRules;

const require = createRequire(import.meta.url);

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'native-rules-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

let seq = 0;
const project = (): string => { const root = path.join(TMP, `p-${seq++}`); fs.mkdirSync(path.join(root, '.claude', 'rules'), { recursive: true }); return root; };
const rulesAt = (root: string, file = ''): string => path.join(root, '.claude', 'rules', file);
const put = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
// A store with the named rules; sourceOf reads from it.
function store(root: string, rules: Record<string, string>): SourceOf
{
    const dir = path.join(root, '.alfred', 'stack', 'rules');
    for (const [name, text] of Object.entries(rules)) put(path.join(dir, `${name}.md`), text);
    return (name: string) => (fs.existsSync(path.join(dir, `${name}.md`)) ? path.join(dir, `${name}.md`) : null);
}

test('withMarker puts the line after the frontmatter and hasMarker reads it', () =>
{
    const text = native.withMarker('---\npaths: ["a"]\n---\nBody.');
    assert.ok(text.startsWith(`---\npaths: ["a"]\n---\n${MARKER}\n`), text);
    assert.ok(text.endsWith('Body.'));
    assert.strictEqual(native.hasMarker(text), true);
    const bare = native.withMarker('Body.\n');
    assert.strictEqual(bare, `${MARKER}\nBody.\n`);
    assert.strictEqual(native.hasMarker(bare), true);
    assert.strictEqual(native.hasMarker('---\npaths: ["a"]\n---\nBody.'), false);
    assert.strictEqual(native.hasMarker(`Body.\n${MARKER}\n`), false, 'the marker counts only as the first line after the frontmatter');
    assert.strictEqual(native.withMarker(text), text, 'a second call adds nothing');
});

test('withMarker keeps the text\'s own line endings', () =>
{
    const text = native.withMarker('---\r\npaths: ["a"]\r\n---\r\nBody.\r\n');
    assert.ok(text.startsWith(`---\r\npaths: ["a"]\r\n---\r\n${MARKER}\r\nBody.`), JSON.stringify(text));
    assert.strictEqual(native.hasMarker(text), true);
});

test('writeNative writes a picked rule with the marker and rewrites nothing on a re-run', () =>
{
    const root = project();
    const sourceOf = store(root, { 'typescript-conventions': '---\npaths: ["**/*.ts"]\n---\nUse strict.\n', 'alfred-security': 'Be safe.\n' });
    const logs: string[] = [];
    const names = ['typescript-conventions', 'alfred-security'];
    const first = native.writeNative({ projectRoot: root, names, sourceOf, log: (l: string) => logs.push(l) });
    assert.deepStrictEqual(first, { written: names, updated: [], kept: [], skipped: [], stale: [] });
    assert.strictEqual(fs.readFileSync(rulesAt(root, 'alfred-security.md'), 'utf8'), `${MARKER}\nBe safe.\n`);
    assert.strictEqual(fs.readFileSync(rulesAt(root, 'typescript-conventions.md'), 'utf8'),
        `---\npaths: ["**/*.ts"]\n---\n${MARKER}\nUse strict.\n`);
    const before = fs.statSync(rulesAt(root, 'alfred-security.md')).mtimeMs;
    const second = native.writeNative({ projectRoot: root, names, sourceOf, log: (l: string) => logs.push(l) });
    assert.deepStrictEqual(second, { written: [], updated: [], kept: [], skipped: [], stale: [] });
    assert.strictEqual(fs.statSync(rulesAt(root, 'alfred-security.md')).mtimeMs, before, 'the file is not rewritten');
    assert.deepStrictEqual(logs, []);
});

test('writeNative rewrites a marked file whose store text moved on and says updated', () =>
{
    const root = project();
    const sourceOf = store(root, { a: 'one\n' });
    native.writeNative({ projectRoot: root, names: ['a'], sourceOf, log: () => {} });
    const source = sourceOf('a');
    assert.ok(source !== null);
    fs.writeFileSync(source, 'two\n');
    const result = native.writeNative({ projectRoot: root, names: ['a'], sourceOf, log: () => {} });
    assert.deepStrictEqual(result, { written: [], updated: ['a'], kept: [], skipped: [], stale: [] });
    assert.strictEqual(fs.readFileSync(rulesAt(root, 'a.md'), 'utf8'), `${MARKER}\ntwo\n`);
});

test('a rule file without the marker is the user\'s: kept and named', () =>
{
    const root = project();
    const sourceOf = store(root, { 'typescript-conventions': 'stack text\n' });
    put(rulesAt(root, 'typescript-conventions.md'), 'mine');
    const logs: string[] = [];
    const result = native.writeNative({ projectRoot: root, names: ['typescript-conventions'], sourceOf, log: (l: string) => logs.push(l) });
    assert.deepStrictEqual(result, { written: [], updated: [], kept: ['typescript-conventions'], skipped: [], stale: [] });
    assert.strictEqual(fs.readFileSync(rulesAt(root, 'typescript-conventions.md'), 'utf8'), 'mine');
    assert.strictEqual(logs.length, 1);
    const [logged] = logs;
    assert.ok(logged !== undefined);
    assert.match(logged, /rule kept, yours: \.claude\/rules\/typescript-conventions\.md/);
    assert.strictEqual(logged, '  !! rule kept, yours: .claude/rules/typescript-conventions.md - it has no alfred-code marker, so the stack\'s typescript-conventions is not written over it');
});

test('writeNative skips a name the store has no file for', () =>
{
    const root = project();
    const result = native.writeNative({ projectRoot: root, names: ['ghost'], sourceOf: () => null, log: () => {} });
    assert.deepStrictEqual(result, { written: [], updated: [], kept: [], skipped: [], stale: [] });
    assert.ok(!fs.existsSync(rulesAt(root, 'ghost.md')));
});

test('writeNative never writes through a link at a rule path', (t) =>
{
    const root = project();
    const sourceOf = store(root, { a: 'stack\n' });
    const elsewhere = path.join(TMP, `target-${seq++}.md`);
    fs.writeFileSync(elsewhere, 'outside');
    try { fs.symlinkSync(elsewhere, rulesAt(root, 'a.md')); }
    catch { t.skip('no link rights on this host'); return; }
    const result = native.writeNative({ projectRoot: root, names: ['a'], sourceOf, log: () => {} });
    assert.deepStrictEqual(result.kept, ['a']);
    assert.strictEqual(fs.readFileSync(elsewhere, 'utf8'), 'outside');
});

test('pruneNative removes a marked rule no longer picked and leaves an unmarked one', () =>
{
    const root = project();
    put(rulesAt(root, 'old.md'), `${MARKER}\nold\n`);
    put(rulesAt(root, 'notes.md'), 'my notes\n');
    put(rulesAt(root, 'kept.md'), `${MARKER}\nstill picked\n`);
    const logs: string[] = [];
    const result = native.pruneNative({ projectRoot: root, keep: ['kept'], childName: null, shipped: [], sourceOf: () => null, log: (l: string) => logs.push(l) });
    assert.deepStrictEqual(result, { removed: ['old'], kept: [] });
    assert.ok(!fs.existsSync(rulesAt(root, 'old.md')));
    assert.strictEqual(fs.readFileSync(rulesAt(root, 'notes.md'), 'utf8'), 'my notes\n');
    assert.ok(fs.existsSync(rulesAt(root, 'kept.md')));
    assert.match(logs.join('\n'), /rule removed: \.claude\/rules\/old\.md/);
});

test('a <child>.<rule>.md that is not the stack\'s text stays', () =>
{
    const root = project();
    const sourceOf = store(root, { 'alfred-security': 'stack text\n' });
    put(rulesAt(root, 'api.alfred-security.md'), 'what the user wrote\n');
    const logs: string[] = [];
    const result = native.pruneNative({ projectRoot: root, keep: [], childName: 'api', shipped: ['alfred-security'], sourceOf, log: (l: string) => logs.push(l) });
    assert.deepStrictEqual(result, { removed: [], kept: ['api.alfred-security'] });
    assert.strictEqual(fs.readFileSync(rulesAt(root, 'api.alfred-security.md'), 'utf8'), 'what the user wrote\n');
    assert.match(logs.join('\n'), /rule kept, yours: \.claude\/rules\/api\.alfred-security\.md/);
});

test('a <child>.<rule>.md at the stack\'s text goes', () =>
{
    const root = project();
    const sourceOf = store(root, { 'alfred-security': 'stack text\n', 'alfred-navigation': 'nav\n' });
    put(rulesAt(root, 'api.alfred-security.md'), 'stack text\n');
    put(rulesAt(root, 'api.alfred-navigation.md'), `${MARKER}\nnav\n`);
    put(rulesAt(root, 'api.not-shipped.md'), 'stack text\n');
    const result = native.pruneNative({ projectRoot: root, keep: [], childName: 'api', shipped: ['alfred-security', 'alfred-navigation'], sourceOf, log: () => {} });
    assert.deepStrictEqual(result.removed.sort(), ['api.alfred-navigation', 'api.alfred-security']);
    assert.ok(!fs.existsSync(rulesAt(root, 'api.alfred-security.md')));
    assert.ok(!fs.existsSync(rulesAt(root, 'api.alfred-navigation.md')));
    assert.ok(fs.existsSync(rulesAt(root, 'api.not-shipped.md')), 'a rule the stack does not ship is not the stack\'s');
});

test('pruneNative leaves the <child>.<rule>.md alone in a project that is no child', () =>
{
    const root = project();
    const sourceOf = store(root, { 'alfred-security': 'stack text\n' });
    put(rulesAt(root, 'api.alfred-security.md'), 'stack text\n');
    const result = native.pruneNative({ projectRoot: root, keep: [], childName: null, shipped: ['alfred-security'], sourceOf, log: () => {} });
    assert.deepStrictEqual(result, { removed: [], kept: [] });
    assert.ok(fs.existsSync(rulesAt(root, 'api.alfred-security.md')));
});

test('nativeNames: a child writes only its own picks the root does not hold; a root leaves out member-only picks', () =>
{
    const top = project();
    const kid = project();
    put(rulesAt(top, 'shared.md'), `${MARKER}\nx\n`);
    const library = { rules: { 'alfred-security': 'h1', shared: 'h2', mine: 'h3', 'member-only': 'h4', both: 'h5' } };
    const asRoot = native.nativeNames({ projectRoot: top, library, ownPicks: ['rule/both'], memberPicks: ['rule/member-only', 'rule/both'], chainRoots: [] });
    assert.deepStrictEqual(asRoot.sort(), ['alfred-security', 'both', 'mine', 'shared']);
    const asKid = native.nativeNames({ projectRoot: kid, library, ownPicks: ['rule/shared', 'rule/mine', 'skill/x'], memberPicks: [], chainRoots: [top] });
    assert.deepStrictEqual(asKid, ['mine'], 'shared is held natively above, a skill pick is no rule, the inherited rules are the root\'s');
    const spaced = native.nativeNames({ projectRoot: kid, library, ownPicks: ['rule mine'], memberPicks: [], chainRoots: [top] });
    assert.deepStrictEqual(spaced, ['mine'], 'the stamp reader\'s `rule <name>` spelling reads too');
});

test('nativeNames: a rule only the child names but no store holds is not asked of the library', () =>
{
    const kid = project();
    const names = native.nativeNames({ projectRoot: kid, library: { rules: {} }, ownPicks: ['rule/mine'], memberPicks: [], chainRoots: [], child: true });
    assert.deepStrictEqual(names, ['mine'], 'the caller\'s sourceOf decides whether a store text exists');
});

test('the root awareness rule carries the child-wins line once', () =>
{
    const root = project();
    const file = rulesAt(root, 'alfred-awareness.md');
    put(file, '---\ndescription: Project awareness\n---\n\n# Project awareness\n\nBody.\n');
    assert.strictEqual(native.ensureChildWins({ projectRoot: root, hasChildren: true }), true);
    const text = fs.readFileSync(file, 'utf8');
    assert.ok(text.startsWith(`---\ndescription: Project awareness\n---\n${CHILD_WINS_LINE}\n\n# Project awareness`), text);
    assert.strictEqual(native.ensureChildWins({ projectRoot: root, hasChildren: true }), false, 'a second call changes nothing');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), text);
    assert.strictEqual(text.split(CHILD_WINS_LINE).length - 1, 1);
    assert.strictEqual(native.ensureChildWins({ projectRoot: root, hasChildren: false }), true, 'the line goes when no child is listed');
    assert.ok(!fs.readFileSync(file, 'utf8').includes(CHILD_WINS_LINE));
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '---\ndescription: Project awareness\n---\n\n# Project awareness\n\nBody.\n');
});

test('a standalone project\'s awareness rule has none', () =>
{
    const root = project();
    const file = rulesAt(root, 'alfred-awareness.md');
    const original = '---\ndescription: Project awareness\n---\n\n# Project awareness\n';
    put(file, original);
    assert.strictEqual(native.ensureChildWins({ projectRoot: root, hasChildren: false }), false);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), original);
    assert.strictEqual(native.ensureChildWins({ projectRoot: project(), hasChildren: true }), false, 'no awareness rule, nothing to do');
});

// The capture's writer and the installer write the same bytes, so a later capture keeps the line and an update adds it.
const AWARENESS_SCRIPT = path.join(import.meta.dirname, '..', 'stack', 'skills', 'capture-awareness', 'scripts', 'awareness-state.js');
function awarenessProject({ children }: { children: string[] | null }): string
{
    const root = project();
    put(path.join(root, '.alfred', 'docs', 'awareness', 'AGENTS-AWARENESS.md'), 'x\n');
    if (children) put(path.join(root, '.alfred', 'workspace.json'), JSON.stringify({ children }));
    return root;
}

test('the capture\'s rule writer adds the child-wins line when a child is listed, and the installer\'s bytes match it', () =>
{
    const { composeAwarenessRule } = require(AWARENESS_SCRIPT) as typeof import('../stack/skills/capture-awareness/scripts/awareness-state.js');
    const withKid = composeAwarenessRule({ projectRoot: awarenessProject({ children: ['api'] }), docs: '.alfred/docs' }).text;
    const alone = composeAwarenessRule({ projectRoot: awarenessProject({ children: [] }), docs: '.alfred/docs' }).text;
    const noRecord = composeAwarenessRule({ projectRoot: awarenessProject({ children: null }), docs: '.alfred/docs' }).text;
    assert.ok(withKid !== null);
    assert.ok(alone !== null);
    assert.ok(noRecord !== null);
    assert.ok(withKid.startsWith(`---\ndescription: Project awareness - generated by /capture-awareness; edit via a re-run, not by hand.\n---\n${CHILD_WINS_LINE}\n\n# Project awareness`), withKid.slice(0, 260));
    assert.ok(!alone.includes(CHILD_WINS_LINE) && !noRecord.includes(CHILD_WINS_LINE));
    const root = project();
    put(rulesAt(root, 'alfred-awareness.md'), alone);
    assert.strictEqual(native.ensureChildWins({ projectRoot: root, hasChildren: true }), true);
    assert.strictEqual(fs.readFileSync(rulesAt(root, 'alfred-awareness.md'), 'utf8'), withKid, 'the installer adds the line where the writer would');
});

// A project whose store holds alfred-a.md and alfred-b.md, with .claude/rules/alfred-a.md a marked native copy and mine.md the user's.
function syncFixture(): { root: string; opts: (log: (line: string) => void) => Parameters<NativeRules['syncNative']>[0] }
{
    const root = project();
    store(root, { 'alfred-a': 'Rule A.\n', 'alfred-b': 'Rule B.\n' });
    put(rulesAt(root, 'alfred-a.md'), native.withMarker('Rule A.\n'));
    put(rulesAt(root, 'mine.md'), 'Mine.\n');
    const opts = (log: (line: string) => void) => ({ projectRoot: root, rulesDir: path.join(root, '.alfred', 'stack', 'rules'), child: null, listedRules: ['alfred-a', 'alfred-b'], heldRules: [],
        library: { rules: { 'alfred-a': 'x', 'alfred-b': 'x' } }, shippedRules: ['alfred-a', 'alfred-b'], hasChildren: false, log });
    return { root, opts };
}

test('syncNative: serve false writes no native copy and removes the marked ones', () =>
{
    const { root, opts } = syncFixture(); const lines: string[] = [];
    const done = native.syncNative({ ...opts((l) => lines.push(l)), serve: false });
    assert.ok(!fs.existsSync(rulesAt(root, 'alfred-a.md')));
    assert.ok(!fs.existsSync(rulesAt(root, 'alfred-b.md')));
    assert.strictEqual(fs.readFileSync(rulesAt(root, 'mine.md'), 'utf8'), 'Mine.\n', 'the user\'s rule is untouched');
    assert.deepStrictEqual(done.removed, ['alfred-a']);
    assert.deepStrictEqual(done.written, []);
    assert.ok(lines.some((l) => l.includes('Claude Code is not served here (ALFRED_CODE_AGENTS)')), lines.join('\n'));
});

test('syncNative: serve true after false writes them again, and an absent serve reads true', () =>
{
    const { root, opts } = syncFixture();
    native.syncNative({ ...opts(() => {}), serve: false });
    const done = native.syncNative({ ...opts(() => {}), serve: true });
    assert.deepStrictEqual([...done.written].sort(), ['alfred-a', 'alfred-b']);
    assert.ok(native.hasMarker(fs.readFileSync(rulesAt(root, 'alfred-a.md'), 'utf8')));
    const again = syncFixture();
    assert.deepStrictEqual([...native.syncNative(again.opts(() => {})).written].sort(), ['alfred-b'], 'no serve flag: as before, the missing copy is written');
});

test('syncNative: serve false removes the marked copies even where the store was not made', () =>
{
    const { root, opts } = syncFixture();
    const done = native.syncNative({ ...opts(() => {}), rulesDir: path.join(root, '.claude', 'rules'), serve: false });
    assert.deepStrictEqual(done.removed, ['alfred-a']);
    assert.strictEqual(fs.readFileSync(rulesAt(root, 'mine.md'), 'utf8'), 'Mine.\n', 'the user\'s rule is untouched');
});

test('syncNative: serve false in a child removes <child>.<rule>.md at the stack text and keeps and names one at other text', () =>
{
    const root = project();
    const sourceOf = store(root, { 'alfred-a': 'Rule A.\n', 'alfred-b': 'Rule B.\n' });
    assert.ok(sourceOf('alfred-a'));
    const child = path.join(root, 'api');
    fs.mkdirSync(path.join(child, '.claude', 'rules'), { recursive: true });
    put(rulesAt(child, 'api.alfred-a.md'), 'Rule A.\n');
    put(rulesAt(child, 'api.alfred-b.md'), 'what the user wrote\n');
    const lines: string[] = [];
    const done = native.syncNative({ projectRoot: child, rulesDir: path.join(child, '.alfred', 'stack', 'rules'), child: { holders: [root], parentLines: [] }, listedRules: ['alfred-a', 'alfred-b'], heldRules: [],
        library: { rules: { 'alfred-a': 'x', 'alfred-b': 'x' } }, shippedRules: ['alfred-a', 'alfred-b'], hasChildren: false, serve: false, log: (l) => lines.push(l) });
    assert.deepStrictEqual(done.removed, ['api.alfred-a']);
    assert.deepStrictEqual(done.kept, ['api.alfred-b']);
    assert.ok(!fs.existsSync(rulesAt(child, 'api.alfred-a.md')));
    assert.strictEqual(fs.readFileSync(rulesAt(child, 'api.alfred-b.md'), 'utf8'), 'what the user wrote\n');
    assert.match(lines.join('\n'), /rule kept, yours: \.claude\/rules\/api\.alfred-b\.md/);
});

const KEPT_TRACKED = '  rule kept: .claude/rules/alfred-a.md - git tracks it, or could not say it does not - the team\'s copy stays';

test('pruneUnserved keeps and names a tracked marked copy', () =>
{
    const { root, opts } = syncFixture(); const lines: string[] = []; const asked: string[] = [];
    const done = native.syncNative({ ...opts((l) => lines.push(l)), serve: false, tracked: (rel) => { asked.push(rel); return true; } });
    assert.deepStrictEqual(asked, ['.claude/rules/alfred-a.md']);
    assert.deepStrictEqual(done.removed, []);
    assert.ok(!done.kept.includes('alfred-a'), 'the team\'s copy is not counted as kept, yours');
    assert.ok(lines.includes(KEPT_TRACKED), lines.join('\n'));
    assert.ok(fs.existsSync(rulesAt(root, 'alfred-a.md')));
});

test('pruneUnserved with tracked: () => false removes the marked copy as today', () =>
{
    const { root, opts } = syncFixture(); const lines: string[] = [];
    const done = native.syncNative({ ...opts((l) => lines.push(l)), serve: false, tracked: () => false });
    assert.deepStrictEqual(done.removed, ['alfred-a']);
    assert.ok(!fs.existsSync(rulesAt(root, 'alfred-a.md')));
    assert.ok(lines.some((l) => l.startsWith('rule removed: .claude/rules/alfred-a.md - ')), lines.join('\n'));
});

test('syncNative skips a copy whose path git does not ignore', () =>
{
    const { root, opts } = syncFixture(); const asked: string[] = [];
    const done = native.syncNative({ ...opts(() => {}), writable: (rel) => { asked.push(rel); return false; } });
    assert.deepStrictEqual(done.written, []);
    assert.ok(!fs.existsSync(rulesAt(root, 'alfred-b.md')));
    assert.deepStrictEqual(asked, ['.claude/rules/alfred-b.md'], 'the unchanged copy needs no answer');
});

// A developer's value served where the team's is not: an unpicked copy the team commits is not deleted either.
test('syncNative served: a tracked marked copy the project no longer picks stays', () =>
{
    const { root, opts } = syncFixture(); const lines: string[] = [];
    put(rulesAt(root, 'alfred-old.md'), native.withMarker('Old.\n'));
    const done = native.syncNative({ ...opts((l) => lines.push(l)), tracked: () => true });
    assert.deepStrictEqual(done.removed, []);
    assert.ok(fs.existsSync(rulesAt(root, 'alfred-old.md')), lines.join('\n'));
});

// A child's `<child>.<rule>.md` at the stack's text is removed by its own path, which no marked-copy answer covers.
test('syncNative: childTracked keeps a child copy at the stack text, and keepAll removes nothing and names nothing', () =>
{
    for (const extra of [{ childTracked: () => true }, { keepAll: true }])
    {
        const root = project();
        store(root, { 'alfred-a': 'Rule A.\n' });
        const child = path.join(root, 'api');
        put(rulesAt(child, 'api.alfred-a.md'), 'Rule A.\n');
        put(rulesAt(child, 'alfred-a.md'), native.withMarker('Rule A.\n'));
        const lines: string[] = [];
        const options = { projectRoot: child, rulesDir: path.join(child, '.alfred', 'stack', 'rules'), child: { holders: [root], parentLines: [] }, listedRules: [], heldRules: [],
            library: { rules: { 'alfred-a': 'x' } }, shippedRules: ['alfred-a'], hasChildren: false, serve: false, tracked: () => false, log: (l: string) => lines.push(l) };
        const done = native.syncNative({ ...options, ...extra });
        assert.ok(fs.existsSync(rulesAt(child, 'api.alfred-a.md')), lines.join('\n'));
        assert.strictEqual(fs.existsSync(rulesAt(child, 'alfred-a.md')), 'keepAll' in extra);
        assert.deepStrictEqual(done.kept, []);
        assert.strictEqual(lines.some((l) => l.includes('api.alfred-a.md - git tracks it')), 'childTracked' in extra, lines.join('\n'));
    }
});

// Agent targets, Task 8: the whole run. A left-out Claude Code takes the marked copies out, keeps the store and the user's file, and adding it back writes them again.
const markedIn = (repo: string): string[] => fs.readdirSync(path.join(repo, '.claude', 'rules')).filter((f) => f.endsWith('.md') && native.hasMarker(fs.readFileSync(path.join(repo, '.claude', 'rules', f), 'utf8'))).sort();
test('a whole run: Claude Code left out removes the marked rule copies, keeps the store and the user\'s rule; adding it back writes them', POSIX_ONLY, () =>
{
    const r = seedRun(['install', 'update', 'update'], RULE_SEL, {
        args: [['--scope', 'project'], ['--scope', 'project', '--installed-only', '--agents', 'cursor'], ['--scope', 'project', '--installed-only', '--agents', 'claude,cursor']],
        each: (repo: string, i: number) => { if (i === 0) put(rulesAt(repo, 'mine.md'), 'Mine.\n'); return { marked: markedIn(repo), mine: fs.readFileSync(rulesAt(repo, 'mine.md'), 'utf8') === 'Mine.\n', store: fs.readdirSync(path.join(repo, '.alfred', 'stack', 'rules')).length }; },
    });
    const steps = r.steps as { marked: string[]; mine: boolean; store: number }[];
    assert.ok(stepAt(steps, 0).marked.length > 0, 'the first run writes native copies');
    assert.deepStrictEqual(stepAt(steps, 1).marked, []);
    assert.ok(stepAt(steps, 1).mine && stepAt(steps, 1).store > 0);
    assert.match(outAt(r.outs, 1), /rule removed: \.claude\/rules\/.+ - Claude Code is not served here \(ALFRED_CODE_AGENTS\)/);
    assert.deepStrictEqual(stepAt(steps, 2).marked, stepAt(steps, 0).marked);
});

// A rule held twice - an edited, unmarked copy in .claude/rules beside the store's - is named by writeNative while Claude Code is served. With it left
// out nothing writes a native copy, so the file is the user's only: reported once as kept, with no held-twice line (nothing loads it as a second copy).
test('a whole run: Claude Code left out with a held-twice rule reports it once and prints no held line', POSIX_ONLY, () =>
{
    const edited: string[] = [];
    const r = seedRun(['install', 'update', 'update'], RULE_SEL, {
        args: [['--scope', 'project'],
            (repo: string) => { const name = markedIn(repo)[0] as string; edited.push(name); put(rulesAt(repo, name), 'edited by the user\n'); return ['--scope', 'project', '--installed-only']; },
            ['--scope', 'project', '--installed-only', '--agents', 'cursor']],
        each: (repo: string, i: number) => (i === 2 ? fs.readFileSync(rulesAt(repo, edited[0] as string), 'utf8') : ''),
    });
    const name = (edited[0] as string).replace(/\.md$/, '');
    assert.match(outAt(r.outs, 1), new RegExp(`!! rule kept, yours: \\.claude/rules/${name}\\.md`), 'served: writeNative names the file');
    assert.doesNotMatch(outAt(r.outs, 2), /is held in \.claude\/rules too/);
    const report = outAt(r.outs, 2).split('\n').find((l) => l.startsWith('==> report:')) || '';
    assert.strictEqual(report.match(new RegExp(`(?<![-\\w])rule ${name}(?![-\\w])`, 'g'))?.length, 1, report);   // not the `cursor-rule` item of the same name
    assert.strictEqual(stepAt(r.steps, 2), 'edited by the user\n', 'the user\'s file stays as it was');
});
