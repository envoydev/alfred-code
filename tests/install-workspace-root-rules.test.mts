// A workspace root keeps its rules when a child's run cannot read the plugin listing, and gets the always-on ones back where an
// earlier release lost them: a root and two children from a real v3.28.0, then this tree's installer.
import test from 'node:test';
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { layStubs, releaseExport, scrubStackEnv, skipWithout } from '../scripts/seed-sandbox.mts';
import { realLong } from '../scripts/test-paths.mts';

const REPO = path.resolve(import.meta.dirname, '..');
const OLD = 'v3.28.0';
const HEALTHY = JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]);
const OTHERS = JSON.stringify([{ id: 'other@elsewhere', enabled: true, scope: 'user' }]);
const STACK_RULE = 'javascript-conventions';
const SELECTION = `rule markdown-docs\nrule ${STACK_RULE}\nskill javascript\n`;
const ALWAYS = (JSON.parse(fs.readFileSync(path.join(REPO, 'meta', 'recommendations.json'), 'utf8')) as { always: { rules: string[] } }).always.rules;
const PUT_BACK = /!! workspace: this root did not hold the always-on rules as its own - they are added now/;
const MAY_HAVE_PICKED = new RegExp(`the root may have picked ${STACK_RULE}`);

type Project = '.' | 'api' | 'web';
const CHILDREN = ['api', 'web'] as const;

function sandbox()
{
    const work = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'ws-root-rules-')));
    process.on('exit', () => fs.rmSync(work, { recursive: true, force: true }));
    const bin = path.join(work, 'bin');
    fs.mkdirSync(bin);
    fs.mkdirSync(path.join(work, 'acct'));
    const plugins = path.join(work, 'plugins.json');
    fs.writeFileSync(plugins, HEALTHY);
    layStubs(bin, false);
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: work, CLAUDE_CONFIG_DIR: path.join(work, 'acct'), PATH: `${bin}${path.delimiter}${process.env.PATH}`,
        CLAUDE_STUB_LOG: path.join(work, 'claude-calls.log'), CLAUDE_STUB_PLUGINS: plugins };
    for (const key of Object.keys(env)) if (/^(CLAUDE_PROJECT_DIR|CLAUDE_PLUGIN_ROOT|CLAUDE_CODE_)/.test(key)) delete env[key];
    scrubStackEnv(env);
    const at = (rel: Project): string => path.join(work, 'ws', rel);
    const run = (rel: Project, argv: string[], more: NodeJS.ProcessEnv = {}): string =>
    {
        const done = spawnSync(process.execPath, argv, { cwd: at(rel), env: { ...env, ...more }, encoding: 'utf8' });
        assert.strictEqual(done.status, 0, `${rel}: ${argv.join(' ')}\n${done.stdout}${done.stderr}`);
        return `${done.stdout}${done.stderr}`;
    };
    const selection = path.join(work, 'selection.txt');
    fs.writeFileSync(selection, SELECTION);
    const install = (rel: Project, source: string, extra: string[] = []): string =>
        run(rel, [path.join(source, 'scripts', 'install', 'alfred-code.js'), 'install', '--source', source, '--scope', 'project', ...extra]);
    const update = (rel: Project, source = REPO, extra: string[] = [], more: NodeJS.ProcessEnv = {}): string =>
        run(rel, [path.join(source, 'scripts', 'install', 'alfred-code.js'), 'update', '--source', source, '--scope', 'project', '--installed-only', ...extra], more);
    const uninstall = (rel: Project, source = REPO): string =>
        run(rel, [path.join(source, 'scripts', 'install', 'alfred-code.js'), 'uninstall', '--source', source, '--scope', 'project']);
    // The Cursor rule files of a project, and its stamp without the lines that name the run: its time, its verb and the header.
    const cursor = (rel: Project): string[] =>
    {
        try { return fs.readdirSync(path.join(at(rel), '.cursor', 'rules')).filter((n) => n.endsWith('.mdc')).map((n) => n.slice(0, -4)).sort(); }
        catch { return []; }
    };
    const stampText = (rel: Project): string => fs.readFileSync(path.join(at(rel), '.claude', 'alfred-code.stamp'), 'utf8').replace(/^(installed(-ms)?:|action:|#).*\n/gm, '');
    const project = (rel: Project): void =>
    {
        fs.mkdirSync(at(rel), { recursive: true });
        execFileSync('git', ['init', '-q', at(rel)], { env });
        fs.writeFileSync(path.join(at(rel), '.gitignore'), rel === '.' ? '.claude/\n.alfred/\napi/\nweb/\n' : '.claude/\n.alfred/\n');
    };
    // The plugin listing for one step: a text `claude plugin list --json` prints, or null for a CLI that fails.
    const listing = <T,>(text: string | null, step: () => T): T =>
    {
        const stub = path.join(bin, 'claude');
        const kept = fs.readFileSync(stub, 'utf8');
        if (text === null) fs.writeFileSync(stub, '#!/bin/sh\nexit 1\n');
        else fs.writeFileSync(plugins, text);
        try { return step(); }
        finally { fs.writeFileSync(stub, kept); fs.writeFileSync(plugins, HEALTHY); }
    };
    // The names in one of a project's rule folders.
    const rules = (rel: Project, folder: 'store' | 'native'): string[] =>
    {
        const dir = folder === 'store' ? path.join(at(rel), '.alfred', 'stack', 'rules') : path.join(at(rel), '.claude', 'rules');
        try { return fs.readdirSync(dir).filter((n) => n.endsWith('.md') && n !== 'alfred-rules.md').map((n) => n.slice(0, -3)).sort(); }
        catch { return []; }
    };
    const workspace = (source: string): void =>
    {
        for (const rel of ['.', ...CHILDREN] as const) { project(rel); install(rel, source, ['--selection', selection]); }
        const cli = path.join(source, 'scripts', 'workspace.js');
        run('.', [cli, 'role', '--root', '.', '--answer', 'root']);
        for (const rel of CHILDREN) run(rel, [cli, 'role', '--root', '.', '--answer', 'child']);
    };
    return { at, run, install, update, uninstall, project, listing, rules, cursor, stampText, workspace, selection };
}

// The root holds `want` natively and in its store, and each child's session reads them from there or from its own copy.
function assertRules(box: ReturnType<typeof sandbox>, want: readonly string[], what: string): void
{
    for (const folder of ['store', 'native'] as const)
    {
        const held = box.rules('.', folder);
        for (const name of want) assert.ok(held.includes(name), `${what}: the root's ${folder} lacks ${name} - ${held.join(',') || 'nothing'}`);
    }
}
const snapshot = (box: ReturnType<typeof sandbox>) => (['.', ...CHILDREN] as const).map((rel) => [box.rules(rel, 'store'), box.rules(rel, 'native')]);

test('a child\'s run over a listing that cannot be read takes no rule from the root', skipWithout(OLD), () =>
{
    for (const [what, text] of [['an empty list', '[]'], ['garbage', 'not json'], ['another plugin only', OTHERS], ['a failing CLI', null]] as const)
    {
        const box = sandbox();
        box.workspace(releaseExport(OLD)!);
        box.listing(text, () => box.update('api'));
        box.update('.');
        for (const rel of CHILDREN) box.update(rel);
        box.update('.');
        assertRules(box, [...ALWAYS, STACK_RULE], what);
        for (const rel of CHILDREN) assert.deepStrictEqual(ALWAYS.filter((n) => !box.rules(rel, 'native').includes(n) && !box.rules('.', 'native').includes(n)), [], `${what}: ${rel}`);
        const settled = snapshot(box);
        box.update('.');
        assert.deepStrictEqual(snapshot(box), settled, `${what}: a second run changes nothing`);
    }
});

test('a root v3.28.0 left without rules gets the always-on ones back, from an update or a plain install', skipWithout(OLD), () =>
{
    const old = releaseExport(OLD)!;
    for (const verb of ['update', 'install'] as const)
    {
        const box = sandbox();
        box.workspace(old);
        box.listing('[]', () => box.update('api', old));
        box.update('.', old);
        assert.deepStrictEqual([box.rules('.', 'store'), box.rules('.', 'native')], [[], []], 'the release loses them');
        const said = verb === 'update' ? box.update('.') : box.install('.', REPO);
        assert.match(said, PUT_BACK, verb);
        assert.match(said, /add it with \/alfred-code:configure/, verb);
        assertRules(box, ALWAYS, verb);
        // The stack rule the root had picked is recorded nowhere by now, so it is not guessed back.
        assert.ok(!box.rules('.', 'native').includes(STACK_RULE), verb);
        for (const rel of CHILDREN) box.update(rel);
        const again = box.update('.');
        assert.doesNotMatch(again, PUT_BACK, verb);
        assertRules(box, ALWAYS, `${verb}, after the children`);
        const settled = snapshot(box);
        box.update('.');
        assert.deepStrictEqual(snapshot(box), settled, `${verb}: a second run changes nothing`);
    }
});

test('a root v3.28.0 marked but had not yet pruned keeps its stack rule too', skipWithout(OLD), () =>
{
    const old = releaseExport(OLD)!;
    const box = sandbox();
    box.workspace(old);
    box.listing('[]', () => box.update('api', old));
    box.update('.');
    assertRules(box, [...ALWAYS, STACK_RULE], 'the marked root');
});

test('a rule the root\'s user dropped stays dropped through the loss and the repair', skipWithout(OLD), () =>
{
    const old = releaseExport(OLD)!;
    const box = sandbox();
    box.workspace(old);
    box.update('.', old, ['--drop', `rule ${STACK_RULE}`]);
    assert.ok(!box.rules('.', 'native').includes(STACK_RULE), 'dropped');
    box.update('.');
    assert.ok(!box.rules('.', 'native').includes(STACK_RULE), 'a healthy root');
    box.listing('[]', () => box.update('api', old));
    box.update('.', old);
    box.update('.');
    assertRules(box, ALWAYS, 'repaired');
    assert.ok(!box.rules('.', 'native').includes(STACK_RULE), 'repaired: still dropped');
});

test('a solo project is left as it is, one with no rule line included', skipWithout(OLD), () =>
{
    for (const text of [SELECTION, 'skill javascript\n'])
    {
        const box = sandbox();
        fs.writeFileSync(box.selection, text);
        box.project('.');
        box.install('.', releaseExport(OLD)!, ['--selection', box.selection]);
        box.update('.', releaseExport(OLD)!);
        const before = [box.rules('.', 'store'), box.rules('.', 'native')];
        const said = box.update('.');
        assert.doesNotMatch(said, PUT_BACK, text);
        assert.deepStrictEqual([box.rules('.', 'store'), box.rules('.', 'native')], before, text);
    }
});

// A round: the root's run, then each child's.
const round = (box: ReturnType<typeof sandbox>): void => { for (const rel of ['.', ...CHILDREN] as const) box.update(rel); };
const BARE_SELECTION = 'rule markdown-docs\nskill javascript\n';

test('a stack rule the root and a member both picked stays the root\'s own, round after round', skipWithout(OLD), () =>
{
    const old = releaseExport(OLD)!;
    const box = sandbox();
    box.workspace(old);
    box.update('.', old);
    box.listing('[]', () => box.update('api', old));
    box.update('web', old);
    for (const n of [1, 2, 3])
    {
        round(box);
        assertRules(box, [...ALWAYS, STACK_RULE], `round ${n}`);
    }
});

test('a rule the root adds after a member did stays through the root\'s next plain update', () =>
{
    for (const agents of ['claude', 'cursor'])
    {
        const box = sandbox();
        fs.writeFileSync(box.selection, BARE_SELECTION);
        box.workspace(REPO);
        box.update('web', REPO, ['--add', `rule ${STACK_RULE}`]);
        box.update('.', REPO, ['--add', `rule ${STACK_RULE}`, ...(agents === 'cursor' ? ['--agents', 'cursor'] : [])]);
        for (const n of [1, 2])
        {
            box.update('.');
            const held = agents === 'cursor' ? box.cursor('.') : box.rules('.', 'native');
            assert.ok(held.includes(STACK_RULE), `${agents}, update ${n}: ${held.join(',') || 'nothing'}`);
        }
    }
});

test('a rule the root drops goes, and leaves the store when the members drop it too', () =>
{
    const box = sandbox();
    box.workspace(REPO);
    box.update('.', REPO, ['--drop', `rule ${STACK_RULE}`]);
    round(box);
    box.update('.');
    assert.ok(!box.rules('.', 'native').includes(STACK_RULE), 'the root dropped it');
    assert.ok(box.rules('.', 'store').includes(STACK_RULE), 'the members still pick it');
    for (const rel of CHILDREN) box.update(rel, REPO, ['--drop', `rule ${STACK_RULE}`]);
    box.update('.');
    assert.ok(!box.rules('.', 'store').includes(STACK_RULE), box.rules('.', 'store').join(','));
    assertRules(box, ALWAYS, 'the always-on rules stay');
});

test('a root with no joined child, or with the workspace off, keeps its rules and gets lost ones back', skipWithout(OLD), () =>
{
    const old = releaseExport(OLD)!;
    const record = (box: ReturnType<typeof sandbox>): string => path.join(box.at('.'), '.alfred', 'workspace.json');
    const shapes: [string, boolean, (box: ReturnType<typeof sandbox>) => NodeJS.ProcessEnv][] = [];
    const left = (box: ReturnType<typeof sandbox>): NodeJS.ProcessEnv => { for (const rel of CHILDREN) box.uninstall(rel); return {}; };
    const off = (): NodeJS.ProcessEnv => ({ ALFRED_CODE_WORKSPACE: '0' });
    const garbage = (box: ReturnType<typeof sandbox>): NodeJS.ProcessEnv => { assert.ok(fs.existsSync(record(box))); fs.writeFileSync(record(box), 'not json'); return {}; };
    for (const broken of [false, true]) shapes.push(['no joined child', broken, left], ['the workspace off', broken, off]);
    // A broken root with an unreadable record holds nothing that says it is a root, so only the marked one is kept.
    shapes.push(['a garbage record', false, garbage]);
    for (const [what, broken, shape] of shapes)
    {
        const label = `${what}, ${broken ? 'broken' : 'marked'}`;
        const box = sandbox();
        box.workspace(old);
        box.listing('[]', () => box.update('api', old));
        if (broken) box.update('.', old);
        const env = shape(box);
        for (const n of [1, 2])
        {
            box.update('.', REPO, [], env);
            assertRules(box, broken ? ALWAYS : [...ALWAYS, STACK_RULE], `${label}, update ${n}`);
        }
    }
});

test('a root that lost its rules and has an unreadable record gets them once the record is fixed', skipWithout(OLD), () =>
{
    const old = releaseExport(OLD)!;
    const box = sandbox();
    box.workspace(old);
    box.listing('[]', () => box.update('api', old));
    box.update('.', old);
    const file = path.join(box.at('.'), '.alfred', 'workspace.json');
    const record = fs.readFileSync(file, 'utf8');
    fs.writeFileSync(file, 'not json');
    box.update('.');
    assert.deepStrictEqual(box.rules('.', 'native'), []);
    fs.writeFileSync(file, record);
    box.update('.');
    assertRules(box, ALWAYS, 'record fixed');
});

test('a root whose rules stand only for its members is told, and told the name of a stack rule it may have picked', skipWithout(OLD), () =>
{
    const old = releaseExport(OLD)!;
    const box = sandbox();
    box.workspace(old);
    box.listing('[]', () => box.update('api', old));
    box.update('.', old);
    box.update('web', old);
    const said = box.update('.');
    assert.match(said, PUT_BACK);
    assert.match(said, MAY_HAVE_PICKED);
    assert.match(said, /add it with \/alfred-code:configure/);
    assertRules(box, ALWAYS, 'repaired');
    assert.ok(!box.rules('.', 'native').includes(STACK_RULE), 'named, never adopted');
    assert.doesNotMatch(box.update('.'), PUT_BACK, 'said once');
});

test('a workspace root that never held a rule is told they are added, and a healthy one is told nothing', skipWithout(OLD), () =>
{
    const box = sandbox();
    fs.writeFileSync(box.selection, 'skill javascript\n');
    box.workspace(releaseExport(OLD)!);
    const said = box.update('.');
    assert.match(said, PUT_BACK);
    assert.doesNotMatch(said, /may have picked|put back/);
    assertRules(box, ALWAYS, 'added');
    assert.doesNotMatch(box.install('.', REPO, ['--selection', box.selection]), PUT_BACK, 'an install with no rule line at a healthy root');
});

test('a child updated before its broken root keeps its own always-on copies until the root has them', skipWithout(OLD), () =>
{
    const old = releaseExport(OLD)!;
    const box = sandbox();
    box.workspace(old);
    box.listing('[]', () => box.update('api', old));
    box.update('.', old);
    const held = () => ALWAYS.filter((n) => !box.rules('web', 'native').includes(n) && !box.rules('.', 'native').includes(n));
    assert.deepStrictEqual(held(), [], 'before');
    for (const n of [1, 2])
    {
        box.update('web');
        assert.deepStrictEqual(held(), [], `the child's update ${n}`);
    }
    round(box);
    assert.deepStrictEqual(ALWAYS.filter((n) => box.rules('web', 'native').includes(n)), [], 'the root holds them, so the child drops its copies');
});

test('after an install at a broken root, the next update changes nothing', skipWithout(OLD), () =>
{
    const old = releaseExport(OLD)!;
    // Line by line, so a failure shows the lines that moved and not the whole stamp. The unfilled seed is left out: an install
    // leaves the one v3.28.0 wrote, and the update alone refreshes it (install-rules-rename-seed.test.mts).
    const lines = (text: string) => text.split('\n').map((l) => l.split(/[,]/).filter((item) => !/^\s*AGENTS\.md=/.test(item)));
    for (const [state, verb] of [['pruned', 'plain'], ['pruned', 'selection'], ['held for a member', 'plain'], ['held for a member', 'selection']])
    {
        const box = sandbox();
        box.workspace(old);
        box.listing('[]', () => box.update('api', old));
        box.update('.', old);
        if (state !== 'pruned') box.update('web', old);
        box.install('.', REPO, verb === 'selection' ? ['--selection', box.selection] : []);
        const after = box.stampText('.');
        const rules = [box.rules('.', 'store'), box.rules('.', 'native')];
        box.update('.');
        assert.deepStrictEqual(lines(box.stampText('.')), lines(after), `${state}, ${verb}`);
        assert.deepStrictEqual([box.rules('.', 'store'), box.rules('.', 'native')], rules, `${state}, ${verb}`);
    }
});

test('an uninstall over a settings file that does not parse names the file', () =>
{
    const box = sandbox();
    box.project('.');
    box.install('.', REPO, ['--selection', box.selection]);
    const file = path.join(box.at('.'), '.claude', 'settings.json');
    fs.writeFileSync(file, '{ not json');
    const said = box.uninstall('.');
    assert.match(said, /settings\.json[^\n]*not valid JSON/, said);
    assert.match(said, /stamp kept/);
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '{ not json');
});
