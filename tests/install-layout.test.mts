// THE 2.8.0 LAYOUT MOVE (docs.migrateLayout, stack/hooks/layout.mts LAYOUT_MOVES): an older project's hook state and ledgers
// leave the docs root for the data root's state/ and statistics/, its working papers gather under work/ and the quality
// loops' output under quality/. Each case builds the 2.7.0 layout in a temp git repo and reads the tree back: tracked
// docs move as git renames, a clash keeps the old file, any failure puts every file back, a second run changes nothing.

import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import * as docs from '../scripts/install/docs.mts';

const require = createRequire(import.meta.url);
isolateHookSuite();

interface LayoutMove { from: string; base: string; to: string; rename?: Readonly<Record<string, string>>; lintOnly?: boolean }
interface LayoutOptions { projectRoot: string; docsPath: string; dataPath: string; log?: (message: string) => void; moves?: readonly LayoutMove[]; leave?: string[]; tail?: boolean; told?: string[] }
interface LayoutResult { moved: string[]; kept: string[]; removed: string[]; merged: string[]; untrackTold: string[] }
const migrateLayout = docs.migrateLayout as unknown as (options: LayoutOptions) => LayoutResult;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'install-layout-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
let seq = 0;
const git = (root: string, ...args: string[]): string => execFileSync('git', ['-c', 'user.email=t@example.invalid', '-c', 'user.name=t', ...args], { cwd: root, encoding: 'utf8' });
function repo(): string
{
    const root = path.join(TMP, `p-${seq++}`);
    fs.mkdirSync(root, { recursive: true });
    git(root, 'init', '-q');
    return root;
}
const put = (root: string, rel: string, text: string = `${rel}\n`): void => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const has = (root: string, rel: string): boolean => fs.existsSync(path.join(root, ...rel.split('/')));
const text = (root: string, rel: string): string => fs.readFileSync(path.join(root, ...rel.split('/')), 'utf8');
// Every file and folder under the project but .git, as `<rel>` / `<rel>/` with each file's bytes.
function tree(root: string): Record<string, string>
{
    const out: Record<string, string> = {};
    const walk = (dir: string): void =>
    {
        for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        {
            if (e.name === '.git') continue;
            const p = path.join(dir, e.name);
            const rel = path.relative(root, p).split(path.sep).join('/');
            if (e.isDirectory()) { out[`${rel}/`] = ''; walk(p); }
            else out[rel] = fs.readFileSync(p, 'utf8');
        }
    };
    walk(root);
    return out;
}
const migrate = (root: string, opts: Partial<LayoutOptions> = {}) =>
{
    const logs: string[] = [];
    const r = migrateLayout({ projectRoot: root, docsPath: '.alfred/docs', dataPath: '.alfred', log: (m: string) => logs.push(m), ...opts });
    return { ...r, logs };
};

// The 2.7.0 layout: one file in each of the fourteen old homes (an empty .branches/ the fourteenth).
const OLD = {
    'flow/APPROVAL': 'state/approvals/APPROVAL', 'flow/SECRET-READ-ALLOW': 'state/approvals/SECRET-READ-ALLOW',
    'flow/turn-check-x': 'state/sessions/turn-check-x', 'flow/compact-points.json': 'state/sessions/compact-points.json',
    'history/s1.json': 'state/history/s1.json', 'hook-blocks/s1.jsonl': 'statistics/hook-blocks/s1.jsonl',
    'tools-usage/s1.jsonl': 'statistics/tools-usage/s1.jsonl', 'usage-report/r1/REPORT.md': 'statistics/usage-report/r1/REPORT.md',
    'docs-log.jsonl': 'statistics/docs-log.jsonl',
    'plans/a.md': 'docs/work/plans/a.md', 'specs/s.md': 'docs/work/specs/s.md', 'diagnoses/d.md': 'docs/work/diagnoses/d.md',
    'cross-project-tasks/other.md': 'docs/work/cross-project-tasks/other.md', 'related-context/paper.md': 'docs/work/cross-project-tasks/paper.md',
    'test-coverage/COVERAGE.md': 'docs/quality/COVERAGE-QUALITY.md', 'test-coverage/raw/dotnet/x.xml': 'docs/quality/coverage-raw/dotnet/x.xml', 'loops/run.md': 'docs/quality/loops/run.md',
};
function oldLayout(root: string): void
{
    for (const rel of Object.keys(OLD)) put(root, `.alfred/docs/${rel}`);
    put(root, '.alfred/docs/architecture/ARCHITECTURE.md', '# arch\n');
    fs.mkdirSync(path.join(root, '.alfred', 'docs', '.branches'));
}

test('moves every old folder to its new home, byte for byte, and the old folders are gone', () =>
{
    const root = repo();
    oldLayout(root);
    const r = migrate(root);
    for (const [from, to] of Object.entries(OLD))
    {
        assert.ok(has(root, `.alfred/${to}`), `${from} -> .alfred/${to}\n${r.logs.join('\n')}`);
        assert.strictEqual(text(root, `.alfred/${to}`), `.alfred/docs/${from}\n`, `${to} holds the old bytes`);
    }
    for (const dir of ['flow', 'history', 'hook-blocks', 'tools-usage', 'usage-report', 'docs-log.jsonl', 'plans', 'specs', 'diagnoses',
        'cross-project-tasks', 'related-context', 'test-coverage', 'loops', '.branches'])
        assert.ok(!has(root, `.alfred/docs/${dir}`), `${dir} left the docs root`);
    assert.strictEqual(text(root, '.alfred/docs/architecture/ARCHITECTURE.md'), '# arch\n', 'a domain is not touched');
    assert.ok(r.logs.some((m) => /layout: \.alfred\/docs\/plans -> \.alfred\/docs\/work\/plans \(1 file\)/.test(m)), r.logs.join('\n'));
    assert.ok(r.logs.some((m) => /layout: removed empty \.branches\//.test(m)), r.logs.join('\n'));
    assert.strictEqual(r.kept.length, 0);
    assert.ok(r.moved.length >= 13 && r.removed.includes('.alfred/docs/.branches'), JSON.stringify(r));
});

test('splits flow/ by kind - a receipt the user\'s yes wrote is an approval, the rest session scratch', () =>
{
    const root = repo();
    for (const name of ['APPROVAL', 'COMMIT-GATE', 'PUSH-GATE', 'SECRET-READ-ALLOW', 'turn-check-x', 'compact-points.json', 'untracked-at-start-abc', 'COMPACT-STATE'])
        put(root, `.alfred/docs/flow/${name}`);
    const r = migrate(root);
    assert.deepStrictEqual(fs.readdirSync(path.join(root, '.alfred', 'state', 'approvals')).sort(), ['APPROVAL', 'COMMIT-GATE', 'PUSH-GATE', 'SECRET-READ-ALLOW']);
    assert.deepStrictEqual(fs.readdirSync(path.join(root, '.alfred', 'state', 'sessions')).sort(), ['COMPACT-STATE', 'compact-points.json', 'turn-check-x', 'untracked-at-start-abc']);
    assert.ok(r.logs.some((m) => /layout: \.alfred\/docs\/flow -> \.alfred\/state\/approvals \(4 files\)/.test(m)), r.logs.join('\n'));
    assert.ok(r.logs.some((m) => /layout: \.alfred\/docs\/flow -> \.alfred\/state\/sessions \(4 files\)/.test(m)), r.logs.join('\n'));
    assert.ok(!has(root, '.alfred/docs/flow'));
});

test('tracked docs move as git renames', () =>
{
    const root = repo();
    put(root, '.alfred/docs/plans/a.md', '# a\n');
    put(root, '.alfred/docs/specs/s.md', '# s\n');
    git(root, 'add', '.');
    git(root, 'commit', '-qm', 'docs');
    migrate(root);
    const status = git(root, 'status', '--porcelain').trim().split('\n').sort();
    assert.deepStrictEqual(status, ['R  .alfred/docs/plans/a.md -> .alfred/docs/work/plans/a.md', 'R  .alfred/docs/specs/s.md -> .alfred/docs/work/specs/s.md']);
});

test('merges related-context/ into work/cross-project-tasks/ and removes it', () =>
{
    const root = repo();
    put(root, '.alfred/docs/cross-project-tasks/api.md');
    put(root, '.alfred/docs/related-context/notes.md');
    put(root, '.alfred/docs/related-context/deep/more.md');
    migrate(root);
    for (const rel of ['api.md', 'notes.md', 'deep/more.md']) assert.ok(has(root, `.alfred/docs/work/cross-project-tasks/${rel}`), rel);
    assert.ok(!has(root, '.alfred/docs/related-context') && !has(root, '.alfred/docs/cross-project-tasks'));
});

test('a doc clash keeps the old file and names it - nothing is overwritten', () =>
{
    const root = repo();
    put(root, '.alfred/docs/plans/a.md', 'old\n');
    put(root, '.alfred/docs/plans/b.md', 'b\n');
    put(root, '.alfred/docs/work/plans/a.md', 'new\n');
    const r = migrate(root);
    assert.strictEqual(text(root, '.alfred/docs/work/plans/a.md'), 'new\n');
    assert.strictEqual(text(root, '.alfred/docs/plans/a.md'), 'old\n', 'the old one stays where it was');
    assert.strictEqual(text(root, '.alfred/docs/work/plans/b.md'), 'b\n', 'the rest of the folder still moves');
    assert.deepStrictEqual(r.kept, ['.alfred/docs/plans/a.md']);
    assert.ok(r.logs.some((m) => m.includes('layout: kept .alfred/docs/plans/a.md - .alfred/docs/work/plans/a.md already holds it')), r.logs.join('\n'));
});

test('an empty .branches/ is removed, a non-empty one kept', () =>
{
    const empty = repo();
    fs.mkdirSync(path.join(empty, '.alfred', 'docs', '.branches'), { recursive: true });
    fs.writeFileSync(path.join(empty, '.alfred', 'docs', '.branches', '.DS_Store'), '');
    const a = migrate(empty);
    assert.ok(!has(empty, '.alfred/docs/.branches'), 'OS litter alone is empty');
    assert.ok(a.logs.some((m) => /layout: removed empty \.branches\//.test(m)), a.logs.join('\n'));
    const full = repo();
    put(full, '.alfred/docs/.branches/feature/architecture/ARCHITECTURE.md');
    const b = migrate(full);
    assert.ok(has(full, '.alfred/docs/.branches/feature/architecture/ARCHITECTURE.md'), 'a doc version is never deleted');
    assert.ok(b.logs.some((m) => /layout: kept \.branches\/ - it holds doc versions, prune them first/.test(m)), b.logs.join('\n'));
    assert.deepStrictEqual(b.kept, ['.alfred/docs/.branches']);
});

test('a second run moves nothing and logs layout: current; a file an older hook wrote since moves on the next run', () =>
{
    const root = repo();
    oldLayout(root);
    migrate(root);
    const before = tree(root);
    const again = migrate(root);
    assert.deepStrictEqual(tree(root), before, 'nothing changed');
    assert.deepStrictEqual(again.logs, ['  layout: current']);
    assert.deepStrictEqual([again.moved, again.kept, again.removed], [[], [], []]);
    put(root, '.alfred/docs/flow/turn-check-late');
    const late = migrate(root);
    assert.ok(has(root, '.alfred/state/sessions/turn-check-late') && !has(root, '.alfred/docs/flow'), late.logs.join('\n'));
    const fresh = repo();
    assert.deepStrictEqual(migrate(fresh).logs, ['  layout: current'], 'a project with no docs root at all');
});

// Final review C2: an older hook still running beside a 2.8.0 one writes the old home while the new one writes the new,
// so both hold a ledger or a scratch file. Kept at the old path, that pair clashed on every run and the old folder never
// left; a ledger's rows are appended to the new file, any other state file keeps the new home's copy, a doc still clashes.
test('a ledger or scratch file at both homes merges into the new one; a second run is current', () =>
{
    const root = repo();
    put(root, '.alfred/docs/docs-log.jsonl', '{"old":1}\n');
    put(root, '.alfred/statistics/docs-log.jsonl', '{"new":1}\n');
    put(root, '.alfred/docs/hook-blocks/s1.jsonl', '{"old":2}\n');
    put(root, '.alfred/statistics/hook-blocks/s1.jsonl', '{"new":2}\n');
    put(root, '.alfred/docs/flow/compact-points.json', '{"old":3}\n');
    put(root, '.alfred/state/sessions/compact-points.json', '{"new":3}');
    put(root, '.alfred/docs/flow/APPROVAL', 'APPROVED - newer, by an older hook\n');
    put(root, '.alfred/state/approvals/APPROVAL', 'Completed: older\n');
    const past = new Date(Date.now() - 60_000);
    fs.utimesSync(path.join(root, '.alfred/state/approvals/APPROVAL'), past, past);
    const r = migrate(root);
    assert.strictEqual(text(root, '.alfred/statistics/docs-log.jsonl'), '{"new":1}\n{"old":1}\n', r.logs.join('\n'));
    assert.strictEqual(text(root, '.alfred/statistics/hook-blocks/s1.jsonl'), '{"new":2}\n{"old":2}\n');
    assert.strictEqual(text(root, '.alfred/state/sessions/compact-points.json'), '{"new":3}', 'the new home keeps its scratch file');
    assert.strictEqual(text(root, '.alfred/state/approvals/APPROVAL'), 'Completed: older\n', 'an old approval never replaces the new one');
    assert.ok(r.logs.includes('  layout: removed .alfred/docs/flow/APPROVAL - .alfred/state/approvals/APPROVAL is the copy the hooks read'), r.logs.join('\n'));
    for (const old of ['docs-log.jsonl', 'hook-blocks', 'flow']) assert.ok(!has(root, `.alfred/docs/${old}`), old);
    assert.deepStrictEqual(r.kept, [], r.logs.join('\n'));
    assert.ok(r.logs.some((m) => m === '  layout: merged .alfred/docs/docs-log.jsonl into .alfred/statistics/docs-log.jsonl'), r.logs.join('\n'));
    assert.deepStrictEqual(migrate(root).logs, ['  layout: current']);
});

test('a failure after a merge puts both copies of the ledger back as they were', () =>
{
    const root = repo();
    put(root, '.alfred/docs/docs-log.jsonl', '{"old":1}\n');
    put(root, '.alfred/statistics/docs-log.jsonl', '{"new":1}');
    put(root, '.alfred/docs/plans/a.md');
    const before = tree(root);
    const real = fs.renameSync;
    fs.renameSync = () => { throw new Error('EBUSY: the plan'); };
    try { assert.throws(() => migrate(root), /EBUSY: the plan/); }
    finally { fs.renameSync = real; }
    assert.deepStrictEqual(tree(root), before);
});

test('a failure on the third file puts the first two back and rethrows', () =>
{
    const root = repo();
    for (const rel of ['plans/a.md', 'plans/b.md', 'specs/c.md', 'flow/APPROVAL']) put(root, `.alfred/docs/${rel}`);
    const before = tree(root);
    const real = fs.renameSync;
    let calls = 0;
    fs.renameSync = (...args: Parameters<typeof fs.renameSync>) => { calls += 1; if (calls === 3) throw new Error('EBUSY: the third file'); return real(...args); };
    try { assert.throws(() => migrate(root), /EBUSY: the third file/); }
    finally { fs.renameSync = real; }
    assert.deepStrictEqual(tree(root), before, 'the tree equals the starting tree, no new folder left behind');
});

test('a docs root outside the data root - the state follows the data root', () =>
{
    const root = repo();
    put(root, 'docs/flow/APPROVAL');
    put(root, 'docs/hook-blocks/s.jsonl');
    put(root, 'docs/plans/a.md');
    const r = migrate(root, { docsPath: 'docs', dataPath: '.alfred' });
    assert.ok(has(root, '.alfred/state/approvals/APPROVAL'), r.logs.join('\n'));
    assert.ok(has(root, '.alfred/statistics/hook-blocks/s.jsonl'));
    assert.ok(has(root, 'docs/work/plans/a.md'));
    assert.ok(!has(root, 'docs/flow') && !has(root, 'docs/hook-blocks'));
});

test('tutorial/ moves to explanations/ (item 6); a file where a folder move expects a folder is left and named', () =>
{
    const root = repo();
    put(root, '.alfred/docs/tutorial/x.html', '<svg/>\n');
    const r = migrate(root);
    assert.strictEqual(text(root, '.alfred/docs/explanations/x.html'), '<svg/>\n');
    assert.ok(!fs.existsSync(path.join(root, '.alfred', 'docs', 'tutorial')), 'the emptied folder goes');
    assert.ok(r.logs.some((m) => m.includes('layout: .alfred/docs/tutorial -> .alfred/docs/explanations (1 file)')), r.logs.join('\n'));
    const file = repo();
    put(file, '.alfred/docs/tutorial', 'a file, not a folder\n');
    const f = migrate(file);
    assert.strictEqual(text(file, '.alfred/docs/tutorial'), 'a file, not a folder\n', 'left as it is');
    assert.deepStrictEqual(f.kept, ['.alfred/docs/tutorial']);
    assert.ok(f.logs.some((m) => m.includes('layout: kept .alfred/docs/tutorial - a file where a folder moving to .alfred/docs/explanations belongs')), f.logs.join('\n'));
    assert.ok(!f.logs.some((m) => m.includes('layout: current')), 'a kept file is no current layout');
});

// 2026-10-29: the coverage doc moves up into quality/ under a new name - a row's `rename` maps the first segment of each
// file under its folder (COVERAGE.md -> COVERAGE-QUALITY.md, raw/ -> coverage-raw/), and a file it does not map stays.
const RENAME = { 'COVERAGE.md': 'COVERAGE-QUALITY.md', raw: 'coverage-raw' };
const QMOVES = [{ from: 'quality/test-coverage', base: 'docs', to: 'quality', rename: RENAME }, { from: 'test-coverage', base: 'docs', to: 'quality', rename: RENAME }];

test('a rename row moves only the mapped entries', () =>
{
    const root = repo();
    put(root, '.alfred/docs/quality/test-coverage/COVERAGE.md', 'doc\n');
    put(root, '.alfred/docs/quality/test-coverage/raw/dotnet/cobertura.xml', '<x/>\n');
    put(root, '.alfred/docs/quality/test-coverage/NOTES.md', 'mine\n');
    const r = migrate(root, { moves: QMOVES });
    assert.strictEqual(text(root, '.alfred/docs/quality/COVERAGE-QUALITY.md'), 'doc\n');
    assert.strictEqual(text(root, '.alfred/docs/quality/coverage-raw/dotnet/cobertura.xml'), '<x/>\n');
    assert.strictEqual(text(root, '.alfred/docs/quality/test-coverage/NOTES.md'), 'mine\n', 'the unmapped file stays');
    assert.ok(!has(root, '.alfred/docs/quality/test-coverage/raw'), 'the emptied raw/ goes');
    assert.ok(r.logs.includes('  layout: kept .alfred/docs/quality/test-coverage/NOTES.md - no new home for it'), r.logs.join('\n'));
    assert.ok(r.kept.includes('.alfred/docs/quality/test-coverage/NOTES.md'));
});

test('a rename row: a tracked file moves with git mv', () =>
{
    const root = repo();
    put(root, '.alfred/docs/quality/test-coverage/COVERAGE.md', 'doc\n');
    git(root, 'add', '-A');
    git(root, 'commit', '-qm', 'doc');
    migrate(root, { moves: QMOVES });
    assert.match(git(root, 'status', '--porcelain'), /^R {2}\.alfred\/docs\/quality\/test-coverage\/COVERAGE\.md -> \.alfred\/docs\/quality\/COVERAGE-QUALITY\.md$/m);
});

test('a rename row: both homes present - the 2.8 doc moves, the pre-2.8 one is kept and named, nothing overwritten', () =>
{
    const root = repo();
    put(root, '.alfred/docs/quality/test-coverage/COVERAGE.md', 'the 2.8 doc\n');
    put(root, '.alfred/docs/test-coverage/COVERAGE.md', 'the pre-2.8 doc\n');
    const r = migrate(root, { moves: QMOVES });
    assert.strictEqual(text(root, '.alfred/docs/quality/COVERAGE-QUALITY.md'), 'the 2.8 doc\n', 'the first row wins');
    assert.strictEqual(text(root, '.alfred/docs/test-coverage/COVERAGE.md'), 'the pre-2.8 doc\n', 'kept where it is');
    assert.ok(r.logs.includes('  layout: kept .alfred/docs/test-coverage/COVERAGE.md - .alfred/docs/quality/COVERAGE-QUALITY.md already holds it'), r.logs.join('\n'));
});

test('a rename row: a second run is current', () =>
{
    const root = repo();
    put(root, '.alfred/docs/test-coverage/COVERAGE.md', 'doc\n');
    put(root, '.alfred/docs/test-coverage/raw/a.xml', '<a/>\n');
    migrate(root, { moves: QMOVES });
    assert.strictEqual(text(root, '.alfred/docs/quality/coverage-raw/a.xml'), '<a/>\n');
    assert.ok(!has(root, '.alfred/docs/test-coverage'), 'the emptied pre-2.8 folder goes');
    const before = tree(root);
    const again = migrate(root, { moves: QMOVES });
    assert.deepStrictEqual(again.logs, ['  layout: current']);
    assert.deepStrictEqual(tree(root), before);
});

test('a rename row: a failing move puts every file back', () =>
{
    const root = repo();
    put(root, '.alfred/docs/quality/test-coverage/COVERAGE.md', 'doc\n');
    put(root, '.alfred/docs/quality/test-coverage/raw/a.xml', '<a/>\n');
    const before = tree(root);
    const real = fs.renameSync;
    let calls = 0;
    fs.renameSync = (...args: Parameters<typeof fs.renameSync>) => { calls += 1; if (calls === 2) throw new Error('EACCES: the second file'); return real(...args); };
    try { assert.throws(() => migrate(root, { moves: QMOVES }), /EACCES: the second file/); }
    finally { fs.renameSync = real; }
    assert.deepStrictEqual(tree(root), before);
});

// The architecture map's row (spec 2026-10-29 2.1): lint 65 reads it, the general move skips it, and
// docs.migrateArchitecture runs it on its own with `leave` and `tail: false`.
const ARCH_ROW = { from: 'architecture', base: 'docs', to: 'awareness', rename: (require('../stack/hooks/layout.mts') as typeof import('../stack/hooks/layout.mts')).ARCH_RENAME };

test('a lintOnly row is skipped by migrateLayout', () =>
{
    const root = repo();
    put(root, '.alfred/docs/architecture/ARCHITECTURE.md', 'map\n');
    const before = tree(root);
    const r = migrate(root, { moves: [{ ...ARCH_ROW, lintOnly: true }] });
    assert.deepStrictEqual(tree(root), before);
    assert.deepStrictEqual(r.logs, ['  layout: current']);
    assert.ok((require('../stack/hooks/layout.mts') as { LAYOUT_MOVES: readonly LayoutMove[] }).LAYOUT_MOVES.some((m) => m.from === 'architecture' && m.lintOnly === true && m.to === 'awareness'), 'the shipped table carries it lint-only');
});

test('leave and tail: false keep the log to the moves', () =>
{
    const root = repo();
    put(root, '.alfred/docs/architecture/ARCHITECTURE.md', 'map\n');
    put(root, '.alfred/docs/architecture/watch.json', '{}\n');
    put(root, '.alfred/docs/.branches/b/preferences/X/y.md', 'y\n');
    const r = migrate(root, { moves: [ARCH_ROW], leave: ['watch.json'], tail: false });
    assert.strictEqual(text(root, '.alfred/docs/awareness/ARCHITECTURE-AWARENESS.md'), 'map\n');
    assert.strictEqual(text(root, '.alfred/docs/architecture/watch.json'), '{}\n', 'a left file stays');
    assert.deepStrictEqual(r.logs, ['  layout: .alfred/docs/architecture -> .alfred/docs/awareness (1 file)'], 'no kept line for watch.json, no .branches line');
    assert.deepStrictEqual(r.kept, []);
    const again = migrate(root, { moves: [ARCH_ROW], leave: ['watch.json'], tail: false });
    assert.deepStrictEqual(again.logs, [], 'an all-current call prints no layout: current');
});

// E-batch ab-C5: `git mv` keeps a moved state file tracked under the data root's ignored state/ and statistics/. The update
// never changes the index for it - a staged deletion, once committed, deletes the file from every teammate's checkout on
// their next pull - so each one is named once, with the command that stops tracking it, and recorded in the stamp.
const DATA_IGNORE = '/*\n!/.gitignore\n!/docs/\n';
const C5_LINE = (p: string): string => `  layout: ${p} is ignored state git still tracks - \`git rm --cached -- ${p}\` stops tracking it; committed, that deletes it from every teammate's checkout on their next pull`;
const c5Lines = (logs: string[]): string[] => logs.filter((l) => l.includes('is ignored state git still tracks'));
const lsFiles = (root: string): string[] => git(root, 'ls-files').split('\n').filter(Boolean);

test('ab-C5: a state file the layout move puts under an ignored path is named with its untrack command', () =>
{
    const root = repo();
    put(root, '.alfred/.gitignore', DATA_IGNORE);
    put(root, '.alfred/docs/history/s1.json');
    put(root, '.alfred/docs/plans/p.md');
    put(root, 'notes/own.md');
    git(root, 'add', '-f', '.');
    git(root, 'commit', '-qm', 'old layout');
    const r = migrate(root);
    assert.ok(has(root, '.alfred/state/history/s1.json') && has(root, '.alfred/docs/work/plans/p.md'), r.logs.join(' | '));
    assert.ok(lsFiles(root).includes('.alfred/state/history/s1.json'), 'still tracked - the update never untracks');
    assert.deepStrictEqual(git(root, 'diff', '--cached', '--name-status').split('\n').filter((l) => l.startsWith('D')), [], 'no staged deletion');
    assert.deepStrictEqual(c5Lines(r.logs), [C5_LINE('.alfred/state/history/s1.json')], r.logs.join(' | '));
    assert.deepStrictEqual(r.untrackTold, ['.alfred/state/history/s1.json']);
});

test('ab-C5: a project the 2.8 move already reached gets the line too, once', () =>
{
    const root = repo();
    put(root, '.alfred/.gitignore', DATA_IGNORE);
    put(root, '.alfred/state/approvals/APPROVAL');
    put(root, '.alfred/statistics/hook-blocks/s1.jsonl');
    put(root, '.alfred/docs/awareness/watch.json', '{}\n');
    git(root, 'add', '-f', '.');
    git(root, 'commit', '-qm', '2.8 layout');
    const first = migrate(root, { told: [] });
    assert.deepStrictEqual(c5Lines(first.logs), [C5_LINE('.alfred/state/approvals/APPROVAL'), C5_LINE('.alfred/statistics/hook-blocks/s1.jsonl')], first.logs.join(' | '));
    assert.ok(first.logs.includes('  layout: current'), 'nothing moved, so the layout is still said current');
    const second = migrate(root, { told: first.untrackTold });
    assert.deepStrictEqual(c5Lines(second.logs), [], 'said once');
    assert.deepStrictEqual(second.untrackTold, first.untrackTold, 'the record is carried');
    git(root, 'rm', '-q', '--cached', '--', '.alfred/state/approvals/APPROVAL');
    fs.rmSync(path.join(root, '.alfred/statistics/hook-blocks/s1.jsonl'));
    const third = migrate(root, { told: second.untrackTold });
    assert.deepStrictEqual(c5Lines(third.logs), []);
    assert.deepStrictEqual(third.untrackTold, [], 'an untracked or deleted path leaves the record');
});

test('ab-C5: a move that throws prints nothing', () =>
{
    const root = repo();
    put(root, '.alfred/.gitignore', DATA_IGNORE);
    put(root, '.alfred/state/approvals/APPROVAL');
    git(root, 'add', '-f', '.');
    git(root, 'commit', '-qm', 'state');
    put(root, '.alfred/docs/hook-blocks/a.jsonl');
    put(root, '.alfred/docs/hook-blocks/b.jsonl');
    const logs: string[] = [];
    const real = fs.renameSync;
    let calls = 0;
    fs.renameSync = function (this: unknown, ...a: Parameters<typeof fs.renameSync>) { calls += 1; if (calls === 2) throw Object.assign(new Error('busy'), { code: 'EBUSY' }); return real.apply(this, a); };
    let caught: unknown = null;
    try { migrateLayout({ projectRoot: root, docsPath: '.alfred/docs', dataPath: '.alfred', log: (m: string) => logs.push(m), told: [] }); }
    catch (err) { caught = err; }
    finally { fs.renameSync = real; }
    assert.ok(caught, 'the move throws');
    assert.ok(has(root, '.alfred/docs/hook-blocks/a.jsonl') && has(root, '.alfred/docs/hook-blocks/b.jsonl'), 'the rollback put both back');
    assert.deepStrictEqual(c5Lines(logs), [], logs.join(' | '));
});

test('ab-C5: the stamp writes, reads and drops the untrack-told line', () =>
{
    const stamp = require('../scripts/install/stamp-command.mts') as typeof import('../scripts/install/stamp-command.mts');
    const base = { repoUrl: 'https://example.invalid/r', ref: 'main', sha: 'abc', version: '3.7.1', installed: 'now', action: 'update', scope: 'project', hooks: [], alwaysRules: [] };
    const text = stamp.renderStamp({ ...base, untrackTold: ['.alfred/state/b', '.alfred/state/a', '.alfred/state/a', 'x,y'] });
    assert.match(text, /^untrack-told: \.alfred\/state\/a,\.alfred\/state\/b$/m, 'sorted, unique, a comma-holding path never recorded');
    assert.doesNotMatch(stamp.renderStamp({ ...base, untrackTold: [] }), /^untrack-told:/m, 'no line for an empty record');
    const root = repo();
    const file = path.join(root, 'alfred-code.stamp');
    fs.writeFileSync(file, text);
    assert.deepStrictEqual(stamp.readUntrackTold(file), ['.alfred/state/a', '.alfred/state/b']);
    assert.deepStrictEqual(stamp.readUntrackTold(path.join(root, 'none')), []);
});
