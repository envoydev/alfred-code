'use strict';
// ONE .gitignore - the data root's (the user's ruling of 2026-10-13: 'Have only one gitignore in root folder, remove
// rest of git ignores'). The data root's file carries the docs rules for its versioning; the docs root's own file, the
// session history's, the run book's credentials one and the project memory folder's go when they hold exactly the
// stack's text and a stack file covers them. A docs root outside the data root keeps its own; serena's folder file is
// serena's (it writes one whenever none is there). Each case is read back through git itself, never the text alone.
// The project's sensitive data exists from the first install on, written only where git keeps it out.

const test = require('node:test');
require('./hook-test-env.mts').isolateHookSuite();
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const docs = require('./install/docs.js');
const dataRoot = require('../stack/mcp/data-root.js');
const wsLib = require('./install/workspace.js');
const variablesLib = require('./install/variables.js');
const { seedRun, POSIX_ONLY } = require('./seed-sandbox.mts');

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
const put = (root, rel, text = 'x\n') => { const f = path.join(root, ...rel.split('/')); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text); };
const status = (root) => execFileSync('git', ['status', '--porcelain', '--untracked-files=all'], { cwd: root, encoding: 'utf8' }).trim().split('\n').filter(Boolean).sort();
// Every .gitignore on disk, ignored or not (`git ls-files --others` cannot list one inside a folder the root ignores).
function ignores(root)
{
    const out = [];
    const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { if (e.name === '.git') continue; const p = path.join(dir, e.name); if (e.isDirectory()) walk(p); else if (e.name === '.gitignore') out.push(path.relative(root, p).split(path.sep).join('/')); } };
    walk(root);
    return out.sort();
}
// Since 2.8.0 the hooks' state and ledgers sit beside the docs, in the data root's state/ and statistics/ (stack/hooks/layout.js);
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
    const logs = [];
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
        const logs = [];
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
    const logs = [];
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
    docs.ensureDataIgnore({ projectRoot: root, root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project' });
    put(root, '.alfred/.variables', 'ALFRED_CODE_MEMORY=custom\n');
    const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...args], { cwd: root, encoding: 'utf8' });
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

// Workspace source stage 1 (the owner's decision 2): a local install hides the whole data root with the folder's own file.
test('stage 1: a local install hides the whole data root - no self re-include; git versioning and the other scopes keep today\'s text', () =>
{
    const text = (o) => dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', ...o });
    assert.ok(!text({ mode: 'local', scope: 'local' }).includes('!/.gitignore'));
    assert.ok(!dataRoot.dataIgnoreText({ root: '.alfred', docsPath: 'docs', mode: 'git', scope: 'local' }).includes('!/.gitignore'));
    assert.ok(text({ mode: 'git', scope: 'local' }).includes('!/.gitignore\n!/docs/'));
    for (const scope of ['project', 'user', undefined])
        for (const mode of ['local', 'git']) assert.ok(text({ mode, scope }).includes('!/.gitignore'), `${scope} ${mode}`);
    assert.strictEqual(text({ mode: 'local', scope: 'local' }), `${dataRoot.DATA_IGNORE_HEAD}; the docs under it are too (ALFRED_CODE_DOCS_VERSIONING=local)\n/*\n`);
    assert.strictEqual(dataRoot.CLAUDE_IGNORE, '# alfred-code: a local install - nothing under .claude is committed from this checkout\n*\n');
});

const GIT_SHAPE_SNAPSHOT = "# alfred-code: the data root (ALFRED_CODE_DATA_PATH) is machine-local; the docs under it are committed (ALFRED_CODE_DOCS_VERSIONING=git) but for the lines below\n/*\n!/.gitignore\n!/.variables\n!/docs/\n# the hooks' state before 2.8.0, which a session started before the update still writes\n/docs/flow/\n/docs/hook-blocks/\n/docs/history/*.json\n/docs/tools-usage/\n/docs/docs-log.jsonl\n/docs/usage-report/**/*.jsonl\n# the run book's credentials file before 2026-10-13, which an older capture still writes\n/docs/project-capabilities/credentials.local.env\n# the awareness capture's inventory names this machine's plugins\n/docs/awareness/AGENTS-AWARENESS.md\n# the user's own preferences - how they want the assistant to work, and their code taste\n/docs/preferences/PERSONAL-PREFERENCES.md\n/docs/preferences/PERSONAL-CODE-PREFERENCES.md\n# the user's own awareness notes\n/docs/awareness/USER-AWARENESS.md\n";

test('the git shape ignores the branch overlays for a linked child only', () =>
{
    const call = (extra) => dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'git', scope: 'project', ...extra });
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
        const call = (extra) => dataRoot.dataIgnoreText({ root: '.alfred', docsPath: '.alfred/docs', mode: 'local', scope, ...extra });
        assert.strictEqual(call({ linkedChild: true }), call({}), String(scope));
    }
    const outside = (extra) => dataRoot.dataIgnoreText({ root: '.alfred', docsPath: 'docs', mode: 'git', scope: 'project', ...extra });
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
    assert.strictEqual(dataRoot.CLAUDE_VERSIONING_IGNORE, '# alfred-code: versioning local - nothing under .claude is committed from this project\n*\n');
    assert.strictEqual(dataRoot.CURSOR_VERSIONING_IGNORE, '# alfred-code: versioning local - nothing under .cursor is committed from this project\n*\n');
});

// Workspace versioning, task 4: the installer reads ONE ranked answer (effectiveVersioning), so a child under a `local`
// root writes the root's shape on the same run. The tree is `work/ws` (the root, a plain folder) and `ws/api` (a git repo).
const ROOT_SEL = 'skill javascript\nrule alfred-security\n';
const KEY = 'ALFRED_CODE_DOCS_VERSIONING';
const SEED = path.join(__dirname, 'install', 'alfred-code.js');
const wsAt = (work, rel = '.') => path.join(work, 'ws', ...(rel === '.' ? [] : rel.split('/')));
const acct = (work) => ({ CLAUDE_CONFIG_DIR: path.join(work, 'acct'), ALFRED_CODE_WORKSPACE: '1' });
const joinApi = (work) =>
{
    assert.ok(wsLib.writeWorkspace(wsAt(work, 'api'), (m) => wsLib.setParent(m, '..'), { env: acct(work) }).ok);
    assert.ok(wsLib.writeWorkspace(wsAt(work), (m) => wsLib.addChild(m, 'api'), { env: acct(work) }).ok);
};
const rootSays = (work, value) => assert.deepStrictEqual(variablesLib.set(wsAt(work), [`${KEY}=${value}`], { env: acct(work), log: () => {} }).refused, []);
const headOf = (work) => fs.readFileSync(path.join(wsAt(work, 'api'), '.alfred', '.gitignore'), 'utf8');
const varsOf = (work) => { try { return fs.readFileSync(path.join(wsAt(work, 'api'), '.alfred', '.variables'), 'utf8'); } catch { return ''; } };
// One sandbox, one step per entry: { at, act, args, after(work) }.
function run(steps)
{
    return seedRun(steps.map((st) => st.act || 'install'), '', {
        plugins: JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]),
        seed: steps.map(() => SEED), source: steps.map(() => path.join(__dirname, '..')),
        cwds: steps.map((st) => path.join('ws', ...(st.at && st.at !== '.' ? st.at.split('/') : []))),
        env: steps.map(() => ({ ALFRED_CODE_WORKSPACE: '1' })),
        args: steps.map((st, i) => (repo, work) =>
        {
            const sel = path.join(work, `sel-${i}.txt`);
            fs.writeFileSync(sel, ROOT_SEL);
            return ['--selection', sel, ...(st.act === 'update' ? ['--installed-only'] : []), ...(st.args || [])];
        }),
        prepare: (repo, work) =>
        {
            fs.mkdirSync(wsAt(work, 'api'), { recursive: true });
            execFileSync('git', ['init', '-q', wsAt(work, 'api')]);
        },
        each: (repo, i) => (steps[i].after ? steps[i].after(path.dirname(repo)) : null),
    });
}

test('a linked child under a local root gets the /* shape', POSIX_ONLY, () =>
{
    const r = run([
        { at: '.', after: (work) => { joinApi(work); rootSays(work, 'local'); } },
        { at: 'api', after: (work) => ({ head: headOf(work), status: status(wsAt(work, 'api')) }) },
    ]);
    assert.ok(r.steps[1].head.split('\n')[0].includes(`${KEY}=local`), r.steps[1].head);
    assert.ok(r.steps[1].head.split('\n').includes('/*'), r.steps[1].head);
    assert.ok(!r.steps[1].head.includes('!/docs/'), 'no docs re-include under local');
});

test('a linked child leaving local scope under a local root is not reseeded', POSIX_ONLY, () =>
{
    const r = run([
        { at: '.', after: (work) => { joinApi(work); rootSays(work, 'local'); } },
        { at: 'api', args: ['--scope', 'local'], after: (work) => ({ head: headOf(work) }) },
        { at: 'api', act: 'update', args: ['--scope', 'project'], after: (work) => ({ head: headOf(work), vars: varsOf(work) }) },
    ]);
    assert.ok(r.steps[1].head.split('\n')[0].includes(`${KEY}=local`), r.steps[1].head);
    assert.ok(r.steps[2].head.split('\n')[0].includes(`${KEY}=local`), `the child keeps the root's shape, no git reseed:\n${r.steps[2].head}\n${r.outs[2]}`);
    assert.ok(!/ALFRED_CODE_DOCS_VERSIONING=git/.test(r.steps[2].vars), r.steps[2].vars);
});

test('an older child\'s git seed under a local root writes the /* shape on that same update', POSIX_ONLY, () =>
{
    const r = run([
        { at: 'api', after: (work) => ({ head: headOf(work), vars: varsOf(work) }) },
        { at: '.', after: (work) => { joinApi(work); rootSays(work, 'local'); } },
        { at: 'api', act: 'update', after: (work) => ({ head: headOf(work) }) },
    ]);
    assert.ok(r.steps[0].head.split('\n')[0].includes(`${KEY}=git`), `the child started with the git shape:\n${r.steps[0].head}`);
    assert.ok(r.steps[2].head.split('\n')[0].includes(`${KEY}=local`), `one update:\n${r.steps[2].head}\n${r.outs[2]}`);
    assert.ok(r.steps[2].head.split('\n').includes('/*'), r.steps[2].head);
});
