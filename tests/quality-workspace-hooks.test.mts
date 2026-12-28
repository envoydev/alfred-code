// quality-workspace-hooks.test.mts - the hooks judge a project's file or command by the project's own record, session at the root.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, legacyBlock, reviewedTranscript } from '../scripts/hook-test-env.mts';
import { runHook } from '../scripts/hook-inprocess.mts';
import { realLong } from '../scripts/test-paths.mts';
isolateHookSuite({ ownTmp: true });
process.env.ALFRED_CODE_GUARD_LEVEL = 'high';
delete process.env.CLAUDE_CODE_ENTRYPOINT;
const TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'quality-hooks-')));
process.env.CLAUDE_CONFIG_DIR = path.join(TMP, 'acct');
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
const HELPER = path.join(import.meta.dirname, '..', 'stack', 'skills', 'habits-commit-checkpoint', 'scripts', 'receipt.js');
const put = (file: string, text: string): void => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const prefs = (rule: string): string => `# Personal code preferences\n\nUpdated: 2026-12-22\n\n## C1 - ${rule}\n<!-- id: c1 -->\n- Rule: ${rule}.\n- Scope: every language\n`;
const long = Array.from({ length: 40 }, (_, i) => `line ${i}`).join('\n');
let seq = 0;
function world()
{
    const root = path.join(TMP, `w-${seq++}`);
    for (const [rel, name] of [['', 'root'], ['app', 'app'], ['backend', 'backend']] as const)
    {
        const dir = path.join(root, rel);
        put(path.join(dir, 'src', 'a.ts'), 'seed\n');
        put(path.join(dir, '.claude', 'alfred-code.stamp'), 'version: 3.29.0\n');   // no record, no joined project: the hooks would read the root's docs
        put(path.join(dir, '.gitignore'), rel ? '.alfred/\n.claude/\n' : '.alfred/\n.claude/\napp/\nbackend/\n');
        put(path.join(dir, '.alfred', 'docs', 'preferences', 'PERSONAL-CODE-PREFERENCES.md'), prefs(`${name} rule`));
        put(path.join(dir, '.alfred', 'workspace.json'), JSON.stringify(rel ? { parent: '..' } : { children: ['app', 'backend'], includedChildren: ['app', 'backend'] }));
        for (const args of [['init', '-q'], ['config', 'user.email', 't@example.com'], ['config', 'user.name', 'test'], ['add', '-A'], ['commit', '-qm', 'seed']]) spawnSync('git', ['-C', dir, ...args]);
    }
    return root;
}
const env = (root: string) => ({ ...process.env, CLAUDE_PROJECT_DIR: root });
const REVIEWED = reviewedTranscript(TMP, [JSON.stringify({ type: 'user', timestamp: '2026-12-22T10:00:00Z', message: { role: 'user', content: 'commit it' } })]);
const bash = (root: string, hook: string, command: string, cwd = root) => legacyBlock(runHook(hook, { hook_event_name: 'PreToolUse', session_id: `s${seq}`, tool_name: 'Bash', tool_input: { command }, cwd, transcript_path: REVIEWED }, { env: env(root), cwd })) as { status: number | null; stderr: string };
// What the Bash tool gives a subshell: the folder it stands in, and no CLAUDE_PROJECT_DIR.
const bare = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env).filter(([key]) => key !== 'CLAUDE_PROJECT_DIR'));
const receipt = (dir: string): void =>
{
    const r = spawnSync(process.execPath, [HELPER, 'commit', '--verified', 'the change', '--authorized', 'commit it', '--probe', 'npm test 1/1', '--format', 'npx prettier --check', '--findings', 'none'], { cwd: dir, encoding: 'utf8', env: bare() });
    assert.equal(r.status, 0, r.stderr);
};
const staged = (dir: string): void => { for (const f of ['a.ts', 'b.ts', 'c.ts']) put(path.join(dir, 'src', f), long); spawnSync('git', ['-C', dir, 'add', '-A']); };

for (const [unit, at, status] of [['app', 'app', 0], ['app', '.', 2], ['app', 'backend', 2], ['.', '.', 0], ['.', 'app', 2]] as const)
    test(`a commit in ${unit}, its receipt in ${at}`, () =>
    {
        const root = world();
        for (const dir of ['.', 'app', 'backend']) staged(path.join(root, dir));
        receipt(path.join(root, at));
        const r = bash(root, 'guard-ungated-commit.js', `( cd '${path.join(root, unit)}' && git commit -m "x" )`);
        assert.equal(r.status, status, r.stderr);
    });
for (const [file, own, other] of [['app/src/a.ts', 'app rule', 'backend rule'], ['src/a.ts', 'root rule', 'app rule']] as const)
    test(`an Edit of ${file} takes the preferences of its own project`, () =>
    {
        const root = world();
        const r = runHook('preferences-session.js', { hook_event_name: 'PreToolUse', session_id: `p${seq}`, tool_name: 'Edit', tool_input: { file_path: path.join(root, file), old_string: 'x', new_string: 'y' }, cwd: root }, { env: env(root), cwd: root });
        const said = r.stdout + r.stderr;
        assert.ok(said.includes(own), said);
        assert.ok(!said.includes(other), said);
    });
test('the docs hook takes a doc of a project and writes nothing at the root', () =>
{
    const root = world();
    const before = fs.readdirSync(path.join(root, '.alfred', 'docs'), { recursive: true });
    const file = path.join(root, 'app', '.alfred', 'docs', 'quality', 'CODE-ASSESSMENT.md');
    put(file, '# Code assessment\n\nAs of: main@abcdef1, 2026-12-22\n');
    const r = runHook('docs-session.js', { hook_event_name: 'PostToolUse', session_id: 'd', tool_name: 'Write', tool_input: { file_path: file, content: 'x' }, tool_response: {}, cwd: root }, { env: env(root), cwd: root });
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stdout, /"(?:deny|block)"/);
    assert.deepStrictEqual(fs.readdirSync(path.join(root, '.alfred', 'docs'), { recursive: true }), before);
});
test('docs.js run in a project writes in that project and nothing at the root', () =>
{
    const root = world();
    const app = path.join(root, 'app');
    const before = fs.readdirSync(path.join(root, '.alfred', 'docs'), { recursive: true });
    const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'stack', 'hooks', 'docs.js'), 'watch-merge', 'quality', '--seed', '{"recomputed":true}', '--kinds', 'weakness: '], { cwd: app, encoding: 'utf8', env: bare(), input: '[]' });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(fs.existsSync(path.join(app, '.alfred', 'docs', 'quality', 'watch.json')), r.stdout + r.stderr);
    assert.deepStrictEqual(fs.readdirSync(path.join(root, '.alfred', 'docs'), { recursive: true }), before);
});
test('a discard in a project is judged as it is from inside it', () =>
{
    const root = world();
    const app = path.join(root, 'app');
    put(path.join(app, 'src', 'a.ts'), 'changed\n');
    const [here, inside] = [bash(root, 'guard-catastrophic-rm.js', `( cd '${app}' && git checkout -- src/a.ts )`), bash(app, 'guard-catastrophic-rm.js', 'git checkout -- src/a.ts', app)];
    assert.equal(here.status, inside.status);
    assert.notEqual(here.status, 0, 'the change is named');
});
for (const [stamp, brief, passes] of [['loop-quality-code-app', 'loop-quality-code-app', true], ['loop-quality-code-app', 'loop-quality-code-backend', false], ['loop-quality-code-app', 'loop-quality-code', false], ['loop-quality-code', 'loop-quality-code', true], ['loop-quality-code', 'loop-quality-code-app', false]] as const)
    test(`a brief of ${brief} on the stamp of ${stamp}`, () =>
    {
        const root = world();
        put(path.join(root, '.alfred', 'state', 'approvals', stamp, 'APPROVAL'), `APPROVED ${stamp} - "Build it"\n`);
        const r = runHook('guard-unapproved-dispatch.js', { hook_event_name: 'PreToolUse', session_id: `g${seq}`, tool_name: 'Agent', tool_input: { subagent_type: 'alfred-code:node-implementer', prompt: `plan: ${brief}\nproject: ${root}/app\nFix it.\nnote: none` }, cwd: root }, { env: env(root), cwd: root });
        assert.equal(r.status === 0 && !/"(?:deny|ask)"/.test(r.stdout), passes, r.stdout + r.stderr);
    });

// The command blocks of the three parts, read out of the files, run in a project from the root as section 3 of the skill says.
const STACK = path.join(import.meta.dirname, '..', 'stack');
const REFS = path.join(STACK, 'skills', 'capture-quality', 'references');
const BLOCKS = fs.readdirSync(REFS).flatMap((file) => [...fs.readFileSync(path.join(REFS, file), 'utf8').matchAll(/^( *)```bash\n([\s\S]*?)\n *```$/gm)].map((m) => String(m[2]).split('\n').map((l) => l.slice(String(m[1]).length)).join('\n').replaceAll('<docs-path>', '.alfred/docs')));
for (const [words, unit, others] of [['code app, backend', 'app', ['.', 'backend']], ['code .', '.', ['app', 'backend']]] as const)
    test(`the commands of a capture for ${unit} write to ${unit} alone`, () =>
    {
        assert.ok(BLOCKS.length >= 2, String(BLOCKS.length));
        const root = world();
        for (const dir of ['.', 'app', 'backend']) for (const part of ['hooks', 'skills']) fs.cpSync(path.join(STACK, part), path.join(root, dir, '.claude', part), { recursive: true });
        const tree = (dir: string): string[] => fs.readdirSync(path.join(root, dir, '.alfred'), { recursive: true, encoding: 'utf8' }).filter((f) => !/^state(?:$|[\\/]quality-runs)/.test(f)).sort();
        const run = (command: string) => { const r = spawnSync('bash', ['-c', command], { cwd: root, encoding: 'utf8', env: { ...bare(), CLAUDE_CODE_SESSION_ID: 'one' } }); assert.equal(r.status, 0, `${command}\n${r.stdout}${r.stderr}`); return r.stdout; };
        put(path.join(TMP, 'acct', 'projects', 'p', 'one.jsonl'), '{}\n');
        const at = path.join(root, unit);
        put(path.join(at, '.alfred', 'docs', 'quality', 'ARCHITECTURE-ASSESSMENT.md'), 'As of: main@abcdef1\n');
        const before = others.map(tree);
        const mine = tree(unit);
        const said = run(`node .claude/hooks/quality-run.js plan --skill capture -- '${words}'`);
        assert.ok(said.includes(at), said);
        run(`node .claude/skills/capture-quality/scripts/quality-state.js --root '${at}'`);
        run(`node .claude/skills/capture-awareness/scripts/awareness-state.js --state --project '${at}'`);
        for (const block of BLOCKS) run(`( cd '${at}' && ${block}\n)`);
        assert.deepStrictEqual(others.map(tree), before);
        for (const dir of ['.', 'app', 'backend']) assert.equal(spawnSync('git', ['-C', path.join(root, dir), 'status', '--porcelain'], { encoding: 'utf8' }).stdout, '', dir);
        assert.notDeepStrictEqual(tree(unit), mine, 'the watch file of the docs');
    });
