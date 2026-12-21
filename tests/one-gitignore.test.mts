// ONE .gitignore - the data root's (the user's ruling of 2026-10-13: 'Have only one gitignore in root folder, remove
// rest of git ignores'). The data root's file carries the docs rules for its versioning; the docs root's own file, the
// session history's, the run book's credentials one and the project memory folder's go when they hold exactly the
// stack's text and a stack file covers them. A docs root outside the data root keeps its own; serena's folder file is
// serena's (it writes one whenever none is there). Each case is read back through git itself, never the text alone.
// The project's sensitive data exists from the first install on, written only where git keeps it out.

import assert from 'node:assert';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRequire } from 'node:module';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { CLAUDE_IGNORE, CLAUDE_VERSIONING_IGNORE, CURSOR_VERSIONING_IGNORE } from '../scripts/install/agent-folders/constants.mts';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';

isolateHookSuite();
const require = createRequire(import.meta.url);

// The members of the four JavaScript modules this file uses, typed by hand: their inferred types do not hold in a test that
// feeds them partial input (a default of `() => {}` reads as the only shape, a destructured option as required).
type Log = (message: string) => unknown;
type Env = Record<string, string | undefined>;
interface IgnoreOptions { projectRoot: string; root: string; docsPath: string; mode?: string; scope?: string | undefined; linkedChild?: boolean; log?: Log }
interface DocsApi
{
    DOCS_IGNORE: Record<string, string>;
    DOCS_IGNORE_FORMER: string[];
    docsVersioningSeed(options: { projectRoot: string; docsPath: string }): string;
    ensureDataIgnore(options: IgnoreOptions): string;
    ensureDocsIgnore(options: { projectRoot: string; docsPath: string; mode: string; covered?: boolean; log?: Log }): string;
    pruneNestedIgnores(options: { projectRoot: string; root: string; docsPath: string; docsCovered?: boolean; dataCovered?: boolean; log?: Log }): string[];
    migrateLayout(options: { projectRoot: string; docsPath: string; dataPath: string; log?: Log }): unknown;
}
interface DataRootApi
{
    DATA_IGNORE_HEAD: string;
    SENSITIVE_DEFAULT: string;
    dataIgnoreText(options: { root: string; docsPath: string; mode?: string; scope?: string | undefined; linkedChild?: boolean; reinclude?: string[] }): string;
    ensureRootIgnore(options: { projectDir: string; root: string; env: Env }): string;
    ensureSensitiveFile(options: { projectDir: string; root: string; check?: () => boolean | null }): string;
    storeValues(content: Buffer): unknown;
}
// A workspace record: what `setParent` and `addChild` take and hand back is the module's own.
type WorkspaceRecord = unknown;
interface WorkspaceApi
{
    addChild(record: WorkspaceRecord, rel: string): WorkspaceRecord;
    setParent(record: WorkspaceRecord, rel: string): WorkspaceRecord;
    writeWorkspace(projectRoot: string, mutate: (record: WorkspaceRecord) => WorkspaceRecord, options?: { env?: Env }): { ok: boolean };
}
interface VariablesApi { FILE: string; set(projectRoot: string, pairs: string[], options: { env: Env; log: Log }): { refused: unknown[] } }
const docs = require('../scripts/install/docs.mts') as DocsApi;
const dataRoot = require('../stack/mcp/data-root.mts') as DataRootApi;
const wsLib = require('../scripts/install/workspace.mts') as WorkspaceApi;
const variablesLib = require('../scripts/install/variables.mts') as VariablesApi;

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'one-gitignore-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
let seq = 0;
function repo()
{
    const root = path.join(TMP, `p-${seq++}`);
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    execFileSync('git', ['init', '-q'], { cwd: root });
    return root;
}
const put = (root: string, rel: string, text = 'x\n'): void => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const status = (root: string): string[] => execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean).sort();
// Every .gitignore on disk, ignored or not (`git ls-files --others` cannot list one inside a folder the root ignores).
function ignores(root: string): string[]
{
    const out: string[] = [];
    const walk = (dir: string): void => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (e.name === '.git') continue; const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.name === '.gitignore') out.push(path.relative(root, p).split(path.sep).join('/')); } };
    walk(root);
    return out.sort();
}
// Since 2.8.0 the hooks' state and ledgers sit beside the docs, in the data root's state/ and statistics/ (stack/hooks/layout.mts);
// under the docs root only the run book's old credentials file and the awareness inventory stay machine-local.
const MACHINE = ['state/approvals/COMMIT-GATE', 'state/sessions/turn-check-s', 'state/history/s.json', 'statistics/hook-blocks/s.jsonl',
    'statistics/tools-usage/s.jsonl', 'statistics/docs-log.jsonl', 'statistics/usage-report/s1/raw.jsonl', 'statistics/usage-report/s1/REPORT.md',
    'docs/project-capabilities/credentials.local.env', 'docs/awareness/AGENTS-AWARENESS.md'];

test('git versioning: the data root file alone keeps the machine state out and the docs in', () =>
{
    const root = repo();
    assert.strictEqual(docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'git' }), 'written');
    for (const rel of [...MACHINE, 'docs/architecture/ARCHITECTURE.md', 'docs/work/plans/p.md', 'docs/quality/CODE-ASSESSMENT.md']) put(root, `.alfred/${rel}`);
    for (const rel of ['serena/cache/x', '.alfred-memory/memory.db', 'chrome-control/Cookies', '.sensitive-data']) put(root, `.alfred/${rel}`);
    assert.deepStrictEqual(status(root), ['?? .alfred/.gitignore', '?? .alfred/docs/architecture/ARCHITECTURE.md', '?? .alfred/docs/quality/CODE-ASSESSMENT.md',
        '?? .alfred/docs/work/plans/p.md']);
    assert.deepStrictEqual(ignores(root), ['.alfred/.gitignore'], 'one .gitignore in the whole tree');
    execFileSync('git', ['add', '.alfred/docs/architecture/ARCHITECTURE.md'], { cwd: root });
    assert.strictEqual(docs.docsVersioningSeed({ projectRoot: root, docsPath: '.alfred/docs' }), 'git', 'the seed still reads a committed root');
});

test('local versioning: the data root file keeps the docs out too, and the seed reads it back as local', () =>
{
    const root = repo();
    assert.strictEqual(docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'local' }), 'written');
    put(root, '.alfred/docs/architecture/ARCHITECTURE.md');
    put(root, '.alfred/.sensitive-data');
    assert.deepStrictEqual(status(root), ['?? .alfred/.gitignore']);
    assert.strictEqual(docs.docsVersioningSeed({ projectRoot: root, docsPath: '.alfred/docs' }), 'local');
});

test('a local root over docs git already tracks keeps them visible, the machine state still out, and says so', () =>
{
    const root = repo();
    put(root, '.alfred/docs/architecture/ARCHITECTURE.md');
    execFileSync('git', ['add', '.'], { cwd: root });
    const logs: string[] = [];
    docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'local', log: (m) => logs.push(m) });
    put(root, '.alfred/docs/architecture/NEW.md');
    put(root, '.alfred/state/approvals/APPROVAL');
    assert.ok(status(root).includes('?? .alfred/docs/architecture/NEW.md'), 'a new doc is not hidden');
    assert.ok(!status(root).some((l) => l.includes('state/')));
    assert.ok(logs.some((m) => /git tracks docs under \.alfred\/docs - they stay visible to git/.test(m)), logs.join(' | '));
});

// The pre-2.8.0 homes of the hooks' state stay out of git for the 2.x line (temp-project matrix, 2026-10-21): a session
// started before the update runs its old hooks and writes them again, and a hand-set root keeps them until its move is
// answered. With the lines dropped, `git add -A` under git versioning took an approval stamp and the block ledger.
const OLD_HOMES = ['flow/APPROVAL', 'flow/turn-check-s', 'hook-blocks/s.jsonl', 'tools-usage/s.jsonl', 'docs-log.jsonl', 'history/s.json',
    'usage-report/s1/raw.jsonl'];
test('2.8.0: the hooks\' pre-2.8.0 homes under the docs root stay out of git; a team\'s own doc beside them does not', () =>
{
    const inData = repo();
    docs.ensureDataIgnore({ projectRoot: inData, root: '.alfred', docsPath: '.alfred/docs', mode: 'git' });
    for (const rel of [...OLD_HOMES, 'history/decisions.md', 'work/plans/p.md']) put(inData, `.alfred/docs/${rel}`);
    assert.deepStrictEqual(status(inData), ['?? .alfred/.gitignore', '?? .alfred/docs/history/decisions.md', '?? .alfred/docs/work/plans/p.md']);
    const outside = repo();
    docs.ensureDataIgnore({ projectRoot: outside, root: '.alfred', docsPath: 'docs', mode: 'git' });
    docs.ensureDocsIgnore({ projectRoot: outside, docsPath: 'docs', mode: 'git' });
    for (const rel of [...OLD_HOMES, 'history/decisions.md']) put(outside, `docs/${rel}`);
    assert.deepStrictEqual(status(outside), ['?? .alfred/.gitignore', '?? docs/.gitignore', '?? docs/history/decisions.md']);
});

test('2.8.0: an update replaces the 2.7.0 git text in a docs root\'s own file - it is the stack\'s, not the project\'s', () =>
{
    const root = repo();
    const OLD = '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git); the hooks\' machine-local state is not\n'
        + '/flow/\n/hook-blocks/\n/history/\n/tools-usage/\n/.branches/\n/docs-log.jsonl\n'
        + '# the usage audit\'s raw transcript and ledger copies stay on this machine\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n'
        + '# the awareness capture\'s inventory names this machine\'s plugins\n/awareness/AGENTS-AWARENESS.md\n';
    assert.ok(docs.DOCS_IGNORE_FORMER.includes(OLD), 'the 2.7.0 text is a former text');
    put(root, 'docs/.gitignore', OLD);
    assert.strictEqual(docs.ensureDocsIgnore({ projectRoot: root, docsPath: 'docs', mode: 'git' }), 'replaced');
    assert.strictEqual(fs.readFileSync(path.join(root, 'docs', '.gitignore'), 'utf8'), docs.DOCS_IGNORE.git);
    assert.strictEqual(docs.ensureDocsIgnore({ projectRoot: root, docsPath: 'docs', mode: 'git' }), 'current');
});

// Audit 2026-10-21 Q-1 (ruling: keep the two personal docs out of git): one user's answer style and code taste are not
// the team's, so under git versioning both stay machine-local; the team's preferences docs beside them are committed.
const PERSONAL_DOCS = ['preferences/PERSONAL-PREFERENCES.md', 'preferences/PERSONAL-CODE-PREFERENCES.md'];
const TEAM_DOCS = ['preferences/GIT-PREFERENCES.md', 'preferences/ARCHITECTURE-PREFERENCES.md', 'preferences/PROJECT-CODE-PREFERENCES.md'];
test('Q-1: under git versioning the two personal preferences docs stay out of git; the other preferences docs do not', () =>
{
    const inData = repo();
    docs.ensureDataIgnore({ projectRoot: inData, root: '.alfred', docsPath: '.alfred/docs', mode: 'git' });
    for (const rel of [...PERSONAL_DOCS, ...TEAM_DOCS]) put(inData, `.alfred/docs/${rel}`);
    assert.deepStrictEqual(status(inData), ['?? .alfred/.gitignore', ...TEAM_DOCS.map((r) => `?? .alfred/docs/${r}`)].sort());
    const outside = repo();
    docs.ensureDocsIgnore({ projectRoot: outside, docsPath: 'docs', mode: 'git' });
    for (const rel of [...PERSONAL_DOCS, ...TEAM_DOCS]) put(outside, `docs/${rel}`);
    assert.deepStrictEqual(status(outside), ['?? docs/.gitignore', ...TEAM_DOCS.map((r) => `?? docs/${r}`)].sort());
});

test('Q-1: an update replaces the 2.8.0 git text in a docs root\'s own file, and the data root\'s file is rewritten', () =>
{
    const root = repo();
    const SHIPPED = '# alfred-code: the docs are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n'
        + '# the hooks\' state before 2.8.0, which a session started before the update still writes\n'
        + '/flow/\n/hook-blocks/\n/history/*.json\n/tools-usage/\n/docs-log.jsonl\n/usage-report/**/*.jsonl\n'
        + '# the run book\'s credentials file before 2026-10-13, which an older capture still writes\n/project-capabilities/credentials.local.env\n'
        + '# the awareness capture\'s inventory names this machine\'s plugins\n/awareness/AGENTS-AWARENESS.md\n';
    assert.ok(docs.DOCS_IGNORE_FORMER.includes(SHIPPED), 'the 2.8.0 text is a former text');
    put(root, 'docs/.gitignore', SHIPPED);
    assert.strictEqual(docs.ensureDocsIgnore({ projectRoot: root, docsPath: 'docs', mode: 'git' }), 'replaced');
    assert.strictEqual(fs.readFileSync(path.join(root, 'docs', '.gitignore'), 'utf8'), docs.DOCS_IGNORE.git);
    put(root, '.alfred/.gitignore', dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'git' }).replace(/^.*PERSONAL.*\n/gm, ''));
    assert.strictEqual(docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'git' }), 'replaced');
});

test('the launcher half writes the shape the settings name, absent-only', () =>
{
    const root = repo();
    fs.writeFileSync(path.join(root, '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_DOCS_VERSIONING: 'local' } }));
    assert.strictEqual(dataRoot.ensureRootIgnore({ projectDir: root, root: '.alfred', env: {} }), 'written');
    assert.strictEqual(fs.readFileSync(path.join(root, '.alfred', '.gitignore'), 'utf8'), dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'local' }));
    assert.strictEqual(dataRoot.ensureRootIgnore({ projectDir: root, root: '.alfred', env: {} }), 'present');
    const bare = repo();
    dataRoot.ensureRootIgnore({ projectDir: bare, root: '.alfred', env: {} });
    assert.match(fs.readFileSync(path.join(bare, '.alfred', '.gitignore'), 'utf8'), /^!\/docs\/$/m, 'no versioning set: the committed shape');
});

test('an update over a 2.4.0 layout removes every nested stack .gitignore once the data root file covers it, and a re-run is quiet', () =>
{
    for (const mode of ['git', 'local'])
    {
        const root = repo();
        put(root, '.alfred/.gitignore', '# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local; the docs under it follow ALFRED_CODE_DOCS_VERSIONING (their own .gitignore)\n/*\n!/.gitignore\n!/docs/\n');
        put(root, '.alfred/docs/.gitignore', docs.DOCS_IGNORE_FORMER[docs.DOCS_IGNORE_FORMER.length - 1]);
        put(root, '.alfred/docs/history/.gitignore', '*\n');
        put(root, '.alfred/docs/project-capabilities/.gitignore', 'credentials.local.env\n');
        put(root, '.alfred/.alfred-memory/.gitignore', '*\n');
        put(root, '.alfred/serena/.gitignore', '*\n');
        put(root, '.alfred/docs/history/s.json', '{}\n');
        put(root, '.alfred/docs/project-capabilities/credentials.local.env', 'K=v\n');
        const logs: string[] = [];
        const run = () =>
        {
            const data = docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode, log: (m) => logs.push(m) });
            const own = docs.ensureDocsIgnore({ projectRoot: root, docsPath: '.alfred/docs', mode, covered: true, log: (m) => logs.push(m) });
            const gone = docs.pruneNestedIgnores({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', docsCovered: true, dataCovered: true, log: (m) => logs.push(m) });
            // then the 2.8.0 layout move, as the update runs it: history/ joins the data root's state/
            docs.migrateLayout({ projectRoot: root, docsPath: '.alfred/docs', dataPath: '.alfred', log: (m) => logs.push(m) });
            return { data, own, gone };
        };
        const first = run();
        assert.strictEqual(first.data, 'replaced', mode);
        assert.strictEqual(first.own, 'removed', mode);
        assert.deepStrictEqual(first.gone.sort(), ['.alfred/.alfred-memory/.gitignore', '.alfred/docs/history/.gitignore', '.alfred/docs/project-capabilities/.gitignore'], mode);
        assert.deepStrictEqual(ignores(root), ['.alfred/.gitignore', '.alfred/serena/.gitignore'], `${mode}: the data root's file, and serena's own`);
        assert.ok(!status(root).some((l) => /history\/s\.json|credentials\.local\.env/.test(l)), `${mode}: what the nested files kept out stays out`);
        assert.deepStrictEqual(run(), { data: 'current', own: 'covered', gone: [] }, `${mode}: a re-run changes nothing`);
    }
});

test('a nested file holding the project\'s own text stays, and nothing goes while no stack file covers it', () =>
{
    const root = repo();
    put(root, '.alfred/docs/.gitignore', '# mine\n*.tmp\n');
    put(root, '.alfred/docs/history/.gitignore', '*\n!keep.json\n');
    put(root, '.alfred/.alfred-memory/.gitignore', '*\n');
    const logs: string[] = [];
    assert.strictEqual(docs.ensureDocsIgnore({ projectRoot: root, docsPath: '.alfred/docs', mode: 'git', covered: true, log: (m) => logs.push(m) }), 'kept');
    assert.ok(logs.some((m) => /is the project's own - left as it is \(the data root's \.gitignore carries the stack's rules\)/.test(m)), logs.join(' | '));
    assert.deepStrictEqual(docs.pruneNestedIgnores({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', docsCovered: true, dataCovered: false }), []);
    assert.strictEqual(fs.readFileSync(path.join(root, '.alfred/docs/history/.gitignore'), 'utf8'), '*\n!keep.json\n');
    assert.ok(fs.existsSync(path.join(root, '.alfred/.alfred-memory/.gitignore')), 'the data root file is not the stack\'s: the memory folder keeps its own');
});

test('a docs root outside the data root keeps its own file, which covers the history and the credentials file', () =>
{
    const root = repo();
    assert.strictEqual(docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: 'docs/alfred', mode: 'git' }), 'written');
    assert.strictEqual(fs.readFileSync(path.join(root, '.alfred', '.gitignore'), 'utf8'), dataRoot.dataIgnoreText({ root: '.alfred', docsPath: 'docs/alfred' }));
    assert.strictEqual(docs.ensureDocsIgnore({ projectRoot: root, docsPath: 'docs/alfred', mode: 'git', covered: false }), 'written');
    put(root, 'docs/alfred/history/.gitignore', '*\n');
    assert.deepStrictEqual(docs.pruneNestedIgnores({ projectRoot: root, root: '.alfred', docsPath: 'docs/alfred', docsCovered: true, dataCovered: true }), ['docs/alfred/history/.gitignore']);
    // the state follows the data root wherever the docs root sits
    for (const rel of MACHINE) put(root, rel.startsWith('docs/') ? `docs/alfred/${rel.slice('docs/'.length)}` : `.alfred/${rel}`);
    put(root, 'docs/alfred/architecture/ARCHITECTURE.md');
    assert.deepStrictEqual(status(root), ['?? .alfred/.gitignore', '?? docs/alfred/.gitignore', '?? docs/alfred/architecture/ARCHITECTURE.md']);
});

test('the default sensitive data: written once with its one comment line, never over the user\'s, never where git would commit it', () =>
{
    const root = repo();
    docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'git' });
    const file = path.join(root, '.alfred', '.secrets');
    assert.strictEqual(dataRoot.ensureSensitiveFile({ projectDir: root, root: '.alfred' }), 'written');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), dataRoot.SENSITIVE_DEFAULT);
    assert.match(dataRoot.SENSITIVE_DEFAULT, /^# [^\n]*\n$/, 'one comment line');
    if (process.platform !== 'win32') assert.strictEqual(fs.statSync(file).mode & 0o777, 0o600, 'owner-only');
    assert.deepStrictEqual(dataRoot.storeValues(fs.readFileSync(file)), {}, 'no key: the guard\'s start line stays silent');
    assert.deepStrictEqual(status(root), ['?? .alfred/.gitignore']);
    fs.writeFileSync(file, 'API_KEY=secret\n');
    assert.strictEqual(dataRoot.ensureSensitiveFile({ projectDir: root, root: '.alfred' }), 'present');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), 'API_KEY=secret\n', 'the user\'s file is never rewritten');

    const exposed = repo();
    assert.strictEqual(dataRoot.ensureSensitiveFile({ projectDir: exposed, root: '.alfred' }), 'exposed', 'no .gitignore keeps it out: nothing written');
    assert.ok(!fs.existsSync(path.join(exposed, '.alfred', '.secrets')));
    const dir = repo();
    fs.mkdirSync(path.join(dir, '.alfred', '.secrets'), { recursive: true });
    assert.strictEqual(dataRoot.ensureSensitiveFile({ projectDir: dir, root: '.alfred', check: () => true }), 'blocked');
    const noGit = path.join(TMP, `nogit-${seq++}`);
    fs.mkdirSync(noGit, { recursive: true });
    assert.strictEqual(dataRoot.ensureSensitiveFile({ projectDir: noGit, root: '.alfred', check: () => null }), 'written', 'outside git there is nothing to commit it to');
});

test('a local-scope run keeps the !/.variables line a team committed in the data root file', () =>
{
    const root = repo();
    const file = path.join(root, '.alfred', '.gitignore');
    put(root, '.alfred/.variables', 'ALFRED_CODE_MEMORY=custom\n'); // an unconverted install: both re-includes are written
    docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project' });
    const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' });
    git('add', '.alfred/.gitignore', '.alfred/.variables');
    git('commit', '-q', '-m', 'team');
    const team = fs.readFileSync(file, 'utf8');
    assert.match(team, /^!\/\.variables$/m);
    docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'local' });
    assert.strictEqual(fs.readFileSync(file, 'utf8'), team, 'the tracked file is the team\'s: a local run leaves the line');
    assert.deepStrictEqual(status(root), []);

    const solo = repo();
    docs.ensureDataIgnore({ projectRoot: solo, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project' });
    docs.ensureDataIgnore({ projectRoot: solo, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'local' });
    assert.doesNotMatch(fs.readFileSync(path.join(solo, '.alfred', '.gitignore'), 'utf8'), /^!\/\.variables$/m, 'an untracked file is this machine\'s: local scope keeps .variables out');
});

// Task 6: the root's own file re-includes the file the values are in - variables.json, and .variables while one stands.
const lineSet = (file: string): string[] => fs.readFileSync(file, 'utf8').split('\n');
test('project scope re-includes variables.json; both lines while .variables stands; local keeps both out', () =>
{
    const root = repo();
    const file = path.join(root, '.alfred', '.gitignore');
    const ensure = (scope: string): string => docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope });
    put(root, '.alfred/variables.json', '{}\n');
    ensure('project');
    assert.ok(lineSet(file).includes('!/variables.json') && !lineSet(file).includes('!/.variables'), 'converted: the new name alone');
    put(root, '.alfred/.variables', 'ALFRED_CODE_MEMORY=custom\n');
    ensure('project');
    assert.ok(lineSet(file).includes('!/variables.json') && lineSet(file).includes('!/.variables'), 'both while .variables stands');
    assert.ok(lineSet(file).indexOf('!/variables.json') < lineSet(file).indexOf('!/.variables'), 'variables.json first');
    fs.rmSync(path.join(root, '.alfred', '.variables'));
    ensure('project');
    assert.ok(!lineSet(file).includes('!/.variables'), 'the old line goes once none is left');
    // A fresh install: no variables file yet, so the line covers the one the writer makes (FILE).
    const fresh = repo();
    docs.ensureDataIgnore({ projectRoot: fresh, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project' });
    assert.ok(lineSet(path.join(fresh, '.alfred', '.gitignore')).includes(`!/${variablesLib.FILE}`), 'FILE is re-included before it exists');
    const solo = repo();
    put(solo, '.alfred/.variables', 'ALFRED_CODE_MEMORY=custom\n');
    docs.ensureDataIgnore({ projectRoot: solo, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'local' });
    const text = fs.readFileSync(path.join(solo, '.alfred', '.gitignore'), 'utf8');
    assert.ok(!text.includes('!/variables.json') && !text.includes('!/.variables'), 'local keeps both out');
});

test('dataIgnoreText takes the re-include names; the default is variables.json alone', () =>
{
    const call = (extra: { reinclude?: string[] }): string => dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'local', scope: 'project', ...extra });
    assert.ok(call({}).endsWith('/*\n!/.gitignore\n!/variables.json\n'));
    assert.ok(call({ reinclude: ['variables.json', '.variables'] }).endsWith('/*\n!/.gitignore\n!/variables.json\n!/.variables\n'));
    assert.ok(!call({ reinclude: [] }).includes('!/variables.json'));
});

// A tracked team file under a local-scope run: the lines it holds stay, and no other is added.
for (const [held, others] of [['variables.json', ['.variables']], ['.variables', ['variables.json']]] as const)
{
    test(`a tracked team .gitignore holding only !/${held} is left byte for byte at local scope`, () =>
    {
        const root = repo();
        const file = path.join(root, '.alfred', '.gitignore');
        put(root, '.alfred/.gitignore', dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project', reinclude: [held] }));
        put(root, `.alfred/${held}`, held === 'variables.json' ? '{}\n' : 'ALFRED_CODE_MEMORY=custom\n');
        const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' });
        git('add', '.alfred/.gitignore', `.alfred/${held}`);
        git('commit', '-q', '-m', 'team');
        const team = fs.readFileSync(file, 'utf8');
        for (const withOld of [false, true])
        {
            if (withOld && held === '.variables') continue;
            if (withOld) put(root, '.alfred/.variables', 'ALFRED_CODE_MEMORY=custom\n');
            docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'local' });
            assert.strictEqual(fs.readFileSync(file, 'utf8'), team, `the team's file: ${held}${withOld ? ' with an untracked .variables beside it' : ''}`);
            for (const other of others) assert.ok(!lineSet(file).includes(`!/${other}`), `${other} is not added`);
        }
        assert.deepStrictEqual(status(root).filter((l) => l.includes('.gitignore')), []);
    });
}

// The local-scope early return says what it did: one line names the file as the team's and left as it is.
test('a local-scope run that leaves a tracked team .gitignore alone logs that, once', () =>
{
    const root = repo();
    put(root, '.alfred/.gitignore', dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project', reinclude: ['variables.json'] }));
    put(root, '.alfred/variables.json', '{}\n');
    const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' });
    git('add', '.alfred/.gitignore', '.alfred/variables.json');
    git('commit', '-q', '-m', 'team');
    const logs: string[] = [];
    assert.strictEqual(docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'local', log: (m) => logs.push(m) }), 'current');
    assert.deepStrictEqual(logs, ['  data root: .alfred/.gitignore is tracked by the team - left as it is']);
    // An untracked file is this machine's: no such line.
    const solo = repo();
    const soloLogs: string[] = [];
    docs.ensureDataIgnore({ projectRoot: solo, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project' });
    docs.ensureDataIgnore({ projectRoot: solo, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'local', log: (m) => soloLogs.push(m) });
    assert.ok(!soloLogs.some((m) => m.includes('tracked by the team')), soloLogs.join(' | '));
});

// A git that does not answer is the team's file: a local run never writes over a tracked data-root .gitignore on a guess.
test('a tracked team .gitignore stays byte for byte at local scope when git does not answer', POSIX_ONLY, () =>
{
    for (const stub of ['exit 128', 'kill -9 $$'])
    {
        const root = repo();
        const file = path.join(root, '.alfred', '.gitignore');
        put(root, '.alfred/.gitignore', dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project', reinclude: ['variables.json'] }));
        put(root, '.alfred/variables.json', '{}\n');
        const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' });
        git('add', '.alfred/.gitignore', '.alfred/variables.json');
        git('commit', '-q', '-m', 'team');
        const team = fs.readFileSync(file, 'utf8');
        const bin = path.join(TMP, `nogit-${seq++}`);
        put(bin, 'git', `#!/bin/sh\n${stub}\n`);
        fs.chmodSync(path.join(bin, 'git'), 0o755);
        const was = process.env.PATH;
        process.env.PATH = `${bin}${path.delimiter}${was}`;
        try { docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'local' }); }
        finally { process.env.PATH = was; }
        assert.strictEqual(fs.readFileSync(file, 'utf8'), team, `git ${stub}: the team's file is left as it is`);
    }
});

test('a tracked team .gitignore that is not the stack\'s exact text is left alone at local scope', () =>
{
    const root = repo();
    const file = path.join(root, '.alfred', '.gitignore');
    const text = `${dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project', reinclude: ['variables.json'] })}# a note the team added\n`;
    put(root, '.alfred/.gitignore', text);
    put(root, '.alfred/variables.json', '{}\n');
    const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' });
    git('add', '.alfred/.gitignore', '.alfred/variables.json');
    git('commit', '-q', '-m', 'team');
    docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'local' });
    assert.strictEqual(fs.readFileSync(file, 'utf8'), text);
});

// Workspace source stage 1 (the owner's decision 2): a local install hides the whole data root with the folder's own file.
test('stage 1: a local install hides the whole data root - no self re-include; git versioning and the other scopes keep today\'s text', () =>
{
    const text = (o: { mode: string; scope?: string | undefined }): string => dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', ...o });
    assert.ok(!text({ mode: 'local', scope: 'local' }).includes('!/.gitignore'));
    assert.ok(!dataRoot.dataIgnoreText({ root: '.alfred', docsPath: 'docs', mode: 'git', scope: 'local' }).includes('!/.gitignore'));
    assert.ok(text({ mode: 'git', scope: 'local' }).includes('!/.gitignore\n!/docs/'));
    for (const scope of ['project', 'user', undefined])
        for (const mode of ['local', 'git']) assert.ok(text({ mode, scope }).includes('!/.gitignore'), `${scope} ${mode}`);
    assert.strictEqual(text({ mode: 'local', scope: 'local' }), `${dataRoot.DATA_IGNORE_HEAD}; the docs under it are too (ALFRED_CODE_DOCS_VERSIONING=local)\n/*\n`);
    assert.strictEqual(CLAUDE_IGNORE, '# alfred-code: a local install - nothing under .claude is committed from this checkout\n*\n');
});

const GIT_SHAPE_SNAPSHOT = "# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local; the docs under it are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n/*\n!/.gitignore\n!/variables.json\n!/docs/\n# the hooks' state before 2.8.0, which a session started before the update still writes\n/docs/flow/\n/docs/hook-blocks/\n/docs/history/*.json\n/docs/tools-usage/\n/docs/docs-log.jsonl\n/docs/usage-report/**/*.jsonl\n# the run book's credentials file before 2026-10-13, which an older capture still writes\n/docs/project-capabilities/credentials.local.env\n# the awareness capture's inventory names this machine's plugins\n/docs/awareness/AGENTS-AWARENESS.md\n# the user's own preferences - how they want the assistant to work, and their code taste\n/docs/preferences/PERSONAL-PREFERENCES.md\n/docs/preferences/PERSONAL-CODE-PREFERENCES.md\n# the user's own awareness notes\n/docs/awareness/USER-AWARENESS.md\n";

test('the git shape ignores the branch overlays for a linked child only', () =>
{
    const call = (extra: { linkedChild?: boolean }): string => dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project', ...extra });
    const linked = call({ linkedChild: true });
    assert.ok(linked.split('\n').includes('/docs/.branches/'));
    assert.strictEqual(linked, `${GIT_SHAPE_SNAPSHOT}/docs/.branches/\n`);
    assert.strictEqual(call({ linkedChild: false }), GIT_SHAPE_SNAPSHOT);
    assert.strictEqual(call({}), GIT_SHAPE_SNAPSHOT);
});

test('the local shape is unchanged by linkedChild', () =>
{
    for (const scope of ['project', 'user', 'local', undefined])
    {
        const call = (extra: { linkedChild?: boolean }): string => dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'local', scope, ...extra });
        assert.strictEqual(call({ linkedChild: true }), call({}), String(scope));
    }
    const outside = (extra: { linkedChild?: boolean }): string => dataRoot.dataIgnoreText({ root: '.alfred', docsPath: 'docs', mode: 'git', scope: 'project', ...extra });
    assert.strictEqual(outside({ linkedChild: true }), outside({}));
});

test('ensureDataIgnore passes linkedChild through to the written file', () =>
{
    const project = path.join(TMP, 'linked-child');
    fs.mkdirSync(project, { recursive: true });
    docs.ensureDataIgnore({ projectRoot: project, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project', linkedChild: true });
    assert.ok(fs.readFileSync(path.join(project, '.alfred', '.gitignore'), 'utf8').split('\n').includes('/docs/.branches/'));
});

test('the two versioning texts are exact', () =>
{
    assert.strictEqual(CLAUDE_VERSIONING_IGNORE, '# alfred-code: versioning local - nothing under .claude is committed from this project\n*\n');
    assert.strictEqual(CURSOR_VERSIONING_IGNORE, '# alfred-code: versioning local - nothing under .cursor is committed from this project\n*\n');
});

// Workspace versioning, task 4: the installer reads ONE ranked answer (effectiveVersioning), so a child under a `local`
// root writes the root's shape on the same run. The tree is `work/ws` (the root, a plain folder) and `ws/api` (a git repo).
const ROOT_SEL = 'skill javascript\nrule alfred-security\n';
const KEY = 'ALFRED_CODE_DOCS_VERSIONING';
const SEED = path.join(import.meta.dirname, '..', 'scripts', 'install', 'alfred-code.js');
const wsAt = (work: string, rel = '.'): string => path.join(work, 'ws', ...(rel === '.' ? [] : rel.split('/')));
const acct = (work: string): Env => ({ CLAUDE_CONFIG_DIR: path.join(work, 'acct'), ALFRED_CODE_WORKSPACE: '1' });
const joinApi = (work: string): void =>
{
    assert.ok(wsLib.writeWorkspace(wsAt(work, 'api'), (m) => wsLib.setParent(m, '..'), { env: acct(work) }).ok);
    assert.ok(wsLib.writeWorkspace(wsAt(work), (m) => wsLib.addChild(m, 'api'), { env: acct(work) }).ok);
};
const rootSays = (work: string, value: string): void => assert.deepStrictEqual(variablesLib.set(wsAt(work), [`${KEY}=${value}`], { env: acct(work), log: () => {} }).refused, []);
const headOf = (work: string): string => fs.readFileSync(path.join(wsAt(work, 'api'), '.alfred', '.gitignore'), 'utf8');
const varsOf = (work: string): string => { try { return fs.readFileSync(path.join(wsAt(work, 'api'), '.alfred', '.variables'), 'utf8'); } catch { return ''; } };
// What a step's `after` reads of its tree: the head of the data root's .gitignore, and, where the step asks, the git status and the variables file.
interface Snap { head: string; status?: string[]; vars?: string }
interface Step { at: string; act?: string; args?: string[]; after?: (work: string) => Snap | void }
// One step's answer: a failure where the run has no such step, or the step read nothing.
const stepAt = (steps: readonly (Snap | void | null | undefined)[], index: number): Snap =>
{
    const step = steps[index];
    assert.ok(step, `step ${index} answered`);
    return step;
};
// One sandbox, one step per entry: { at, act, args, after(work) }.
function run(steps: readonly Step[])
{
    return seedRun(steps.map((step) => step.act || 'install'), '', {
        plugins: JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]),
        seed: steps.map(() => SEED), source: steps.map(() => path.join(import.meta.dirname, '..')),
        cwds: steps.map((step) => path.join('ws', ...(step.at && step.at !== '.' ? step.at.split('/') : []))),
        env: steps.map(() => ({ ALFRED_CODE_WORKSPACE: '1' })),
        args: steps.map((step, i) => (repo: string, work: string): string[] =>
        {
            const sel = path.join(work, `sel-${i}.txt`);
            fs.writeFileSync(sel, ROOT_SEL);
            return ['--selection', sel, ...(step.act === 'update' ? ['--installed-only'] : []), ...(step.args || [])];
        }),
        prepare: (repo, work) =>
        {
            fs.mkdirSync(wsAt(work, 'api'), { recursive: true });
            execFileSync('git', ['init', '-q', wsAt(work, 'api')]);
        },
        each: (repo, i) =>
        {
            const step = steps[i];
            return step?.after ? step.after(path.dirname(repo)) : null;
        },
    });
}

test('a linked child under a local root gets the /* shape', POSIX_ONLY, () =>
{
    const r = run([
        { at: '.', after: (work: string) => { joinApi(work); rootSays(work, 'local'); } },
        { at: 'api', after: (work: string) => ({ head: headOf(work), status: status(wsAt(work, 'api')) }) },
    ]);
    assert.ok(stepAt(r.steps, 1).head.split('\n')[0]?.includes(`${KEY}=local`), stepAt(r.steps, 1).head);
    assert.ok(stepAt(r.steps, 1).head.split('\n').includes('/*'), stepAt(r.steps, 1).head);
    assert.ok(!stepAt(r.steps, 1).head.includes('!/docs/'), 'no docs re-include under local');
});

test('a linked child leaving local scope under a local root is not reseeded', POSIX_ONLY, () =>
{
    const r = run([
        { at: '.', after: (work: string) => { joinApi(work); rootSays(work, 'local'); } },
        { at: 'api', args: ['--scope', 'local'], after: (work: string) => ({ head: headOf(work) }) },
        { at: 'api', act: 'update', args: ['--scope', 'project'], after: (work: string) => ({ head: headOf(work), vars: varsOf(work) }) },
    ]);
    assert.ok(stepAt(r.steps, 1).head.split('\n')[0]?.includes(`${KEY}=local`), stepAt(r.steps, 1).head);
    assert.ok(stepAt(r.steps, 2).head.split('\n')[0]?.includes(`${KEY}=local`), `the child keeps the root's shape, no git reseed:\n${stepAt(r.steps, 2).head}\n${r.outs[2]}`);
    const { vars } = stepAt(r.steps, 2);
    assert.ok(vars !== undefined, 'the third step read the variables file');
    assert.ok(!/ALFRED_CODE_DOCS_VERSIONING=git/.test(vars), vars);
});

test('an older child\'s git seed under a local root writes the /* shape on that same update', POSIX_ONLY, () =>
{
    const r = run([
        { at: 'api', after: (work: string) => ({ head: headOf(work), vars: varsOf(work) }) },
        { at: '.', after: (work: string) => { joinApi(work); rootSays(work, 'local'); } },
        { at: 'api', act: 'update', after: (work: string) => ({ head: headOf(work) }) },
    ]);
    assert.ok(stepAt(r.steps, 0).head.split('\n')[0]?.includes(`${KEY}=git`), `the child started with the git shape:\n${stepAt(r.steps, 0).head}`);
    assert.ok(stepAt(r.steps, 2).head.split('\n')[0]?.includes(`${KEY}=local`), `one update:\n${stepAt(r.steps, 2).head}\n${r.outs[2]}`);
    assert.ok(stepAt(r.steps, 2).head.split('\n').includes('/*'), stepAt(r.steps, 2).head);
});
