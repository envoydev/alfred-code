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
const PUT_BACK = /!! workspace: this root held no rule - the always-on rules are put back/;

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
    const run = (rel: Project, argv: string[]): string =>
    {
        const done = spawnSync(process.execPath, argv, { cwd: at(rel), env, encoding: 'utf8' });
        assert.strictEqual(done.status, 0, `${rel}: ${argv.join(' ')}\n${done.stdout}${done.stderr}`);
        return `${done.stdout}${done.stderr}`;
    };
    const selection = path.join(work, 'selection.txt');
    fs.writeFileSync(selection, SELECTION);
    const install = (rel: Project, source: string, extra: string[] = []): string =>
        run(rel, [path.join(source, 'scripts', 'install', 'alfred-code.js'), 'install', '--source', source, '--scope', 'project', ...extra]);
    const update = (rel: Project, source = REPO, extra: string[] = []): string =>
        run(rel, [path.join(source, 'scripts', 'install', 'alfred-code.js'), 'update', '--source', source, '--scope', 'project', '--installed-only', ...extra]);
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
    return { at, run, install, update, project, listing, rules, workspace, selection };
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
