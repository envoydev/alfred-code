// hook-prelude-stand.test.mts - transcriptField and toolResultOf, the rules-session exception, the part switches under their old
// names, and the auto-run variable.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, execFileSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { HOOKS_DIR, PRELUDE, tempDir, type Env } from './hook-prelude-fixture.mts';

// 2.1.5 M5: no inherited stack env, entrypoint or project dir, and the suite fails on a write under os.tmpdir()'s docs root.
const SUITE = isolateHookSuite();
// Loaded after isolateHookSuite(): a static import is hoisted above it, and loading the prelude applies the stack's variables
// to process.env.
const prelude = await import('../stack/hooks/hook-prelude.mts');
const { hookDisabled, partOff, PART_SWITCHES, yieldToCopiedTwin, standDown, neverSetUp, checkoutsOf, cursorHost, cursorStandDown, PROTECTIVE: PROTECTIVE_SET } = prelude;
const { statePath } = await import('../stack/hooks/layout.mts');

// ---------------------------------------------------------------------------------------------
// the scoring's shared state (mode-output-scoring): parses, the switch, the skill copy, the stack reader, row marks
// ---------------------------------------------------------------------------------------------
const { skillCopyState, oursLoadable, scoringLevel, scoringRounds, scoringOutputs, scoringState, scoringHeldFile, safeSession, stackNamed, producerMarks, sweepScoringFolders } = prelude;
const scoringWrite = (file: string, text: string) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const scoringRoot = fs.realpathSync(tempDir('scoring-root-'));
scoringWrite(path.join(scoringRoot, '.claude', 'skills', 'mode-output-scoring', 'SKILL.md'), '---\nname: mode-output-scoring\n---\n');
// no CLAUDE_PLUGIN_ROOT, so neverSetUp is false; an empty config dir, so no account skill or override reaches in
const scoringBase = { CLAUDE_PROJECT_DIR: scoringRoot, CLAUDE_CONFIG_DIR: tempDir('scoring-cfg-') };
const scoringOn = { ...scoringBase, ALFRED_CODE_SCORING: '1' };
const pickState = (s: ReturnType<typeof scoringState>) => ({ usable: s.usable, on: s.on, source: s.source });

test('transcriptField reads the newest row carrying the key; a torn last row reads null', () => {
    const { transcriptField } = prelude;
    const dir = tempDir('prelude-field-');
    let n = 0;
    const file = (rows: unknown[], tail = '') => { const p = path.join(dir, `t${++n}.jsonl`); fs.writeFileSync(p, rows.map((r) => `${JSON.stringify(r)}\n`).join('') + tail); return p; };
    assert.strictEqual(transcriptField(file([{ version: '2.1.321' }, { type: 'user' }, { version: '2.1.322', entrypoint: 'cli' }, { type: 'last-prompt' }]), 'version'), '2.1.322');
    assert.strictEqual(transcriptField(file([{ version: '2.1.322', entrypoint: 'sdk-cli' }]), 'entrypoint'), 'sdk-cli');
    assert.strictEqual(transcriptField(file([{ type: 'user' }, { type: 'assistant' }]), 'version'), null, 'no row carries the key');
    assert.strictEqual(transcriptField(file([{ version: 5 }]), 'version'), null, 'a value that is no string');
    assert.strictEqual(transcriptField(file([{ version: '2.1.322' }], '{"version":"2.1.3'), 'version'), null, 'a torn last row');
    assert.strictEqual(transcriptField(file([]), 'version'), null, 'an empty file');
    assert.strictEqual(transcriptField(path.join(dir, 'absent.jsonl'), 'version'), null, 'no file');
    fs.rmSync(dir, { recursive: true, force: true });
});

const DECLINE = "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. if it was a file edit, the new_string was NOT written to the file). STOP what you are doing and wait for the user to tell you how to proceed.";
test('toolResultOf reads the tool result of one call id from the transcript tail; declinedByUser names a refused prompt', () => {
    const { toolResultOf, declinedByUser } = prelude;
    const dir = tempDir('prelude-result-');
    let n = 0;
    const result = (id: string, content: unknown, isError?: boolean) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content, ...(isError === undefined ? {} : { is_error: isError }) }] } });
    const file = (rows: unknown[], tail = '') => { const p = path.join(dir, `t${++n}.jsonl`); fs.writeFileSync(p, rows.map((r) => `${JSON.stringify(r)}\n`).join('') + tail); return p; };
    const call = { type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_a', name: 'Agent', input: {} }] } };
    assert.deepStrictEqual(toolResultOf(file([call, result('toolu_a', DECLINE, true)]), 'toolu_a'), { found: true, isError: true, text: DECLINE });
    assert.deepStrictEqual(toolResultOf(file([call, result('toolu_a', [{ type: 'text', text: 'done' }])]), 'toolu_a'), { found: true, isError: false, text: 'done' }, 'a block list joins its text');
    assert.deepStrictEqual(toolResultOf(file([call, result('toolu_b', 'other')]), 'toolu_a'), { found: false }, 'the result of another id');
    assert.deepStrictEqual(toolResultOf(file([call]), 'toolu_a'), { found: false }, 'no result yet');
    assert.deepStrictEqual(toolResultOf(file([result('toolu_a', 'first'), result('toolu_a', 'resumed')]), 'toolu_a').text, 'resumed', 'the newest row wins');
    assert.deepStrictEqual(toolResultOf(file([call, result('toolu_a', 'ok')], '{"type":"user","message":{"content":[{"type":"tool_result","tool_use_id":"toolu_a","con'), 'toolu_a'), { found: true, isError: false, text: 'ok' }, 'a torn last row is skipped');
    assert.deepStrictEqual(toolResultOf(file([call, result('toolu_a', 'x')]), ''), { found: false }, 'no id');
    assert.deepStrictEqual(toolResultOf(file([]), 'toolu_a'), { found: false }, 'an empty file');
    assert.deepStrictEqual(toolResultOf(path.join(dir, 'absent.jsonl'), 'toolu_a'), { found: false }, 'no file');
    assert.deepStrictEqual(toolResultOf('', 'toolu_a'), { found: false }, 'no path');
    assert.deepStrictEqual(toolResultOf(undefined, undefined), { found: false }, 'no arguments');
    const big = file([result('toolu_old', DECLINE, true), { type: 'assistant', pad: 'x'.repeat(3 * 1024 * 1024) }, call]);
    assert.deepStrictEqual(toolResultOf(big, 'toolu_old'), { found: false }, 'a result past the byte budget is not read');
    assert.strictEqual(toolResultOf(big, 'toolu_old', { tailBytes: 4 * 1024 * 1024 }).found, true, 'a caller that read a wider tail before keeps it');
    assert.strictEqual(declinedByUser({ found: true, isError: true, text: DECLINE }), true);
    assert.strictEqual(declinedByUser({ found: true, isError: true, text: "The user doesn't want to proceed with this tool use. The tool use was rejected (eg. x). To tell you how to proceed, the user said:\nno" }), true, 'the said-slot variant');
    assert.strictEqual(declinedByUser({ found: true, isError: false, text: DECLINE }), false, 'not an error result');
    assert.strictEqual(declinedByUser({ found: true, isError: true, text: 'PreToolUse:Agent hook error: Blocked: x' }), false, 'a hook denial is no decline');
    assert.strictEqual(declinedByUser({ found: true, isError: true, text: `Result: ${DECLINE}` }), false, 'the opening decides, not a quote of it');
    assert.strictEqual(declinedByUser({ found: false }), false);
    assert.strictEqual(declinedByUser(null), false);
    fs.rmSync(dir, { recursive: true, force: true });
});

// Workspace stage 4c, Task 4: the rule loader carries the project's rules, so neither the off-list nor the minimal profile stands it down.
test('prelude: hookDisabled and profileOff are false for rules-session whatever the off-list and the profile say', () =>
{
    const { profileOff } = prelude;
    const env = { ALFRED_CODE_HOOKS_OFF: 'rules-session,guard-secret-value', CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' };
    assert.strictEqual(hookDisabled('rules-session', env), false);
    assert.strictEqual(hookDisabled('rules-session.js', env), false);
    assert.strictEqual(profileOff('rules-session', env), false);
});

test('prelude: every other hook still follows both', () =>
{
    const { profileOff } = prelude;
    const env = { ALFRED_CODE_HOOKS_OFF: 'rules-session,guard-secret-value', CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' };
    assert.strictEqual(hookDisabled('guard-secret-value', env), true);
    assert.strictEqual(profileOff('docs-session', env), true);
});

test('until 4.0.0: a stored part switch under the old name still turns the scoring part off', () => {
    const renamedParts: [string, string][] = [['guard-answer', 'communication-reminder'], ['guard-stop-contract', 'guard-stop-contract']];
    for (const [old, hook] of renamedParts) {
        assert.strictEqual(prelude.HOOK_RENAMED[`${old}:scorer`], `${hook}:scoring`);
        assert.strictEqual(prelude.partOff(hook, 'scoring', { ALFRED_CODE_HOOKS_OFF: `history-session, ${old}:scorer` }), true, 'in a list');
        assert.strictEqual(prelude.partOff(hook, 'scoring', { ALFRED_CODE_HOOKS_OFF: `${old.toUpperCase()}:SCORER` }), true, 'any case');
        assert.strictEqual(prelude.hookDisabled(`${hook}.js`, { ALFRED_CODE_HOOKS_OFF: `${old}:scorer` }), false, 'a part never stands the hook down');
        assert.strictEqual(pickState(scoringState(scoringRoot, 's1', { ...scoringOn, ALFRED_CODE_HOOKS_OFF: `${old}:scorer` })).usable, false);
    }
    assert.strictEqual(prelude.partOff('communication-reminder', 'scoring', { ALFRED_CODE_HOOKS_OFF: 'guard-stop-contract:scorer' }), false, 'no other hook');
});

test('until 4.0.0: a copy under the old folder name keeps scoring usable; the new copy decides when both exist', () => {
    const { SCORING_SKILLS } = prelude;
    assert.deepStrictEqual([...SCORING_SKILLS], ['mode-output-scoring', 'mode-output-scorer']);   // legacy
    const OLD = SCORING_SKILLS[1];
    assert.ok(OLD !== undefined, 'the retired skill name');
    const root = fs.realpathSync.native(tempDir('scoring-skew-'));
    const env = { ...scoringOn, CLAUDE_PROJECT_DIR: root };
    const copy = (name: string) => scoringWrite(path.join(root, '.claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\n---\n`);
    assert.strictEqual(scoringState(root, 's1', env).usable, false, 'no copy');
    copy(OLD);
    assert.deepStrictEqual(pickState(scoringState(root, 's1', env)), { usable: true, on: true, source: 'env' }, 'the old copy alone');
    scoringWrite(path.join(root, '.claude', 'settings.json'), JSON.stringify({ skillOverrides: { [OLD]: 'off' } }));
    assert.strictEqual(scoringState(root, 's1', env).usable, false, 'switched off under its own name');
    const [CURRENT] = SCORING_SKILLS;
    assert.ok(CURRENT !== undefined, 'the current skill name');
    copy(CURRENT);
    assert.strictEqual(scoringState(root, 's1', env).usable, true, 'the new copy decides; no override names it');
    for (const t of [`/${OLD} explain closures`, `using ${OLD}, explain closures`, `/task-solve /${OLD} fix it`])
        assert.strictEqual(stackNamed(t), true, t);
    assert.strictEqual(stackNamed(`what does \`/${OLD}\` do`), false, 'inline code is talk');
    assert.strictEqual(stackNamed(`/${OLD}s explain x`), false, 'a near name is no stack');
});

test('until 4.0.0: a stored part switch spelled with .js on the hook name still turns the scoring part off (review M1)', () => {
    const renamedParts: [string, string][] = [['guard-answer', 'communication-reminder'], ['guard-stop-contract', 'guard-stop-contract']];
    for (const [old, hook] of renamedParts) {
        assert.strictEqual(prelude.partOff(hook, 'scoring', { ALFRED_CODE_HOOKS_OFF: `${old}.js:scorer` }), true, `${old}.js:scorer`);
        assert.strictEqual(prelude.partOff(hook, 'scoring', { ALFRED_CODE_HOOKS_OFF: ` ${old.toUpperCase()}.JS:Scorer ` }), true, 'any case');
        assert.strictEqual(prelude.partOff(hook, 'scoring', { ALFRED_CODE_HOOKS_OFF: `${hook}.js:scoring` }), true, 'the new part with .js');
    }
    assert.strictEqual(prelude.partOff('docs-session', 'block', { ALFRED_CODE_HOOKS_OFF: 'docs-session.js:block' }), true, 'an unrenamed part with .js');
});

// ---- the standing auto-run (mode commands v2 stage 3, Task 4): the mode file's own ALFRED_CODE_AUTO_RUN=1 ----
// Each case loads the prelude in a child of its own, since autoRunStanding is memoised per process.
const STAND_GIT = spawnSync('git', ['--version']).status === 0;
const standTmp = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'standing-')));
test.after(() => fs.rmSync(standTmp, { recursive: true, force: true }));
const standAcct = fs.mkdtempSync(path.join(standTmp, 'acct-'));
const K_RUN = 'ALFRED_CODE_AUTO_RUN';
interface StandProject { name: string; root: string; env?: Env }
const putJson = (file: string, o: unknown) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(o)); };
const modeFileIn = (root: string) => path.join(root, '.claude', 'settings.local.json');
const stampOf = (p: StandProject) => statePath(p.root, 'approvals', 'APPROVAL', {});
const gitIn = (cwd: string, args: string[]) => execFileSync('git', args, { cwd, stdio: 'ignore', env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(standTmp, 'none.gitconfig'), GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' } });
const blank = (name: string): StandProject => ({ name, root: fs.mkdtempSync(path.join(standTmp, `${name}-`)) });
const withMode = (p: StandProject, value = '1') => { putJson(modeFileIn(p.root), { env: { [K_RUN]: value } }); return p; };
const inRepo = (p: StandProject) => { gitIn(p.root, ['init', '-q']); return p; };
const standing = () => withMode(blank('standing'));
const envOnly = () => ({ ...blank('env-only'), env: { [K_RUN]: '1' } });
const sharedOnly = () => { const p = blank('shared-only'); putJson(path.join(p.root, '.claude', 'settings.json'), { env: { [K_RUN]: '1' } }); return p; };
const variablesOnly = () => { const p = blank('variables-only'); fs.mkdirSync(path.join(p.root, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(p.root, '.alfred', '.variables'), `${K_RUN}=1\n`); return p; };
const trackedRepoWith1 = () => { const p = withMode(inRepo(blank('tracked'))); gitIn(p.root, ['add', '-f', '.claude/settings.local.json']);
    gitIn(p.root, ['commit', '-qm', 'x']); return p; };
const linkedClaudeWith1 = () => { const p = blank('linked'); const real = fs.mkdtempSync(path.join(standTmp, 'real-'));
    putJson(path.join(real, 'settings.local.json'), { env: { [K_RUN]: '1' } }); fs.symlinkSync(real, path.join(p.root, '.claude'), 'dir'); return p; };
const numberOne = () => { const p = blank('number'); putJson(modeFileIn(p.root), { env: { [K_RUN]: 1 } }); return p; };
const repoStanding = () => withMode(inRepo(blank('repo-standing')));
const repoWithout1 = () => withMode(inRepo(blank('repo-without')), '0');
const writeStamp = (p: StandProject, sid: string) => { fs.mkdirSync(path.dirname(stampOf(p)), { recursive: true });
    fs.writeFileSync(stampOf(p), `AUTO - "/alfred-code:mode:auto-run on"\nsession: ${sid}\nskill: alfred-code:mode:auto-run\ntranscript-size: 0\n`); };
let hiddenHooks: string | null = null;
const hiddenPrelude = () =>
{
    if (!hiddenHooks)
    {
        hiddenHooks = path.join(standTmp, 'hooks-without-helper');
        fs.cpSync(HOOKS_DIR, hiddenHooks, { recursive: true, filter: (src: string) => path.basename(src) !== 'mode-settings.mts' });
    }
    return path.join(hiddenHooks, 'hook-prelude.mts');
};
// `expr` is an expression whose JSON is returned, or with `statement` a statement run for its effect.
function inChild(p: StandProject, expr: string, { hideHelper = false, statement = false, pathPrefix = null }: { hideHelper?: boolean; statement?: boolean; pathPrefix?: string | null } = {}): unknown
{
    const script = [`const { approvalStamp, autoStampLive, autoRunFor, autoRunStanding } = require(${JSON.stringify(hideHelper ? hiddenPrelude() : PRELUDE)});`,
        `const ROOT = ${JSON.stringify(p.root)}; const PLAN_ID = 'some-plan';`,
        statement ? `${expr}; process.stdout.write('null');` : `const out = (${expr}); process.stdout.write(JSON.stringify(out === undefined ? null : out));`].join('\n');
    const env: NodeJS.ProcessEnv = { ...process.env, ...(p.env || {}), CLAUDE_CONFIG_DIR: standAcct };
    delete env.CLAUDE_PROJECT_DIR;
    if (pathPrefix) env.PATH = `${pathPrefix}${path.delimiter}${env.PATH}`;
    const r = spawnSync(process.execPath, ['-e', script], { cwd: p.root, env, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`${p.name}: ${r.stderr}`);
    return JSON.parse(r.stdout);
}
// The git calls a statement makes: a logging `git` shim first on the child's PATH.
function gitCalls(p: StandProject, statement: string)
{
    const shim = fs.mkdtempSync(path.join(standTmp, 'shim-'));
    const log = path.join(shim, 'calls.log');
    const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim();
    fs.writeFileSync(path.join(shim, 'git'), `#!/bin/sh\necho call >> "${log}"\nexec "${real}" "$@"\n`, { mode: 0o755 });
    inChild(p, statement, { statement: true, pathPrefix: shim });
    return fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').length : 0;
}

test('the variable: every session is under auto-run, and no stamp file is read or written', () =>
{
    const p = standing();
    for (const sid of ['sess-a', 'sess-b'])
    {
        assert.partialDeepStrictEqual(inChild(p, `approvalStamp({ session_id: '${sid}', cwd: ROOT })`),
            { first: 'AUTO - "ALFRED_CODE_AUTO_RUN=1"', session: sid, live: true, skill: '' });
    }
    assert.strictEqual(inChild(p, 'autoRunFor({ session_id: \'sess-b\', cwd: ROOT }, undefined, null)'), true);
    assert.ok(!fs.existsSync(stampOf(p)));
});
test('no session id: not under it', () =>
{
    const p = standing();
    assert.strictEqual(inChild(p, 'approvalStamp({ cwd: ROOT })'), null);
    assert.strictEqual(inChild(p, 'autoStampLive({ cwd: ROOT })'), false);
});
test('a plan\'s own stamp is not answered from the variable', () =>
    assert.strictEqual(inChild(standing(), 'approvalStamp({ session_id: \'s\', cwd: ROOT }, undefined, PLAN_ID)'), null));
test('not honoured: the launch env, settings.json, .variables, a tracked file, a linked .claude, the number 1', { skip: !STAND_GIT || process.platform === 'win32' }, () =>
{
    for (const p of [envOnly(), sharedOnly(), variablesOnly(), trackedRepoWith1(), linkedClaudeWith1(), numberOne()])
    {
        assert.strictEqual(inChild(p, 'autoRunStanding(ROOT)'), false, p.name);
        assert.strictEqual(inChild(p, 'autoStampLive({ session_id: \'s\', cwd: ROOT })'), false, p.name);
    }
});
test('a copy without the helper honours nothing', () => assert.strictEqual(inChild(standing(), 'autoRunStanding(ROOT)', { hideHelper: true }), false));
test('git is asked at most once per process, and never when the value is not 1', { skip: !STAND_GIT || process.platform === 'win32' }, () =>
{
    assert.strictEqual(gitCalls(repoStanding(), 'for (let i = 0; i < 5; i++) approvalStamp({ session_id: \'s\', cwd: ROOT })'), 1);
    assert.strictEqual(gitCalls(repoWithout1(), 'approvalStamp({ session_id: \'s\', cwd: ROOT })'), 0);
});
test('a session-named stamp file of another session does not outrank the variable', () =>
{
    const p = standing();
    writeStamp(p, 'other-session');
    assert.strictEqual(inChild(p, 'approvalStamp({ session_id: \'mine\', cwd: ROOT }).session'), 'mine');
});

// ---- the answer's source (mode commands v2 stage 3, Task 5, D25): who gave an ask's answer, from its own row ----
test('byUser: a string opening user, on the row itself, and nothing else', () =>
{
    const pd = (source: unknown) => ({ permissionDecision: { source } });
    for (const row of [pd('user_temporary'), pd('user_permanent'), pd('user')]) assert.strictEqual(prelude.byUser(row), true);
    for (const row of [pd('hook'), pd('USER_TEMPORARY'), pd('superuser'), pd(['user_temporary']), pd({ a: 1 }), pd(1), pd(''), pd(undefined), {}, null, undefined,
        { toolUseResult: { permissionDecision: { source: 'user_temporary' } } }]) assert.strictEqual(prelude.byUser(row), false, JSON.stringify(row));
});
