// `status-tables`: what the parity goldens do not hold - a missing CLI, a bad area list, the child and deadline bounds, a read-only
// run, and a credential key kept out of every area. The per-area output against each fixture's golden is in
// command-scripts-parity.test.mts. Every child and the plugin CLI go through a stub Runner and a stub clock.
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { buildFixture, fixtureEnv, goldenPath, heldName, normalize, stripCitations, stubRunner, type Fixture, type FixtureName, type VariableFormat } from './command-scripts-fixture.mts';
import { POSIX_ONLY } from '../scripts/seed-sandbox.mts';
import { parseAreas, renderAreas } from '../scripts/status-tables-command.mts';
import { makeCtx } from '../scripts/status-tables-context.mts';
import { oneClause } from '../scripts/status-tables-report.mts';
import type { Runner } from '../scripts/variables-env.mts';

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'status-tables.js');
const ALL = [1, 2, 3, 4, 5, 6, 7, 8];
const sandboxes: string[] = [];
test.after(() => { for (const dir of sandboxes) fs.rmSync(dir, { recursive: true, force: true }); });

function build(name: FixtureName, format: VariableFormat = 'dotenv'): { dir: string; fixture: Fixture; run: Runner }
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), `status-tables-${name}-`));
    sandboxes.push(dir);
    const fixture = buildFixture(name, dir, format);
    return { dir, fixture, run: stubRunner(name, fixture, dir) };
}
const render = (b: { dir: string; fixture: Fixture }, run: Runner, areas = ALL, now?: () => number): string =>
    normalize(renderAreas({ root: b.fixture.root, pluginRoot: b.fixture.pluginRoot, areas, env: fixtureEnv(b.dir), run, ...(now ? { now } : {}) }), b.fixture, b.dir);
// A Runner that answers `answer` for the calls it names (a substring of the argv), else what `base` answers.
const answering = (base: Runner, answer: (argv: string[], timeoutMs: number) => ReturnType<Runner> | undefined): Runner => (argv, opts) => answer(argv, opts.timeoutMs) ?? base(argv, opts);
const goldenOf = (name: FixtureName, part: string): string => stripCitations(fs.readFileSync(goldenPath(name, part), 'utf8')).trimEnd();

// Every file of a tree by path and content, as one hash.
function treeHash(dir: string, skip: (rel: string) => boolean = () => false): string
{
    const hash = createHash('sha256');
    const walk = (at: string): void =>
    {
        for (const n of fs.readdirSync(at).sort())
        {
            const full = path.join(at, n);
            const rel = path.relative(dir, full);
            if (skip(rel)) continue;
            const st = fs.lstatSync(full);
            hash.update(`${rel}\0`);
            if (st.isSymbolicLink()) hash.update(fs.readlinkSync(full));
            else if (st.isDirectory()) walk(full);
            else hash.update(fs.readFileSync(full));
        }
    };
    walk(dir);
    return hash.digest('hex');
}

test('status-tables: no CLI keeps the other areas', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    const none = answering(b.run, (argv) => (argv[0] === 'claude' ? { status: 1, stdout: '', stderr: 'claude: command not found' } : undefined));
    const out = render(b, none);
    assert.ok(out.includes('[area 5 - plugins]\n\nplugin CLI unavailable - skipped'), out);
    for (const n of [1, 2, 3, 4, 6, 7, 8]) assert.ok(new RegExp(`\\[area ${n} - [^\\]]+\\]\\n\\n\\|`).test(out), `area ${n} still prints its table`);
    assert.ok(!/^[a-z &]+: unavailable/m.test(out), 'no area is unavailable');
    assert.ok(out.includes('plugin floor: plugin CLI unavailable - skipped'), 'the floor line says the same');
    assert.ok(/\| guard-protected-force-push\.js \| plugin \|/.test(out), 'the hooks area reads the route the stamp recorded');
});

test('status-tables: a bad area list prints usage', () =>
{
    assert.deepStrictEqual(parseAreas('1,8'), [1, 8]);
    for (const bad of ['9', 'x', '', '0', '1,,2', '1,9', '1 2', undefined]) assert.strictEqual(parseAreas(bad), null, `${bad}`);
    const missing = path.join(os.tmpdir(), 'status-tables-no-such-folder');
    for (const argv of [['--root', missing, '--areas', '9'], ['--root', missing, '--areas', 'x'], ['--root', missing], ['--areas', '1']])
    {
        const got = spawnSync(process.execPath, [SCRIPT, ...argv], { encoding: 'utf8' });
        assert.strictEqual(got.status, 2, argv.join(' '));
        assert.match(got.stderr, /^usage: node scripts\/status-tables\.js --root <dir> --areas/, argv.join(' '));
        assert.strictEqual(got.stdout, '', 'nothing printed before the usage line');
    }
});

test('status-tables: a child past its bound prints <area>: unavailable - timed out', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    const bounds: number[] = [];
    const slow = answering(b.run, (argv, ms) => { if (argv.some((a) => a.endsWith('library-check.js'))) { bounds.push(ms); return { status: null, stdout: '', stderr: '' }; } return undefined; });
    const out = render(b, slow, [3, 4]);
    assert.ok(out.startsWith('[area 3 - rules]\n\nrules: unavailable - timed out\n\n[area 4 - hooks]\n\n| hook | wired | matcher |'), out);
    assert.deepStrictEqual(bounds, [20000], 'a child gets 20 s');
});

test('status-tables: a failed child names why, and a failure is read once', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    let calls = 0;
    const broken = answering(b.run, (argv) => { if (argv.some((a) => a.endsWith('workspace.js'))) { calls += 1; return { status: 1, stdout: '', stderr: 'workspace: no record\nmore' }; } return undefined; });
    const out = render(b, broken, [1, 2, 3, 4, 5]);
    for (const [n, label] of [[1, 'skills'], [2, 'agents'], [3, 'rules'], [4, 'hooks'], [5, 'plugins']] as const)
        assert.ok(out.includes(`[area ${n} - ${label}]\n\n${label}: unavailable - failed - workspace: no record`), `${label}\n${out}`);
    assert.strictEqual(calls, 1, 'the workspace child ran once');
});

test('status-tables: a docs probe past its bound leaves the env area\'s other rows', POSIX_ONLY, () =>
{
    const b = build('copy-route');
    const bounds: number[] = [];
    const slow = answering(b.run, (argv, ms) => { if (argv.some((a) => a.endsWith('docs.js'))) { bounds.push(ms); return { status: null, stdout: '', stderr: '' }; } return undefined; });
    const out = render(b, slow, [6]);
    assert.strictEqual(out, goldenOf('copy-route', 'status-environment'), 'every row the golden holds');
    assert.deepStrictEqual(bounds, [20000]);
});

// The same row on the 3.29.0 file: the fixture's variables live in a variables.json, and the golden's held-file name is spelled to match.
test('status-tables: a docs probe past its bound leaves the env area\'s other rows (variables.json twin)', POSIX_ONLY, () =>
{
    const b = build('copy-route', 'json');
    const slow = answering(b.run, (argv) => (argv.some((a) => a.endsWith('docs.js')) ? { status: null, stdout: '', stderr: '' } : undefined));
    assert.strictEqual(render(b, slow, [6]), goldenOf('copy-route', 'status-environment').replaceAll(heldName('dotenv'), heldName('json')), 'every row the golden holds');
});

test('status-tables: past the 100 s deadline the later areas print unavailable - timed out', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    let clock = 0;
    const asked: number[] = [];
    // Each child takes 15 s, or what it was given when that is less.
    const slow = answering(b.run, (argv, ms) => { asked.push(ms); clock += Math.min(15_000, ms); return b.run(argv, { timeoutMs: ms }); });
    const out = render(b, slow, ALL, () => clock);
    assert.ok(clock <= 100_000, `the call ended at ${clock} ms`);
    assert.ok(asked.every((ms) => ms > 0 && ms <= 20_000), `each bound is within 20 s: ${asked.join(',')}`);
    assert.ok(asked.includes(10_000), 'a child got the time left, under its 20 s');
    for (const [n, label] of [[7, 'usage'], [8, 'generated docs & data']] as const)
        assert.ok(out.includes(`[area ${n} - ${label}]\n\n${label}: unavailable - timed out`), `${label} did not start\n${out.slice(-600)}`);
});

test('status-tables: three usage children that each hang 60 s end the call by 100 s', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    let clock = 0;
    const given: number[] = [];
    const later: string[] = [];
    const hang = answering(b.run, (argv, ms) =>
    {
        if (clock >= 100_000) later.push(argv.join(' '));
        if (!argv.some((a) => a.endsWith('analyze-usage.js'))) return undefined;
        given.push(ms);
        clock += Math.min(60_000, ms);
        return { status: null, stdout: '', stderr: '' };
    });
    const out = render(b, hang, [7, 8], () => clock);
    assert.deepStrictEqual(given, [60_000, 40_000], 'the second child gets the time left, the third none');
    assert.strictEqual(clock, 100_000);
    assert.ok(out.startsWith('[area 7 - usage]\n\nusage: unavailable - timed out\n\n[area 8 - generated docs & data]\n\ngenerated docs & data: unavailable - timed out'), out);
    assert.deepStrictEqual(later, [], 'no child started past the deadline');
});

test('status-tables: writes nothing', POSIX_ONLY, () =>
{
    const b = build('workspace-child');
    const before = treeHash(b.dir);
    render(b, b.run);
    assert.strictEqual(treeHash(b.dir), before, 'the fixture tree is as it was');
});

test('status-tables: the real script on a fixture prints every area and writes nothing', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    const skip = (rel: string): boolean => rel === 'claude-calls.log';
    const before = treeHash(b.dir, skip);
    const got = spawnSync(process.execPath, [SCRIPT, '--root', '.', '--areas', ALL.join(',')], { cwd: b.fixture.root, env: fixtureEnv(b.dir), encoding: 'utf8' });
    assert.strictEqual(got.status, 0, got.stderr);
    for (const n of ALL) assert.ok(got.stdout.includes(`[area ${n} - `), `area ${n}`);
    assert.ok(!/: unavailable - /.test(got.stdout), 'no area is unavailable');
    assert.ok(got.stdout.includes('| aspnet-implementer | library | opus | xhigh |'), 'the real children read the fixture');
    assert.strictEqual(treeHash(b.dir, skip), before, 'the fixture tree is as it was');
});

test('status-tables: a credential key reaches no area by value', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    const file = path.join(b.fixture.root, '.claude', 'settings.local.json');
    const settings = JSON.parse(fs.readFileSync(file, 'utf8')) as { env: Record<string, string> };
    settings.env.ALFRED_CODE_WEBHOOK_TOKEN = 'hunter2-value';
    fs.writeFileSync(file, JSON.stringify(settings));
    const guard = answering(b.run, (argv) => (argv.includes('--presence') ? { status: 0, stdout: `${argv[argv.length - 1]}=set (13 chars)\n`, stderr: '' } : undefined));
    const out = render(b, guard);
    assert.ok(out.includes('| ALFRED_CODE_WEBHOOK_TOKEN | set (13 chars) (settings.local.json) |'), 'presence only');
    assert.ok(!out.includes('hunter2'), 'the value is nowhere');
});

test('status-tables: the library lines, usage truncation and a root\'s per-project usage tables follow the body', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    const stale = '{"version":"3.0.0","sourceVersion":"3.21.1","rows":[{"kind":"skill","name":"npm","state":"drift","mode":"name-only"}],"invalid":2,"stale":true,"blocked":[{"skill":"npm","mode":"off","rules":["alfred-preferences"]}],"unrecorded":["old"]}';
    const names = Array.from({ length: 12 }, (_, i) => `s${i + 1}`).join(', ');
    const block = (tag: string): string => `\nINVENTORY vs USE${tag} (what the install HAS)\n  source: skills\n  SKILLS - used 0 of 12 installed\n    unused (12): ${names}\n  a closing caveat\n`;
    const run = answering(b.run, (argv) =>
    {
        const call = argv.join(' ');
        if (call.includes('library-check.js')) return { status: 1, stdout: stale, stderr: '' };
        if (call.includes('--inventory')) return { status: 0, stdout: `noise\n${block(' [.]')}${block(' [child]')}`, stderr: '' };
        if (call.includes('--scope')) return { status: 0, stdout: 'scope: 2 projects\nleft-out: other\tno transcripts\nnote: one\nother-start-folder: 0\n', stderr: '' };
        return undefined;
    });
    const out = render(b, run, [3, 7]);
    assert.ok(out.includes('| npm | skill | drift | name-only |'), out);
    assert.ok(out.includes('the project copies are from `3.0.0`, the stack is `3.21.1` - /alfred-code:update takes them'));
    assert.ok(out.includes('invalid: 2 stamp name(s) are not valid item names - skipped, never read'));
    assert.ok(out.includes("blocked: skill npm is 'off' in skillOverrides, but alfred-preferences.md send the model to it"));
    assert.ok(out.includes('unrecorded: skill old - an older stack copy the stamp does not record'));
    assert.ok(out.includes('.\n| layer | used | never used |') && out.includes('child\n| layer | used | never used |'), 'one table a block, headed by its project');
    assert.ok(out.includes('| skills | 0 of 12 installed | 12: s1, s2, s3, s4, s5, ..., s8, s9, s10, s11, s12 |'), 'middle-truncated past ten');
    assert.ok(out.includes('left out: other (no transcripts)\nnote: one\n'), out);
    assert.strictEqual(out.split('a closing caveat').length - 1, 1, 'the caveat once, after the last table');
    assert.ok(!out.includes('other-start-folder'), 'a zero count is no line');
});

test('status-tables: no library stamp skips the library table', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    const run = answering(b.run, (argv) => (argv.some((a) => a.endsWith('library-check.js')) ? { status: 0, stdout: 'library: no library stamp - nothing to check\n', stderr: '' } : undefined));
    const out = render(b, run, [3]);
    assert.ok(out.includes('total: 3\n\nlibrary: no library stamp - the copies are not checked'), out);
    assert.ok(!out.includes('| name | kind |'));
});

test('status-tables: a failed handoff read prints no row and counts out of the total', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    const run = answering(b.run, (argv) => (argv.some((a) => a.endsWith('handoff.js')) ? { status: 1, stdout: '', stderr: 'Cannot find module handoff.js' } : undefined));
    const out = render(b, run, [8]);
    assert.ok(!out.includes('handoff notes'), out);
    assert.ok(out.includes('total: 12'), out);
    assert.strictEqual(out.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| artifact')).length, 12);
});

test('status-tables: the plugin floor counts literal hooks, per subagent, and names a computed or inline-declared one as unknown', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    const home = (name: string): string => path.join(b.dir, 'plugins', name);
    const put = (rel: string, text: string): void => { fs.mkdirSync(path.dirname(rel), { recursive: true }); fs.writeFileSync(rel, text); };
    // claude-hud: literal injections in hooks/hooks.json. typescript-lsp: a hook table reached by a path in plugin.json, a `node` launch.
    put(path.join(home('claude-hud'), 'hooks', 'hooks.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: "echo 'xy'" }] }], SubagentStart: [{ hooks: [{ type: 'command', command: 'echo "abcde"' }] }] } }));
    put(path.join(home('typescript-lsp'), '.claude-plugin', 'plugin.json'), JSON.stringify({ name: 'typescript-lsp', hooks: 'hooks/own.json' }));
    put(path.join(home('typescript-lsp'), 'hooks', 'own.json'), JSON.stringify({ hooks: { SessionStart: [{ hooks: [{ type: 'command', command: 'node', args: ['x.js'] }] }] } }));
    const out = render(b, b.run, [3]);
    assert.ok(out.includes('plugin floor: 297 chars (~0.1k tokens) across 3 enabled plugins - 5 of it per SUBAGENT as well (a computed or unreadable injection, counted as unknown: alfred-code, typescript-lsp)'), out);
});

test('status-tables: the plugin floor names no plugin whose hooks are literal or absent', POSIX_ONLY, () =>
{
    const b = build('no-transcripts');
    const out = render(b, b.run, [3]);
    assert.ok(out.includes('plugin floor: 290 chars (~0.1k tokens) across 3 enabled plugins - 0 of it per SUBAGENT as well\n'), out);
});

test('status-tables: an environment row is one clause of the catalog text, over the real catalog', () =>
{
    const catalog = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'meta', 'environment.json'), 'utf8')) as { env: { key: string; what?: string }[] };
    let cut = 0;
    for (const row of catalog.env)
    {
        const flat = (row.what ?? '').replace(/\s+/g, ' ').trim();
        const got = oneClause(row.what);
        assert.ok(!got.includes('...'), `${row.key}: no ellipsis`);
        assert.ok(got.length > 0 || flat === '', `${row.key}: not empty`);
        assert.ok(flat.startsWith(got), `${row.key}: a prefix of the text`);
        const next = flat.slice(got.length);
        assert.ok(next === '' || next.startsWith('; ') || next.startsWith(' - ') || next.startsWith(' (') || next.startsWith('.'), `${row.key}: ends at a mark, not at '${next.slice(0, 6)}'`);
        if (next !== '') cut += 1;
    }
    assert.ok(cut > 0, 'the real catalog has multi-clause rows');
    assert.strictEqual(oneClause('use e.g. a thing; or more'), 'use e.g. a thing');
    assert.strictEqual(oneClause('the first - the second'), 'the first');
    assert.strictEqual(oneClause('plain text'), 'plain text');
});

test('status-tables: in a child the environment table has the from column', POSIX_ONLY, () =>
{
    const b = build('workspace-child');
    const out = render(b, b.run, [6]);
    assert.ok(out.includes('| item | from | value |'), out);
    assert.ok(/\| ALFRED_CODE_SCORING \| from root \| 1 \(own\)/.test(out), out);
});

// status.md of aa009ed2 (frozen in fixtures/command-scripts/bodies/status.md.txt:117-119): an empty area shows its banner and `none installed`.
test('status-tables: an empty area prints its banner and none installed', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    for (const dir of [['.claude', 'skills'], ['.claude', 'agents'], ['.claude', 'rules'], ['.claude', 'hooks'], ['.alfred', 'stack']]) fs.rmSync(path.join(b.fixture.root, ...dir), { recursive: true, force: true });
    const nothing = answering(b.run, (argv) =>
    {
        const call = argv.join(' ');
        if (call === 'claude plugin list --json') return { status: 0, stdout: '[]', stderr: '' };
        return call.includes('plugins.js') ? { status: 0, stdout: call.includes(' floor') ? 'floor: none\n' : 'unreached: none\n', stderr: '' } : undefined;
    });
    const out = render(b, nothing, [1, 2, 3, 4, 5]);
    const golden = path.join(import.meta.dirname, '..', 'scripts', 'fixtures', 'command-scripts', 'goldens', 'empty-areas.txt');
    assert.strictEqual(out.trimEnd(), stripCitations(fs.readFileSync(golden, 'utf8')).trimEnd());
    const frozen = fs.readFileSync(path.join(import.meta.dirname, '..', 'scripts', 'fixtures', 'command-scripts', 'bodies', 'status.md.txt'), 'utf8');
    assert.ok(frozen.split('\n').slice(116, 119).join(' ').includes('shows the banner + `none installed`'), 'the golden cites the body lines that say it');
    assert.ok(!/^\| (skill|agent|rule|hook|plugin) \|/m.test(out), 'no empty table');
    // The rules area keeps what the old body shows whatever the rule count (frozen :168-182, :188-205, :209-232): both floor lines, the rule total and the library table.
    const rules = render(b, nothing, [3]);
    assert.ok(rules.includes('none installed\n\nalways-on floor: 41 chars (~0.0k tokens) across 0 pathless rules + project instructions'), rules);
    assert.ok(rules.includes('\nplugin floor: ') && rules.includes('\n\ntotal: 0\n\n| name | kind | state | mode |'), rules);
    assert.ok(rules.includes('| dotnet-testing | skill | ok | on |'), 'the library table still prints');
    // A usage area with no transcripts keeps its own line and total (its golden), and the docs area is never empty.
    assert.ok(render(b, nothing, [8]).includes('| artifact | present |'), 'the docs area keeps its fixed rows');
});

// The old body (frozen :347-348): at a workspace root the advisory has one row a project, each carrying its `<rel>: `.
test('status-tables: a workspace root keeps each project\'s turn-check row', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    const rows = ['.: turn-check: advise - the root build check is off', 'api: turn-check: advise - the api build check is off'];
    const run = answering(b.run, (argv) => (argv.includes('--turn-check-advice') ? { status: 0, stdout: `noise\n${rows.join('\n')}\n`, stderr: '' } : undefined));
    const out = render(b, run, [7]);
    for (const row of rows) assert.ok(out.split('\n').includes(row), `${row} is kept\n${out}`);
    assert.ok(!out.includes('noise'), 'only the advisory rows');
    const spaced = answering(b.run, (argv) => (argv.includes('--turn-check-advice') ? { status: 0, stdout: 'my app: turn-check: advise - two\n', stderr: '' } : undefined));
    assert.ok(render(b, spaced, [7]).split('\n').includes('my app: turn-check: advise - two'), 'a member path with a space is kept');
    const single = answering(b.run, (argv) => (argv.includes('--turn-check-advice') ? { status: 0, stdout: 'turn-check: advise - one\n', stderr: '' } : undefined));
    assert.ok(render(b, single, [7]).split('\n').includes('turn-check: advise - one'), 'a standalone project\'s row still prints');
});

// The STACK VIEW of the old body (:44-48): settings.json's env with settings.local.json's laid over it, key by key.
test('status-tables: the hooks area reads ALFRED_CODE_HOOKS_OFF from settings.json, and the local file wins', POSIX_ONLY, () =>
{
    const b = build('plugin-route');
    const write = (file: string, env: Record<string, string>): void => fs.writeFileSync(path.join(b.fixture.root, '.claude', file), JSON.stringify({ env }));
    write('settings.local.json', {});
    write('settings.json', { ALFRED_CODE_HOOKS_OFF: 'guard-catastrophic-rm' });
    const only = render(b, b.run, [4]);
    assert.ok(only.includes('| guard-catastrophic-rm.js | off (env) |'), only);
    assert.ok(only.includes('| instrument-tool-usage.js | plugin |'), only);
    write('settings.local.json', { ALFRED_CODE_HOOKS_OFF: 'instrument-tool-usage' });
    const laid = render(b, b.run, [4]);
    assert.ok(laid.includes('| guard-catastrophic-rm.js | plugin |') && laid.includes('| instrument-tool-usage.js | off (env) |'), laid);
});

// The plugin listing keeps a row whose `projectPath` is this project's, with the drive and folders in any case (the listing's own compare, `projectKey`).
test('status-tables: a plugin row whose projectPath differs in case on a drive-letter path is this project\'s', () =>
{
    const rows = [
        { id: 'alfred-code@envoydev', scope: 'local', enabled: true, projectPath: 'c:\\windows\\proj' },
        { id: 'other@envoydev', scope: 'local', enabled: true, projectPath: 'C:\\Windows\\elsewhere' },
        { id: 'user@envoydev', scope: 'user', enabled: true },
    ];
    const run: Runner = () => ({ status: 0, stdout: JSON.stringify(rows), stderr: '' });
    const ctx = makeCtx({ root: 'C:\\Windows\\Proj', pluginRoot: os.tmpdir(), run, env: {}, now: () => 0 });
    assert.deepStrictEqual(ctx.plugins()?.map((row) => row.name), ['alfred-code', 'user']);
});
