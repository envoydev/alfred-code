// The workspace CLI (plan Task 11): one verb per test over throwaway trees, each read back from the files it wrote.
import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import * as agentModels from '../stack/hooks/agent-models.mts';
import * as ws from '../scripts/install/workspace.mts';
import * as stampModule from '../scripts/install/stamp-command.mts';
import { renderPlanTable } from '../scripts/workspace/plan-table.mts';
import { putWorkspace, readWorkspaceRecord, readWorkspaceValues, type WorkspaceRecord } from './workspace-fixture.mts';
import { heldFile, heldValues } from './variables-fixture.mts';

const { valueHash } = stampModule;

const CLI = path.join(import.meta.dirname, '..', 'scripts', 'workspace.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'workspace-cli-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));
type EnvVars = Record<string, string | undefined>;
// The caller's stack variables and plugin options stay out: an inherited ALFRED_CODE_HOOKS_OFF, ALFRED_CODE_UNATTENDED or
// CLAUDE_PLUGIN_OPTION_HOOK_PROFILE changes what status and include print. A case that needs one sets it.
const callerEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) => !key.startsWith('ALFRED_CODE_') && !key.startsWith('CLAUDE_PLUGIN_OPTION_')));
const ENV: EnvVars & { CLAUDE_CONFIG_DIR: string } = { ...callerEnv, CLAUDE_CONFIG_DIR: path.join(TMP, 'acct') };
ENV.ALFRED_CODE_WORKSPACE = '1';   // on by default since 3.0.0; pinned so a launch 0 in the caller's env cannot freeze it

// { rel: { stamp, git, record, file } } under a fresh folder; returns rel -> real path.
interface TreeNode { stamp?: boolean; git?: boolean; record?: Partial<WorkspaceRecord>; legacy?: boolean }
const tree = (spec: Record<string, TreeNode>): ((rel?: string) => string) =>
{
    const top = fs.mkdtempSync(path.join(TMP, 't-'));
    for (const [rel, o] of Object.entries(spec))
    {
        const dir = path.join(top, ...rel.split('/'));
        fs.mkdirSync(dir, { recursive: true });
        if (o.git) execFileSync('git', ['init', '-q'], { cwd: dir });
        if (o.stamp) { fs.mkdirSync(path.join(dir, '.claude'), { recursive: true }); fs.writeFileSync(path.join(dir, '.claude', 'alfred-code.stamp'), 'sha: x\n'); }
        if (o.record !== undefined) putWorkspace(dir, o.record, o.legacy ? { legacy: true } : {});
    }
    return (rel = '.') => fs.realpathSync.native(path.join(top, ...rel.split('/')));
};
const cli = (...argv: string[]) => { const r = spawnSync(process.execPath, [CLI, ...argv], { encoding: 'utf8', env: ENV }); return { out: r.stdout, err: r.stderr, code: r.status }; };
// The record's set values, through the fixture's one reader (null when the project holds none).
const wsFile = (root: string, dataRoot = '.alfred') => readWorkspaceValues(root, { dataRoot });
const stampText = (root: string) => fs.readFileSync(path.join(root, '.claude', 'alfred-code.stamp'), 'utf8');
const joined = () => tree({ ws: { stamp: true, record: { children: ['api'] } }, 'ws/api': { stamp: true, git: true, record: { parent: '..' } } });

test('parent prints none, a joinable parent, or the reason a folder cannot be a child', () =>
{
    const at = tree({ alone: { git: true }, ws: { stamp: true }, 'ws/api': { git: true }, 'ws/plain': {}, repo: { stamp: true, git: true }, 'repo/sub': {} });
    assert.deepStrictEqual(cli('parent', '--root', at('alone')), { out: 'parent: none\n', err: '', code: 0 });
    assert.strictEqual(cli('parent', '--root', at('ws/api')).out, 'parent: ..\tchild=yes\tname=ws\n');
    assert.strictEqual(cli('parent', '--root', at('ws/plain')).out, 'parent: ..\tchild=no\twhy=not-a-checkout\tname=ws\n');
    assert.strictEqual(cli('parent', '--root', at('repo/sub')).out, 'parent: ..\tchild=no\twhy=same-repo\tname=repo\n');
});

test('register writes the parent line here and the child line in the parent, the parent\'s first', () =>
{
    const at = tree({ ws: { stamp: true }, 'ws/apps/api': { git: true } });
    const r = cli('register', '--root', at('ws/apps/api'));
    assert.strictEqual(r.code, 0, r.out + r.err);
    assert.strictEqual(r.out, 'workspace: parent ../.. written\nworkspace: child apps/api written in ../..\n');
    assert.deepStrictEqual(wsFile(at('ws/apps/api')), { parent: '../..' });
    assert.deepStrictEqual(wsFile(at('ws')), { children: ['apps/api'] });
    const again = cli('register', '--root', at('ws/apps/api'));
    assert.strictEqual(again.code, 0);
    assert.deepStrictEqual(wsFile(at('ws')), { children: ['apps/api'] }, 'a second register writes no second line');
    const none = tree({ alone: { git: true } });
    const refused = cli('register', '--root', none('alone'));
    assert.strictEqual(refused.code, 2);
    assert.match(refused.out, /^!! workspace: /m);
});

test('a held parent lock exits 3 and leaves neither file written', () =>
{
    const at = tree({ ws: { stamp: true, record: {} }, 'ws/api': { git: true } });
    fs.writeFileSync(path.join(at('ws'), '.alfred', 'workspace.lock'), String(process.pid));
    const r = cli('register', '--root', at('ws/api'));
    assert.strictEqual(r.code, 3, r.out);
    assert.match(r.out, /^!! workspace: .*locked.*the join is offered again at the next update/m);
    assert.deepStrictEqual(wsFile(at('ws')), {});
    assert.strictEqual(wsFile(at('ws/api')), null);
});

test('unregister removes the parent\'s child line and this project\'s parent line', () =>
{
    const at = tree({ ws: { stamp: true, record: { children: ['api', 'web'] } }, 'ws/api': { stamp: true, git: true, record: { parent: '..', ignore: { skill: ['x'] } } } });
    const r = cli('unregister', '--root', at('ws/api'));
    assert.strictEqual(r.code, 0, r.out);
    assert.deepStrictEqual(wsFile(at('ws')), { children: ['web'] });
    assert.deepStrictEqual(wsFile(at('ws/api')), { ignore: { skill: ['x'] } });
});

test('join --answer none writes role standalone, join joins as the role ask\'s Child does, and any other answer is bad input', () =>
{
    const at = tree({ ws: { stamp: true }, 'ws/api': { git: true }, 'ws/web': { git: true } });
    assert.strictEqual(cli('join', '--root', at('ws/web'), '--answer', 'none').out, 'role: standalone\njoin: none\n');
    assert.deepStrictEqual(wsFile(at('ws/web')), { role: 'standalone', above: '..' });
    const r = cli('join', '--root', at('ws/api'), '--answer', 'join');
    assert.strictEqual(r.code, 0);
    assert.match(r.out, /role: child of \.\. \(ws\)\njoin: join\n$/);
    assert.deepStrictEqual(wsFile(at('ws/api')), { parent: '..', above: '..' });
    assert.deepStrictEqual(wsFile(at('ws')), { children: ['api'] });
    const bad = cli('join', '--root', at('ws/api'), '--answer', 'maybe');
    assert.strictEqual(bad.code, 2);
    assert.match(bad.out, /^!! workspace: --answer takes join or none/m);
});

// Every file under `dir` by its posix path, the folders in `skip` left out.
const filesOf = (dir: string, skip: string[] = []): Record<string, string> =>
{
    const out: Record<string, string> = {};
    const walk = (d: string): void =>
    {
        for (const e of fs.readdirSync(d, { withFileTypes: true }))
        {
            const p = path.join(d, e.name);
            const rel = path.relative(dir, p).split(path.sep).join('/');
            if (skip.some((s) => rel === s || rel.startsWith(`${s}/`))) continue;
            if (e.isDirectory()) walk(p);
            else out[rel] = fs.readFileSync(p, 'utf8');
        }
    };
    walk(dir);
    return out;
};
const asksOf = (text: string): string[][] => text.split('\n').filter((l) => l.startsWith('ask: ')).map((l) => l.slice('ask: '.length).split('\t'));

test('AC2: role --when init prints the role and one ask line per option, Recommended first; Child changes the parent by its one child line', () =>
{
    const at = tree({ ws: { stamp: true, record: { children: ['web'] } }, 'ws/web': { stamp: true, git: true, record: { parent: '..' } }, 'ws/api': { git: true }, 'ws/web/sub': {} });
    assert.strictEqual(cli('role', '--root', at('ws/api'), '--when', 'init').out, 'role: standalone (no role recorded)\nask: Child of .. (ws) (Recommended)\tchild\nask: Standalone\tstandalone\nask: Root\troot\n');
    assert.strictEqual(cli('role', '--root', at('ws/web/sub'), '--when', 'init').out,
        'role: standalone (no role recorded)\nwhy: .. (web) is the same git repository - this folder is part of it, not a project of its own\nask: Standalone (Recommended)\tstandalone\nask: Root\troot\n');
    const before = filesOf(at('ws'), ['api']);
    const r = cli('role', '--root', at('ws/api'), '--answer', 'child');
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /^role: child of \.\. \(ws\)$/m);
    const after = filesOf(at('ws'), ['api']);
    // the record itself converts at this write (the old file becomes workspace.json); no other file appears or goes
    const isRecord = (rel: string) => /^\.alfred\/workspace(\.json)?$/.test(rel);
    const others = (files: Record<string, string>) => Object.keys(files).filter((rel) => !isRecord(rel)).sort();
    assert.deepStrictEqual(others(after), others(before), 'no file appeared or went in the parent\'s tree');
    for (const rel of Object.keys(before)) if (!isRecord(rel)) assert.strictEqual(after[rel], before[rel], rel);
    assert.deepStrictEqual(wsFile(at('ws')), { children: ['web', 'api'] }, 'the parent changed by exactly its one child');
    assert.deepStrictEqual(wsFile(at('ws/api')), { parent: '..', above: '..' });
    assert.strictEqual(cli('role', '--root', at('ws/api'), '--when', 'init', '--answer', 'nonsense').code, 2);
    assert.strictEqual(cli('role', '--root', at('ws/api'), '--when', 'later').code, 2, 'a --when outside init, update and configure is bad input');
});

test('AC3 + AC4: each tree change asks once at update; the first option applied unattended leaves two more updates quiet with no file changed', () =>
{
    const cases: Record<string, [Record<string, TreeNode>, string, string, string]> = {
        never: [{ ws: { stamp: true }, 'ws/api': { stamp: true, git: true } }, 'ws/api', 'Join .. (ws) (Recommended)', 'child of .. (ws)'],
        above: [{ ws: { stamp: true }, 'ws/api': { stamp: true, git: true, record: { role: 'standalone', above: 'none' } } }, 'ws/api', 'Join .. (ws) (Recommended)', 'child of .. (ws)'],
        'parent-gone': [{ ws: {}, 'ws/api': { stamp: true, git: true, record: { parent: '..' } } }, 'ws/api', 'Become standalone (Recommended)', 'standalone'],
        rejoin: [{ ws: { stamp: true, record: {} }, 'ws/api': { stamp: true, git: true, record: { parent: '..' } } }, 'ws/api', 'Rejoin .. (ws) (Recommended)', 'child of .. (ws)'],
        between: [{ ws: { stamp: true, record: { children: ['apps/api'] } }, 'ws/apps': { stamp: true }, 'ws/apps/api': { stamp: true, git: true, record: { parent: '../..' } } }, 'ws/apps/api', 'Stay child of ../.. (ws) (Recommended)', 'child of ../.. (ws)'],
    };
    for (const [kind, [spec, rel, first, role]] of Object.entries(cases))
    {
        const at = tree(spec);
        const asks = asksOf(cli('role', '--root', at(rel), '--when', 'update').out);
        const answerKey = asks[0]?.[1];
        assert.strictEqual(asks[0]?.[0], first, kind);
        assert.ok(answerKey !== undefined, kind);
        const r = cli('role', '--root', at(rel), '--answer', answerKey);
        assert.strictEqual(r.code, 0, `${kind}: ${r.out}`);
        const files = filesOf(at('ws'));
        for (let i = 0; i < 2; i++) assert.strictEqual(cli('role', '--root', at(rel), '--when', 'update').out, `role: ${role}\n`, `${kind}: update ${i + 1} asks nothing`);
        assert.deepStrictEqual(filesOf(at('ws')), files, `${kind}: no file changed`);
    }
    const off = tree({ ws: { stamp: true }, 'ws/api': { stamp: true, git: true } });
    const r = spawnSync(process.execPath, [CLI, 'role', '--root', off('ws/api'), '--when', 'update'], { encoding: 'utf8', env: { ...ENV, ALFRED_CODE_WORKSPACE: '0' } });
    assert.strictEqual(r.stdout, 'role: workspace off\n', 'the kill switch asks nothing');
});

test('AC5: configure\'s moves write D1\'s lines; root to standalone with a child is refused, naming it; Keep is first in each', () =>
{
    const at = tree({ ws: { stamp: true }, 'ws/api': { stamp: true, git: true }, 'ws/web': { stamp: true, git: true } });
    const answer = (rel: string, a: string) => { const r = cli('role', '--root', at(rel), '--answer', a); assert.strictEqual(r.code, 0, `${rel} ${a}: ${r.out}`); return r.out; };
    assert.deepStrictEqual(asksOf(cli('role', '--root', at('ws/api')).out)[0], ['Keep (Recommended)', 'stay']);
    answer('ws/api', 'root');
    assert.deepStrictEqual(wsFile(at('ws/api')), { role: 'root', above: '..' }, 'standalone to root');
    answer('ws/api', 'join:..');
    assert.deepStrictEqual(wsFile(at('ws/api')), { parent: '..', above: '..' }, 'root to child: the role line goes');
    assert.deepStrictEqual(wsFile(at('ws')), { children: ['api'] });
    assert.deepStrictEqual(asksOf(cli('role', '--root', at('ws/api')).out).map((a) => a[0]), ['Keep (Recommended)', 'Leave and become standalone', 'Leave and become a root']);
    answer('ws/api', 'leave:standalone');
    assert.deepStrictEqual(wsFile(at('ws/api')), { role: 'standalone', above: '..' }, 'child to standalone');
    assert.deepStrictEqual(wsFile(at('ws')), {});
    answer('ws/web', 'child');
    answer('ws/web', 'leave:root');
    assert.deepStrictEqual(wsFile(at('ws/web')), { role: 'root', above: '..' }, 'child to root');
    answer('ws/web', 'join:..');
    assert.deepStrictEqual(asksOf(cli('role', '--root', at('ws')).out)[0], ['Keep (Recommended)', 'stay']);
    const before = wsFile(at('ws'));
    const refused = cli('role', '--root', at('ws'), '--answer', 'standalone');
    assert.strictEqual(refused.code, 2, refused.out);
    assert.match(refused.out, /^!! workspace: this project is the root of web - each child leaves first/m);
    assert.deepStrictEqual(wsFile(at('ws')), before, 'the refusal wrote nothing');
});

test('AC6: status prints child of .., root of 2 children, standalone, standalone (no role recorded) and workspace off', () =>
{
    const at = tree({
        ws: { stamp: true, record: { children: ['api', 'web'] } },
        'ws/api': { stamp: true, git: true, record: { parent: '..' } },
        'ws/web': { stamp: true, git: true, record: { parent: '..' } },
        solo: { stamp: true, git: true, record: { role: 'standalone', above: 'none' } },
        fresh: { stamp: true, git: true },
    });
    const first = (rel: string, e: EnvVars = ENV) => spawnSync(process.execPath, [CLI, 'status', '--root', at(rel)], { encoding: 'utf8', env: e }).stdout.split('\n')[0];
    assert.strictEqual(first('ws/api'), 'role: child of .. (ws)');
    assert.strictEqual(first('ws'), 'role: root of 2 children');
    assert.strictEqual(first('solo'), 'role: standalone');
    assert.strictEqual(first('fresh'), 'role: standalone (no role recorded)');
    assert.strictEqual(first('ws/api', { ...ENV, ALFRED_CODE_WORKSPACE: '0' }), 'role: workspace off');
});

// R067 (burn-down 2026-11-04): the excludes are written for every stamped folder above, joined or not, so validate's load
// check keys on this count, never on a linked parent alone.
test('R067: status counts the installed folders above, an unlinked nested project included', () =>
{
    const at = tree({
        ws: { stamp: true, record: { role: 'root' } },
        'ws/nested': { stamp: true, git: true, record: { role: 'standalone', above: '..' } },
        'ws/api': { stamp: true, git: true },
        solo: { stamp: true, git: true },
    });
    const line = (rel: string, e: EnvVars = ENV) => spawnSync(process.execPath, [CLI, 'status', '--root', at(rel)], { encoding: 'utf8', env: e }).stdout.split('\n').find((l) => l.startsWith('installed-above: '));
    assert.strictEqual(line('ws/nested'), 'installed-above: 1', 'a nested project that never joined still carries the excludes');
    assert.strictEqual(line('ws/api'), 'installed-above: 1');
    assert.strictEqual(line('solo'), 'installed-above: 0');
    assert.strictEqual(line('ws/nested', { ...ENV, ALFRED_CODE_WORKSPACE: '0' }), 'installed-above: 0', 'off freezes every lookup');
});

test('R067: validate runs its load check wherever an installed folder sits above, joined or not', () =>
{
    const body = fs.readFileSync(path.join(import.meta.dirname, '..', 'setup-plugin', 'commands', 'validate.md'), 'utf8');
    assert.match(body, /node "\$TMP\/repo\/scripts\/workspace\.js" status --root \. \| grep -qE '\^installed-above: \[1-9\]' && node "\$TMP\/repo\/scripts\/workspace\.js" check-loads --root \./);
    assert.doesNotMatch(body, /grep -q '\^workspace: parent \\\.\\\.' && node "\$TMP\/repo\/scripts\/workspace\.js" check-loads/);
});

test('status prints show\'s notes: the HOOKS_OFF line, the not-read line and the credential line, never a value (AC17)', () =>
{
    const at = joined();
    const token = `ghp_${'Q7'.repeat(14)}`;
    fs.writeFileSync(path.join(at('ws/api'), '.alfred', '.variables'), `ALFRED_CODE_HOOKS_OFF=guard-secret-value\nALFRED_CODE_CONFIG_PROTECT=0\nALFRED_CODE_X_TOKEN=${token}\n`);
    const r = cli('status', '--root', at('ws/api'));
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /^!! variables: ALFRED_CODE_HOOKS_OFF in \.variables is not read - it lives in \.claude\/settings\.local\.json$/m);
    assert.match(r.out, /^!! variables: ALFRED_CODE_CONFIG_PROTECT in \.variables is not read - only the stack's variables are; a guard switch stays in \.claude\/settings\.json$/m);
    assert.match(r.out, /^!! variables: ALFRED_CODE_X_TOKEN in \.variables looks like a credential - keep it in \.alfred\/\.secrets$/m);
    assert.ok(!r.out.includes(token) && !r.out.includes('guard-secret-value'), 'no value printed');
});

test('status prints each chain key with its source and no value', () =>
{
    const at = joined();
    const value = (n: number) => `v${n}-${'Z9'.repeat(8)}`;
    fs.writeFileSync(path.join(at('ws'), '.alfred', '.secrets'), `SHARED_TOKEN=${value(1)}\nROOT_ONLY=${value(2)}\n`);
    fs.writeFileSync(path.join(at('ws/api'), '.alfred', '.secrets'), `SHARED_TOKEN=${value(3)}\nAPI_ONLY=${value(4)}\n`);
    const r = cli('status', '--root', at('ws/api'));
    assert.strictEqual(r.code, 0, r.out);
    const lines = r.out.split('\n').filter((l) => l.startsWith('secrets: '));
    assert.deepStrictEqual(lines.sort(), ['secrets: API_ONLY own', 'secrets: ROOT_ONLY from ..', 'secrets: SHARED_TOKEN own'].sort());
    for (const n of [1, 2, 3, 4]) assert.ok(!r.out.includes(value(n)), 'no value printed');
});

// The CLI loads hook-prelude for its blocking stdio, and the prelude applies the chain to process.env at load: show must
// still name where each value comes from, run from the project as status runs it - never `env` for an inherited one.
test('variables.js show run from the project names an inherited value from <rel>, not env', () =>
{
    const at = joined();
    fs.writeFileSync(path.join(at('ws'), '.alfred', '.variables'), 'ALFRED_CODE_SCORING_LEVEL=90\n');
    fs.writeFileSync(path.join(at('ws/api'), '.alfred', '.variables'), 'ALFRED_CODE_HISTORY=4\n');
    const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'variables.js'), 'show', '--root', '.'], { cwd: at('ws/api'), encoding: 'utf8', env: ENV });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.match(r.stdout, /^ALFRED_CODE_SCORING_LEVEL=90 \(from \.\.\)$/m, r.stdout);
    assert.match(r.stdout, /^ALFRED_CODE_HISTORY=4 \(own\)$/m);
    assert.match(r.stdout, /^ALFRED_CODE_TURN_CHECK=0 \(default\)$/m, 'a key no file holds reads its default, not the env the prelude filled');
});

test('ignore --add and --remove edit this project\'s ignore lines', () =>
{
    const at = joined();
    assert.strictEqual(cli('ignore', '--root', at('ws/api'), '--add', 'skill sqlite').code, 0);
    assert.strictEqual(cli('ignore', '--root', at('ws/api'), '--add', 'env ALFRED_CODE_SCORING').code, 0);
    assert.deepStrictEqual(wsFile(at('ws/api')), { parent: '..', ignore: { skill: ['sqlite'], env: ['ALFRED_CODE_SCORING'] } });
    assert.strictEqual(cli('ignore', '--root', at('ws/api'), '--remove', 'skill sqlite').code, 0);
    assert.deepStrictEqual(wsFile(at('ws/api')), { parent: '..', ignore: { env: ['ALFRED_CODE_SCORING'] } });
    assert.strictEqual(cli('ignore', '--root', at('ws/api'), '--add', 'colour blue').code, 2);
});

test('children prints each direct child as ok or gone', () =>
{
    const at = tree({ ws: { stamp: true, record: { children: ['api', 'gone', 'deep/web'] } }, 'ws/api': { stamp: true, git: true, record: { parent: '..', children: ['tool'] } }, 'ws/api/tool': { stamp: true }, 'ws/deep/web': { stamp: true } });
    assert.strictEqual(cli('children', '--root', at('ws')).out, 'child: api\tok\nchild: gone\tgone\nchild: deep/web\tok\n');
});

test('status names the parent, the own, ignored and inherited lines, and the last load check', () =>
{
    const at = joined();
    fs.appendFileSync(path.join(at('ws/api'), '.claude', 'alfred-code.stamp'), 'own-picks: skill/npm\n');
    putWorkspace(at('ws/api'), { ...readWorkspaceRecord(at('ws/api')).record, ignore: { skill: ['sqlite'] } });
    const plan = path.join(TMP, 'installed.json');
    fs.writeFileSync(plan, JSON.stringify({ skills: ['javascript', 'npm'], rules: ['alfred-security'], plugins: [{ name: 'alfred-code' }] }));
    const r = cli('status', '--root', at('ws/api'), '--installed', plan);
    assert.strictEqual(r.out, 'role: child of .. (ws)\nworkspace: parent ..\nworkspace: parent-folder ws\ninstalled-above: 1\nown: skill npm\nignored: skill sqlite\nmodels: none\nfrom-root: plugin alfred-code, rule alfred-security, skill javascript\ndocs: -\nmemory: -\ncheck: never\n');
    fs.mkdirSync(path.join(at('ws/api'), '.alfred', 'state'), { recursive: true });
    fs.writeFileSync(path.join(at('ws/api'), '.alfred', 'state', 'workspace-check.json'), JSON.stringify({ at: '2026-10-26T10:00:00Z', state: 'clean', misses: [] }));
    assert.match(cli('status', '--root', at('ws/api')).out, /^from-root: unknown - pass --installed <plan json>\ndocs: -\nmemory: -\ncheck: clean 2026-10-26T10:00:00Z\n$/m);
    const alone = tree({ alone: { git: true } });
    assert.strictEqual(cli('status', '--root', alone('alone')).out, 'role: standalone (no role recorded)\nworkspace: parent none\ninstalled-above: 0\nown: -\nignored: -\nmodels: none\nfrom-root: unknown - pass --installed <plan json>\ncheck: never\n');
});

test('status names the ancestor docs roots and the memory index it reads, or ignored', () =>
{
    const at = tree({ ws: { stamp: true, record: { children: ['api', 'web'] } }, 'ws/api': { stamp: true, git: true, record: { parent: '..' } }, 'ws/web': { stamp: true, git: true, record: { parent: '..', ignore: { docs: ['root'], memory: ['root'] } } } });
    const docs = path.join(at('ws'), '.alfred', 'docs');
    fs.mkdirSync(path.join(docs, 'architecture'), { recursive: true });
    const index = path.join(ENV.CLAUDE_CONFIG_DIR, 'projects', at('ws').normalize('NFC').replace(/[^A-Za-z0-9]/g, '-'), 'memory', 'MEMORY.md');
    fs.mkdirSync(path.dirname(index), { recursive: true });
    fs.writeFileSync(index, '- a note\n');
    const lines = (rel: string, e: EnvVars = ENV) => spawnSync(process.execPath, [CLI, 'status', '--root', at(rel)], { encoding: 'utf8', env: e }).stdout.split('\n').filter((l) => /^(docs|memory): /.test(l));
    assert.deepStrictEqual(lines('ws/api'), [`docs: ${docs}`, `memory: ${index}`]);
    assert.deepStrictEqual(lines('ws/web'), ['docs: ignored', 'memory: ignored']);
    assert.deepStrictEqual(lines('ws'), [], 'the root reads no ancestor');
    assert.deepStrictEqual(lines('ws/api', { ...ENV, ALFRED_CODE_WORKSPACE: '0' }), [], 'nor does a child with the switch at 0');
    fs.writeFileSync(index, '');
    assert.deepStrictEqual(lines('ws/api'), [`docs: ${docs}`, 'memory: -'], 'an empty index is none');
});

test('account-instructions: --check, --apply records the row in each named stamp, --decline over two roots writes both, --remove takes the key at its hash', () =>
{
    const one = joined();
    const two = joined();
    fs.writeFileSync(path.join(one('ws'), 'CLAUDE.md'), '# team\n');
    const acct = ENV.CLAUDE_CONFIG_DIR;
    fs.rmSync(acct, { recursive: true, force: true });
    assert.strictEqual(cli('account-instructions', '--root', one('ws/api'), '--check').out, 'instructions-both: ask\n');
    const applied = cli('account-instructions', '--root', one('ws/api'), '--root', two('ws/api'), '--apply');
    assert.strictEqual(applied.code, 0, applied.out);
    const row = `settings.json:${ws.INSTRUCTION_KEY}=${valueHash(JSON.stringify('claude-md-and-agents-md'))}`;
    for (const root of [one('ws/api'), two('ws/api')]) assert.match(stampText(root), new RegExp(`^managed-account: ${row.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'm'));
    assert.strictEqual(JSON.parse(fs.readFileSync(path.join(acct, 'settings.json'), 'utf8')).pluginConfigs['cc-plugin-agents-md@builtin'].options.instructionFiles, 'claude-md-and-agents-md');
    assert.strictEqual(cli('account-instructions', '--root', one('ws/api'), '--check').out, 'instructions-both: set\n');
    const removed = cli('account-instructions', '--root', one('ws/api'), '--root', two('ws/api'), '--remove');
    assert.strictEqual(removed.code, 0, removed.out);
    assert.ok(!fs.readFileSync(path.join(acct, 'settings.json'), 'utf8').includes('instructionFiles'));
    for (const root of [one('ws/api'), two('ws/api')]) assert.doesNotMatch(stampText(root), /^managed-account:/m);
    const declined = cli('account-instructions', '--root', one('ws/api'), '--root', two('ws/api'), '--decline');
    assert.strictEqual(declined.code, 0);
    for (const root of [one('ws/api'), two('ws/api')]) assert.match(stampText(root), /^instructions-both: declined$/m);
    assert.strictEqual(cli('account-instructions', '--root', one('ws/api'), '--check').out, 'instructions-both: declined\n');
    assert.strictEqual(cli('account-instructions', '--root', one('ws/api')).code, 2, 'no mode is bad input');
    fs.rmSync(acct, { recursive: true, force: true });
});

test('an unknown verb is bad input', () =>
{
    const r = cli('frobnicate');
    assert.strictEqual(r.code, 2);
    assert.match(r.out, /^!! workspace: /m);
});

test('answer merges, replaces and refuses', () =>
{
    const file = path.join(fs.mkdtempSync(path.join(TMP, 'ans-')), 'answers.json');
    const ans = (...a: string[]) => cli('answer', '--file', file, ...a);
    assert.strictEqual(ans('--project', '.', '--', '--instructions-at', 'root').code, 0);
    assert.strictEqual(ans('--project', 'api', '--', '--instructions-at', 'root', '--instructions-file', 'agents').code, 0);
    assert.strictEqual(ans('--project', 'api', '--', '--instructions-at', 'claude', '--add', 'skill sqlite').code, 0);
    assert.strictEqual(ans('--project', 'api', '--', '--add', 'rule alfred-docs').code, 0);
    assert.strictEqual(ans('--project', 'api/tool', '--', '--docs-root-move', 'move', '--docs-root-leave', 'adr,notes').code, 0);
    const want = {
        '.': ['--instructions-at', 'root'],
        api: ['--instructions-at', 'claude', '--instructions-file', 'agents', '--add', 'skill sqlite', '--add', 'rule alfred-docs'],
        'api/tool': ['--docs-root-move', 'move', '--docs-root-leave', 'adr,notes'],
    };
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(file, 'utf8')), want);
    const before = fs.readFileSync(file, 'utf8');
    for (const refused of [['--scope', 'user'], ['--instructions-at', 'maybe'], ['--docs-root-leave', 'a'], ['--add', 'colour blue'], ['--instructions-at'], ['--data-move', 'move'], []])
    {
        const r = ans('--project', 'api', '--', ...refused);
        assert.strictEqual(r.code, 2, `${refused.join(' ')}: ${r.out}`);
        assert.match(r.out, /^!! workspace: /m);
        assert.strictEqual(fs.readFileSync(file, 'utf8'), before, refused.join(' '));
    }
    assert.match(ans('--project', 'api', '--', '--scope', 'user').out, /^!! workspace: the given answers hold --scope - not an answer the cascade passes$/m);
    assert.strictEqual(ans('--project', '../out', '--', '--instructions-at', 'claude').code, 2);
    fs.writeFileSync(file, JSON.stringify({ api: ['--add'] }));
    assert.match(ans('--project', 'api', '--', '--add', 'rule alfred-docs').out, /^!! workspace: the answers for api are not <flag> <value> pairs - the file is left as it was$/m);
    fs.writeFileSync(file, '{ not json');
    assert.strictEqual(ans('--project', '.', '--', '--instructions-at', 'claude').code, 2, 'an answers file that does not parse is refused, never replaced');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '{ not json');
});

// A stand-in installer: a --print-plan run writes the folder's read-back, any other run touches .claude/runs and prints
// `say`; a run in a folder named `hangIn` blocks for 30 s first. Every call is logged as '<real cwd> <args>'.
function fakeSource(say = '', { hangIn = '' } = {})
{
    const src = fs.mkdtempSync(path.join(TMP, 'src-'));
    fs.mkdirSync(path.join(src, 'scripts', 'install'), { recursive: true });
    fs.mkdirSync(path.join(src, 'setup-plugin', '.claude-plugin'), { recursive: true });
    fs.writeFileSync(path.join(src, 'setup-plugin', '.claude-plugin', 'plugin.json'), '{ "version": "9.9.9" }\n');
    fs.writeFileSync(path.join(src, 'scripts', 'install', 'alfred-code.js'), [
        "const fs = require('node:fs');",
        "const path = require('node:path');",
        `const ws = require(${JSON.stringify(path.join(import.meta.dirname, '..', 'scripts', 'install', 'workspace.mts'))});`,
        'const a = process.argv.slice(2);',
        `fs.appendFileSync(${JSON.stringify(path.join(src, 'runs.log'))}, fs.realpathSync.native(process.cwd()) + ' ' + a.join(' ') + '\\n');`,
        "if (a.includes('--print-plan'))",
        '{',
        "    fs.writeFileSync(a[a.indexOf('--plan-out') + 1], JSON.stringify({ root: ws.realKey(process.cwd()), skills: ['javascript'], before: ['skill javascript'], failures: 0, unreadable: [], blind: false }));",
        '    process.exit(0);',
        '}',
        `if (${JSON.stringify(hangIn)} && path.basename(process.cwd()) === ${JSON.stringify(hangIn)}) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 30000);`,
        "fs.appendFileSync(path.join(process.cwd(), '.claude', 'runs'), 'x');",
        `process.stdout.write(${JSON.stringify(say)});`,
        '',
    ].join('\n'));
    const runs = () => { try { return fs.readFileSync(path.join(src, 'runs.log'), 'utf8').split('\n').filter(Boolean); } catch { return []; } };
    return { src, runs };
}
const cascadeTree = () => tree({
    ws: { stamp: true, record: { children: ['api', 'web'] } },
    'ws/api': { stamp: true, git: true, record: { parent: '..', children: ['tool'] } },
    'ws/api/tool': { stamp: true, git: true, record: { parent: '..' } },
    'ws/web': { stamp: true, git: true, record: { parent: '..' } },
});

test('cascade reads each parent back once, after its own run, and passes it to the children', () =>
{
    const at = cascadeTree();
    const { src, runs } = fakeSource('==> done\n');
    const r = cli('cascade', '--root', at('ws'), '--source', src);
    assert.strictEqual(r.code, 0, r.out);
    assert.strictEqual(r.out, 'cascade: api\tupdated\ncascade: api/tool\tupdated\ncascade: web\tupdated\ncascade: done 3 updated, 0 failed, 0 skipped\n');
    const calls = runs().map((l) => [l.split(' ')[0], l.includes('--print-plan') ? 'plan' : 'run']);
    assert.deepStrictEqual(calls, [[at('ws'), 'plan'], [at('ws/api'), 'run'], [at('ws/api'), 'plan'], [at('ws/api/tool'), 'run'], [at('ws/web'), 'run']]);
    for (const l of runs().filter((x) => !x.includes('--print-plan')))
        assert.match(l, / update --source \S+ --scope project --installed-only --keep-pins --parent-plan \S+$/, l);
});

test('cascade writes each row as it finishes, so a call stopped mid-run leaves the rows it got to', () =>
{
    const at = cascadeTree();
    const { src } = fakeSource('==> done\n', { hangIn: 'web' });
    // The stopped call never removes its own temp folder: it is made inside this suite's TMP, which test.after removes.
    const temp = fs.mkdtempSync(path.join(TMP, 'stopped-'));
    const r = spawnSync(process.execPath, [CLI, 'cascade', '--root', at('ws'), '--source', src], { encoding: 'utf8', env: { ...ENV, TMPDIR: temp, TMP: temp, TEMP: temp }, timeout: 8000 });
    assert.strictEqual(r.signal, 'SIGTERM', 'the call was stopped while web ran');
    assert.strictEqual(r.stdout, 'cascade: api\tupdated\ncascade: api/tool\tupdated\n');
});

test('cascade passes on a child\'s line that Cursor does not read its instruction file', () =>
{
    const at = tree({ ws: { stamp: true, record: { children: ['web'] } }, 'ws/web': { stamp: true, git: true, record: { parent: '..' } } });
    const { src } = fakeSource('==>   instructions: Cursor does not read .claude/AGENTS.md - x\n');
    assert.strictEqual(cli('cascade', '--root', at('ws'), '--source', src).out,
        'cascade: web\tupdated\ninstructions: web: Cursor does not read .claude/AGENTS.md - x\ncascade: done 1 updated, 0 failed, 0 skipped\n');
});

// The relayed line is read at the parent, so what it says to type there names the child, quoted.
test('cascade names the child in the act of a relayed Cursor line, a space in its path included', () =>
{
    const relay = (act: string): string =>
    {
        const at = tree({ ws: { stamp: true, record: { children: ['my api'] } }, 'ws/my api': { stamp: true, git: true, record: { parent: '..' } } });
        const { src } = fakeSource(`==>   instructions: Cursor reads no CLAUDE.md, so it does not read X - ${act}\n`);
        return cli('cascade', '--root', at('ws'), '--source', src).out.split('\n').find((l) => l.startsWith('instructions: '))?.split(' X - ')[1] ?? '';
    };
    assert.strictEqual(relay('git mv .claude/CLAUDE.md AGENTS.md renames it'), 'git -C \'my api\' mv .claude/CLAUDE.md AGENTS.md renames it');
    assert.strictEqual(relay('mv CLAUDE.md AGENTS.md renames it'), 'mv \'my api/CLAUDE.md\' \'my api/AGENTS.md\' renames it');
    assert.strictEqual(relay('--instructions-file agents renames it'), '--instructions-file agents renames it (in \'my api\')');
    assert.strictEqual(relay('the name is the team\'s choice'), 'the name is the team\'s choice');
});

test('cascade passes a local child\'s git-shows line on, naming the file under the child, beside its Cursor line', () =>
{
    const at = tree({ ws: { stamp: true, record: { children: ['my api'] } }, 'ws/my api': { stamp: true, git: true, record: { parent: '..' } } });
    const { src } = fakeSource('==>   instructions: git shows AGENTS.md - it is yours to commit or to exclude\n==>   instructions: Cursor reads X - the name is the team\'s choice\n');
    assert.deepStrictEqual(cli('cascade', '--root', at('ws'), '--source', src).out.split('\n').filter((l) => l.startsWith('instructions: ')), [
        'instructions: my api: git shows \'my api/AGENTS.md\' - it is yours to commit or to exclude',
        'instructions: my api: Cursor reads X - the name is the team\'s choice',
    ]);
});

test('cascade marks a run failed on its summary line even though it exits 0', () =>
{
    const at = cascadeTree();
    const { src, runs } = fakeSource('==>   !! settings.local.json is not valid JSON - left as it is\n==>   1 step(s) reported a failure above - the rest of the run completed\n');
    const r = cli('cascade', '--root', at('ws'), '--source', src);
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /^cascade: api\tfailed\n  !! settings\.local\.json is not valid JSON - left as it is\ncascade: api\/tool\tskipped\ncascade: web\tfailed\n/, r.out);
    assert.match(r.out, /^cascade: done 0 updated, 2 failed, 1 skipped$/m);
    assert.ok(!runs().some((l) => l.startsWith(`${at('ws/api/tool')} `)), 'the skipped child never ran');
    const bare = fakeSource('  1 step(s) reported a failure above - the rest of the run completed\n');
    assert.match(cli('cascade', '--root', at('ws'), '--source', bare.src).out, /^cascade: web\tfailed$/m, 'the summary line without the log prefix counts too');
});

test('cascade skips a listed child whose own parent line does not point back', () =>
{
    const at = cascadeTree();
    putWorkspace(at('ws/web'), { role: 'standalone' });
    const webBefore = readWorkspaceRecord(at('ws/web')).text;
    const { src, runs } = fakeSource();
    const r = cli('cascade', '--root', at('ws'), '--source', src);
    assert.match(r.out, /^!! cascade: web does not name \. as its parent - skipped; join it again or run workspace\.js unregister there\ncascade: web\tskipped$/m, r.out);
    assert.ok(!runs().some((l) => l.startsWith(`${at('ws/web')} `)));
    assert.strictEqual(readWorkspaceRecord(at('ws/web')).text, webBefore, 'the skipped child\'s record is untouched');
    assert.ok(!fs.existsSync(path.join(at('ws/web'), '.claude', 'runs')));
    assert.match(r.out, /^cascade: done 2 updated, 0 failed, 1 skipped$/m);
});

test('cascade refuses an answers entry outside the allow-list before that project runs', () =>
{
    const at = cascadeTree();
    const answers = path.join(fs.mkdtempSync(path.join(TMP, 'ans-')), 'answers.json');
    fs.writeFileSync(answers, JSON.stringify({ web: ['--scope', 'user'], api: ['--instructions-at', 'root'] }));
    const { src, runs } = fakeSource();
    const r = cli('cascade', '--root', at('ws'), '--source', src, '--answers', answers);
    assert.match(r.out, /^!! cascade: the answers for web hold --scope - not an answer the cascade passes; skipped\ncascade: web\tskipped$/m, r.out);
    assert.ok(runs().some((l) => l.startsWith(`${at('ws/api')} `) && l.endsWith(' --instructions-at root')));
    assert.ok(!runs().some((l) => l.startsWith(`${at('ws/web')} `)));
    fs.writeFileSync(answers, '[1, 2]');
    assert.strictEqual(cli('cascade', '--root', at('ws'), '--source', src, '--answers', answers).code, 2);
    fs.rmSync(answers);
    assert.match(cli('cascade', '--root', at('ws'), '--source', src, '--answers', answers).out, /^cascade: done 3 updated, 0 failed, 0 skipped$/m, 'an answers file never written is no answer');
});

// The answers file is a plain object, so a child named like an inherited member must read as one that gave no answer.
test('a verb named like an inherited member is unknown, as any other wrong word', () =>
{
    const r = cli('toString');
    assert.strictEqual(r.code, 2);
    assert.match(r.out, /^!! workspace: unknown verb 'toString' - one of /);
});

test('cascade updates a child folder named constructor, which has no entry in the answers file', () =>
{
    const at = tree({ ws: { stamp: true, record: { children: ['constructor'] } }, 'ws/constructor': { stamp: true, git: true, record: { parent: '..' } } });
    const { src } = fakeSource('==> done\n');
    const r = cli('cascade', '--root', at('ws'), '--source', src);
    assert.strictEqual(r.out, 'cascade: constructor\tupdated\ncascade: done 1 updated, 0 failed, 0 skipped\n');
});

test('cascade --hold runs nothing, names every project below held and a gone one gone-kept, out of the count', () =>
{
    const at = cascadeTree();
    putWorkspace(at('ws'), { children: ['api', 'web', 'old'] });
    const { src, runs } = fakeSource('==> done\n');
    const r = cli('cascade', '--root', at('ws'), '--source', src, '--hold');
    assert.strictEqual(r.code, 0, r.err);
    assert.strictEqual(r.out, 'cascade: api\theld\ncascade: api/tool\theld\ncascade: web\theld\ncascade: old\tgone-kept\ncascade: done 0 updated, 0 failed, 0 skipped, 3 held\n');
    assert.deepStrictEqual(runs(), [], 'no read-back and no installer run');
    assert.deepStrictEqual(wsFile(at('ws')), { children: ['api', 'web', 'old'] }, 'the gone child keeps its entry');
    for (const c of ['ws/api', 'ws/api/tool', 'ws/web']) assert.ok(!fs.existsSync(path.join(at(c), '.claude', 'runs')), c);
    assert.strictEqual(cli('cascade', '--root', at('ws'), '--hold').out, r.out, 'a hold needs no source');
    const off = spawnSync(process.execPath, [CLI, 'cascade', '--root', at('ws'), '--hold'], { encoding: 'utf8', env: { ...ENV, ALFRED_CODE_WORKSPACE: '0' } });
    assert.strictEqual(off.stdout, 'cascade: off - ALFRED_CODE_WORKSPACE is 0\n');
    const alone = tree({ solo: { stamp: true } });
    assert.strictEqual(cli('cascade', '--root', alone('solo'), '--hold').out, 'cascade: done 0 updated, 0 failed, 0 skipped, 0 held\n', 'a standalone project holds nothing');
});

// Audit 2026-12-04 S68-3: the cascade dropped the write result of a gone child's line, so a locked parent file read as done.
test('cascade says so when a gone child\'s line cannot be removed from the parent\'s workspace file', () =>
{
    const at = cascadeTree();
    putWorkspace(at('ws'), { children: ['api', 'web', 'old'] });
    fs.writeFileSync(path.join(at('ws'), '.alfred', 'workspace.lock'), String(process.pid));
    const { src } = fakeSource('==> done\n');
    const r = cli('cascade', '--root', at('ws'), '--source', src);
    assert.match(r.out, /^!! cascade: old is gone, but \.'s workspace file could not be written \(locked\)/m, r.out);
});

// Review 2026-10-28: the user's 'No, only this project' is written down at the ask, so the cascade call ten minutes later
// is the same line on either answer and cannot run the children against it.
test('answer --hold records \'only this project\' in the answers file, and the cascade then holds', () =>
{
    const at = cascadeTree();
    const answers = path.join(fs.mkdtempSync(path.join(TMP, 'ans-')), 'answers.json');
    fs.writeFileSync(answers, JSON.stringify({ api: ['--instructions-at', 'root'] }));
    const w = cli('answer', '--file', answers, '--hold');
    assert.strictEqual(w.code, 0, w.out);
    assert.strictEqual(w.out, 'answer: . hold - the cascade runs nothing below\n');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(answers, 'utf8')), { api: ['--instructions-at', 'root'], '.': 'hold' });
    const { src, runs } = fakeSource('==> done\n');
    const r = cli('cascade', '--root', at('ws'), '--source', src, '--answers', answers);
    assert.strictEqual(r.out, 'cascade: api\theld\ncascade: api/tool\theld\ncascade: web\theld\ncascade: done 0 updated, 0 failed, 0 skipped, 3 held\n');
    assert.deepStrictEqual(runs(), []);
    const fresh = path.join(path.dirname(answers), 'none.json');
    assert.strictEqual(cli('answer', '--file', fresh, '--hold').code, 0, 'a walk with no other answer starts the file');
    assert.deepStrictEqual(JSON.parse(fs.readFileSync(fresh, 'utf8')), { '.': 'hold' });
    assert.strictEqual(cli('answer', '--hold').code, 2, '--hold still needs --file');
});

test('cascade with ALFRED_CODE_WORKSPACE=0 runs nothing', () =>
{
    const at = cascadeTree();
    const { src, runs } = fakeSource();
    const r = spawnSync(process.execPath, [CLI, 'cascade', '--root', at('ws'), '--source', src], { encoding: 'utf8', env: { ...ENV, ALFRED_CODE_WORKSPACE: '0' } });
    assert.strictEqual(r.stdout, 'cascade: off - ALFRED_CODE_WORKSPACE is 0\n');
    assert.deepStrictEqual(runs(), []);
});

test('cascade with ALFRED_CODE_WORKSPACE unset runs: on since 3.0.0 (D9)', () =>
{
    const at = cascadeTree();
    const { src, runs } = fakeSource('==> done\n');
    const env = { ...ENV };
    delete env.ALFRED_CODE_WORKSPACE;
    const r = spawnSync(process.execPath, [CLI, 'cascade', '--root', at('ws'), '--source', src], { encoding: 'utf8', env });
    assert.match(r.stdout, /^cascade: done 3 updated, 0 failed, 0 skipped$/m, r.stdout);
    assert.ok(runs().length > 0);
});

test('account-instructions --remove --hash takes the key with no stamp left to record it', () =>
{
    const one = joined();
    const acct = ENV.CLAUDE_CONFIG_DIR;
    fs.rmSync(acct, { recursive: true, force: true });
    assert.strictEqual(cli('account-instructions', '--root', one('ws/api'), '--apply').code, 0);
    fs.rmSync(path.join(one('ws/api'), '.claude', 'alfred-code.stamp'));
    const hash = valueHash(JSON.stringify('claude-md-and-agents-md'));
    assert.strictEqual(cli('account-instructions', '--root', one('ws/api'), '--remove', '--hash', 'f'.repeat(64)).out, "instructions-both: not removed - changed since it was written - kept as the user's\n");
    assert.strictEqual(cli('account-instructions', '--root', one('ws/api'), '--remove', '--hash', 'nope').code, 2);
    assert.strictEqual(cli('account-instructions', '--root', one('ws/api'), '--remove', '--hash', hash).out, 'instructions-both: removed\n');
    assert.ok(!fs.readFileSync(path.join(acct, 'settings.json'), 'utf8').includes('instructionFiles'));
    fs.rmSync(acct, { recursive: true, force: true });
});

test('plan in a standalone project prints its row and spawns nothing', () =>
{
    const at = tree({ alone: { stamp: true, git: true } });
    const { src, runs } = fakeSource();
    const r = cli('plan', '--root', at('alone'), '--source', src);
    assert.strictEqual(r.out, 'workspace-plan: 1 projects\nproject: .\tscope=project\tversion=?->9.9.9\tadd=-\tdrop=-\n');
    assert.deepStrictEqual(runs(), []);
});

test('plan with ALFRED_CODE_WORKSPACE=0 lists only this project and reads nothing back', () =>
{
    const at = cascadeTree();
    const { src, runs } = fakeSource();
    const r = spawnSync(process.execPath, [CLI, 'plan', '--root', at('ws'), '--source', src, '--rescan'], { encoding: 'utf8', env: { ...ENV, ALFRED_CODE_WORKSPACE: '0' } });
    assert.strictEqual(r.stdout, 'workspace-plan: off - ALFRED_CODE_WORKSPACE is 0\n');
    assert.deepStrictEqual(runs(), []);
});

test('plan at a root carries a child\'s role-ask row from its preflight, never a join line', () =>
{
    const at = tree({ ws: { stamp: true, record: { children: ['api/tool'] } }, 'ws/api': { stamp: true, git: true }, 'ws/api/tool': { stamp: true, git: true, record: { parent: '../..' } } });
    const { src } = fakeSource();
    const r = cli('plan', '--root', at('ws'), '--source', src);
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /^project: api\/tool\t.*\n  workspace: role-ask between \.\.$/m, r.out);
    assert.doesNotMatch(r.out, /workspace: join /);
});

test('plan names a child whose awareness file holds an older policy-rev, as an ask row', () =>
{
    const at = tree({ ws: { stamp: true, record: { children: ['api/tool'] } }, 'ws/api': { stamp: true, git: true }, 'ws/api/tool': { stamp: true, git: true, record: { parent: '../..' } } });
    const awareness = path.join(at('ws/api/tool'), '.alfred', 'docs', 'awareness');
    fs.mkdirSync(awareness, { recursive: true });
    fs.writeFileSync(path.join(awareness, 'AGENTS-AWARENESS.md'), '<!-- policy-rev: 0000aaaa -->\n# Awareness\n');
    const { src } = fakeSource();
    const r = cli('plan', '--root', at('ws'), '--source', src);
    assert.strictEqual(r.code, 0, r.out);
    assert.match(r.out, /^project: api\/tool\t.*\n(?:  .*\n)*  policy-rev: stale installed=0000aaaa snapshot=[0-9a-f]+$/m, r.out);
});

// The root's own preflight prints its policy-rev row; the plan names it for the children alone, so a stale root shows once.
test('plan carries no policy-rev row for the root itself, whose own preflight prints it', () =>
{
    const at = tree({ ws: { stamp: true, record: { children: ['api'] } }, 'ws/api': { stamp: true, git: true, record: { parent: '..' } } });
    for (const dir of ['ws', 'ws/api'])
    {
        const awareness = path.join(at(dir), '.alfred', 'docs', 'awareness');
        fs.mkdirSync(awareness, { recursive: true });
        fs.writeFileSync(path.join(awareness, 'AGENTS-AWARENESS.md'), '<!-- policy-rev: 0000aaaa -->\n# Awareness\n');
    }
    const { src } = fakeSource();
    const r = cli('plan', '--root', at('ws'), '--source', src);
    assert.strictEqual(r.code, 0, r.out);
    const rootRows = r.out.slice(r.out.indexOf('project: .\t'), r.out.indexOf('project: api\t'));
    assert.doesNotMatch(rootRows, /policy-rev/, `the root's own row is the preflight's, never the plan's:\n${r.out}`);
    assert.match(r.out, /^project: api\t.*\n(?:  .*\n)*  policy-rev: stale /m, r.out);
});

// F24 (the 2026-10-28 workspace run): update-workspace.md asked for the project rows as one table, and the model built it
// by hand; the plan now prints it, with a `total:` line the paste gate proves - only when a second project or a rescan
// row is there, the case update-workspace.md is read in.
test('renderPlanTable: a header, one row per project, then the total', () =>
{
    const lines = renderPlanTable([
        { rel: '.', scope: 'project', version: '3.2.1->3.3.0', add: '-', drop: '-', asks: [] },
        { rel: 'api', scope: 'local', version: '3.2.1->3.3.0', add: 'skill x', drop: '-', asks: ['docs-move: offer', 'workspace: role-ask between ..'] },
    ]);
    assert.strictEqual(lines.length, 4, lines.join('\n'));
    assert.match(lines[0] ?? '', /^project +\| scope +\| version +\| adds +\| drops +\| asks$/);
    assert.match(lines[1] ?? '', /\| -$/, 'no asks shows -');
    assert.match(lines[2] ?? '', /docs-move: offer; workspace: role-ask between \.\.$/);
    assert.strictEqual(lines[3], 'total: 2 projects');
});

test('plan prints the table for a root with a child, and none for a standalone project', () =>
{
    const { src } = fakeSource();
    const alone = tree({ alone: { stamp: true, git: true } });
    assert.doesNotMatch(cli('plan', '--root', alone('alone'), '--source', src).out, /^total:/m);
    const at = tree({ ws: { stamp: true, record: { children: ['api/tool'] } }, 'ws/api': { stamp: true, git: true }, 'ws/api/tool': { stamp: true, git: true, record: { parent: '../..' } } });
    const r = cli('plan', '--root', at('ws'), '--source', src);
    assert.match(r.out, /^project +\| scope +\| version +\| adds +\| drops +\| asks\n\. +\| project .*\napi\/tool +\| .*\ntotal: 2 projects$/m, r.out);
});

test('register under a parent stamped with an older release converts its record and prints the older-project line once; under a current parent it prints none', () =>
{
    const release = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, '..', 'setup-plugin', '.claude-plugin', 'plugin.json'), 'utf8')).version;
    const at = tree({ old: { stamp: true, record: { children: ['web'] }, legacy: true }, 'old/api': { git: true }, cur: { stamp: true, record: { children: ['web'] }, legacy: true }, 'cur/api': { git: true } });
    fs.writeFileSync(path.join(at('old'), '.claude', 'alfred-code.stamp'), 'version: 3.8.0\nhooks-route: plugin\n');
    fs.writeFileSync(path.join(at('cur'), '.claude', 'alfred-code.stamp'), `version: ${release}\nhooks-route: plugin\n`);
    const line = '!! workspace: .. runs an older release - it reads the old workspace file, which is now workspace.json; update .. next';
    const r = cli('register', '--root', at('old/api'));
    assert.strictEqual(r.code, 0, r.out + r.err);
    assert.strictEqual(r.out.split('\n').filter((l) => l === line).length, 1, r.out);
    assert.strictEqual(readWorkspaceRecord(at('old')).source, 'json', 'the parent\'s record is converted');
    assert.deepStrictEqual(wsFile(at('old')), { children: ['web', 'api'] });
    const c = cli('register', '--root', at('cur/api'));
    assert.strictEqual(c.code, 0, c.out + c.err);
    assert.strictEqual(readWorkspaceRecord(at('cur')).source, 'json');
    assert.doesNotMatch(c.out, /runs an older release/, c.out);
});

test('review I1: ignore --remove of a line an old-format record never held converts it and says not there', () =>
{
    const at = tree({ p: { stamp: true, record: { children: ['web'] }, legacy: true } });
    const r = cli('ignore', '--root', at('p'), '--remove', 'skill x');
    assert.strictEqual(r.code, 0, r.out + r.err);
    assert.match(r.out, /converted to workspace\.json/, r.out);
    assert.match(r.out, /^workspace: ignore skill x not there$/m, r.out);
});

// ---- the model file (workspace stage 2): status says what .alfred/agents.json applies here ----
const putModels = (root: string, value: unknown) =>
{
    fs.mkdirSync(path.join(root, '.alfred'), { recursive: true });
    fs.writeFileSync(path.join(root, '.alfred', 'agents.json'), typeof value === 'string' ? value : JSON.stringify(value, null, 2));
};
const modelLines = (root: string, extra: string[] = [], e: EnvVars = ENV) =>
{
    const r = spawnSync(process.execPath, [CLI, 'status', '--root', root, ...extra], { encoding: 'utf8', env: e });
    return { code: r.status, err: r.stderr, all: r.stdout.split('\n'), lines: r.stdout.split('\n').filter((l) => /^models: |agents\.json/.test(l)) };
};
const seat = (model: string) => ({ model });

test('status lists each applied entry and where it came from', () =>
{
    const at = joined();
    putModels(at('ws'), { claude: { agents: { 'aspnet-verifier': seat('opus'), 'web-angular-verifier': seat('opus') } } });
    putModels(at('ws/api'), { claude: { agents: { 'aspnet-verifier': seat('haiku') } } });
    const r = modelLines(at('ws/api'));
    assert.deepStrictEqual(r.lines, ['models: agents aspnet-verifier = haiku (here)', 'models: agents web-angular-verifier = opus (..)']);
    const firstLine = r.lines[0];
    assert.ok(firstLine !== undefined);
    assert.strictEqual(r.all[r.all.indexOf(firstLine) - 1]?.split(':')[0], 'ignored', 'right after the ignored line');
    assert.deepStrictEqual(modelLines(at('ws')).lines, ['models: agents aspnet-verifier = opus (here)', 'models: agents web-angular-verifier = opus (here)']);
});

test('status says models: none with no file', () =>
{
    assert.deepStrictEqual(modelLines(joined()('ws/api')).lines, ['models: none']);
});

test('status names a garbage file and each skipped entry once', () =>
{
    const at = joined();
    putModels(at('ws/api'), '{ not json');
    assert.deepStrictEqual(modelLines(at('ws/api')).lines, ['models: none', '  !! agents.json (here): not JSON - the file is ignored']);
    putModels(at('ws/api'), { claude: { agents: { ok: seat('sonnet'), bad: seat('opus 4') } }, gemini: {} });
    assert.deepStrictEqual(modelLines(at('ws/api')).lines, ['models: agents ok = sonnet (here)',
        '  !! agents.json (here): claude.agents.bad: the model must be 1 to 100 characters of letters, digits and . _ : [ ] - - skipped', "  !! agents.json (here): unknown host 'gemini' skipped"]);
});

test('status names the skills line while skill entries are not applied', () =>
{
    const at = joined();
    putModels(at('ws/api'), { claude: { skills: { csharp: seat('haiku') } } });
    assert.deepStrictEqual(modelLines(at('ws/api')).lines, agentModels.SKILLS_APPLY ? ['models: skills csharp = haiku (here)']
        : ['models: none', `  !! agents.json (here): claude.skills: not applied in this release (${agentModels.SKILLS_WHY})`]);
});

test('status --host cursor lists no applied entry, and both reads carry the cursor lines', () =>
{
    const at = joined();
    putModels(at('ws/api'), { claude: { agents: { 'aspnet-verifier': seat('opus') } }, cursor: { agents: { 'aspnet-verifier': seat('gpt-5') } } });
    const waits = '  !! agents.json (here): cursor.agents: read, not applied - waits for the Cursor run';
    assert.deepStrictEqual(modelLines(at('ws/api')).lines, ['models: agents aspnet-verifier = opus (here)', waits]);
    assert.deepStrictEqual(modelLines(at('ws/api'), ['--host', 'cursor']).lines, ['models: none', waits]);
    const other = modelLines(at('ws/api'), ['--host', 'other']);
    assert.notStrictEqual(other.code, 0);
    assert.match(other.err + other.all.join('\n'), /^!! workspace: --host takes claude or cursor$/m);
    assert.ok(!other.all.some((l) => l.startsWith('role: ')), 'refused before any line is printed');
});

test('status says the entries are not applied with the dispatch guard in the off-list', () =>
{
    const at = joined();
    putModels(at('ws/api'), { claude: { agents: { 'aspnet-verifier': seat('opus'), bad: seat('') } } });
    fs.writeFileSync(path.join(at('ws/api'), '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_HOOKS_OFF: 'communication-reminder, guard-unapproved-dispatch' } }));
    const shell = { ...ENV };
    delete shell.ALFRED_CODE_HOOKS_OFF;
    assert.deepStrictEqual(modelLines(at('ws/api'), [], shell).lines, ['models: not applied - guard-unapproved-dispatch is off (the off-list)',
        '  !! agents.json (here): claude.agents.bad: the model must be 1 to 100 characters of letters, digits and . _ : [ ] - - skipped']);
    fs.writeFileSync(path.join(at('ws/api'), '.claude', 'settings.json'), JSON.stringify({ env: { ALFRED_CODE_HOOKS_OFF: 'communication-reminder,guard-unapproved-dispatch:cap' } }));
    assert.strictEqual(modelLines(at('ws/api'), [], shell).lines[0], 'models: agents aspnet-verifier = opus (here)', 'a part entry stands the guard down for nothing');
});

// The review's fix pass: the hook reads the off-list from its environment, where a user-scope install's csv and a shell's own arrive.
test('status reads the off-list from the environment too, spaces around a name included', () =>
{
    const at = joined();
    putModels(at('ws/api'), { claude: { agents: { 'aspnet-verifier': seat('opus') } } });
    const off = ['models: not applied - guard-unapproved-dispatch is off (the off-list)'];
    for (const csv of ['guard-unapproved-dispatch', 'communication-reminder , guard-unapproved-dispatch.js ', ' Guard-Unapproved-Dispatch,communication-reminder'])
        assert.deepStrictEqual(modelLines(at('ws/api'), [], { ...ENV, ALFRED_CODE_HOOKS_OFF: csv }).lines, off, csv);
    for (const csv of ['communication-reminder', 'guard-unapproved-dispatch:cap', 'my-guard-unapproved-dispatch'])
        assert.deepStrictEqual(modelLines(at('ws/api'), [], { ...ENV, ALFRED_CODE_HOOKS_OFF: csv }).lines, ['models: agents aspnet-verifier = opus (here)'], csv);
});

test('status says the entries are not applied under the minimal profile', () =>
{
    const at = joined();
    putModels(at('ws/api'), { claude: { agents: { 'aspnet-verifier': seat('opus') } } });
    const off = ['models: not applied - guard-unapproved-dispatch is off (the minimal profile)'];
    assert.deepStrictEqual(modelLines(at('ws/api'), [], { ...ENV, CLAUDE_PLUGIN_OPTION_HOOK_PROFILE: 'minimal' }).lines, off);
    const account = path.join(TMP, 'acct-minimal');
    fs.mkdirSync(account, { recursive: true });
    const shell: EnvVars = { ...ENV, CLAUDE_CONFIG_DIR: account };
    delete shell.CLAUDE_PLUGIN_OPTION_HOOK_PROFILE;
    const stored = (profile: string) => fs.writeFileSync(path.join(account, 'settings.json'), JSON.stringify({ pluginConfigs: { 'other@envoydev': { options: { hook_profile: 'minimal' } }, 'alfred-code@envoydev': { options: { hook_profile: profile } } } }));
    stored('minimal');
    assert.deepStrictEqual(modelLines(at('ws/api'), [], shell).lines, off, 'the account settings answer where the shell has no variable');
    stored('strict');
    assert.deepStrictEqual(modelLines(at('ws/api'), [], shell).lines, ['models: agents aspnet-verifier = opus (here)']);
});

// ------------------------------------------------------------------ W3 Task 7: ignore-child
const LONG_LINE = (rel: string) => `workspace: ${rel} ignored - no install there: the stack sends it nothing; Claude Code still loads this workspace's instruction files, .claude/rules and .mcp.json servers into it until an install there writes the exclude and disabled-server rows`;
const MIDDLE_LINE = (rel: string) => `workspace: ${rel} ignored - its exclude rows are written at this root's next update, its disabled-server rows at its own`;
const recordBytes = (root: string) => fs.readFileSync(path.join(root, '.alfred', 'workspace.json'), 'utf8');
// cascadeTree, with a value in the root's .variables (an unconverted file, planted) and a rule in its store for api to keep.
const keptTree = () =>
{
    const at = cascadeTree();
    fs.writeFileSync(path.join(at('ws'), '.alfred', '.variables'), 'ALFRED_CODE_SCORING=1\n');
    fs.mkdirSync(path.join(at('ws'), '.alfred', 'stack', 'rules'), { recursive: true });
    fs.writeFileSync(path.join(at('ws'), '.alfred', 'stack', 'rules', 'alfred-one.md'), '# one\n');
    return at;
};

test('ignore-child: a refusal exits 2 and writes nothing; --add missing likewise', () =>
{
    const at = cascadeTree();
    const bytes = recordBytes(at('ws'));
    assert.deepStrictEqual(cli('ignore-child', '--root', at('ws'), '--add', '../x'), { out: '!! workspace: ../x is not a project path below this folder\n', err: '', code: 2 });
    assert.deepStrictEqual(cli('ignore-child', '--root', at('ws')), { out: '!! workspace: ignore-child takes --add <rel>\n', err: '', code: 2 });
    assert.strictEqual(recordBytes(at('ws')), bytes);
    assert.ok(!fs.existsSync(heldFile(path.join(at('ws/api'), '.alfred'))), 'the child holds no variables file');
});

test('ignore-child: a joined child is kept, marked, updated and cascaded, in that order', () =>
{
    const at = keptTree();
    const { src, runs } = fakeSource('==> done\n');
    // the fake's first run records what it found: the child's values and rule, and the root's record
    const seen = path.join(src, 'seen.json');
    const script = path.join(src, 'scripts', 'install', 'alfred-code.js');
    fs.writeFileSync(script, fs.readFileSync(script, 'utf8').replace("fs.appendFileSync(path.join(process.cwd(), '.claude', 'runs'), 'x');", [
        `if (!fs.existsSync(${JSON.stringify(seen)})) fs.writeFileSync(${JSON.stringify(seen)}, JSON.stringify({`,
        `    file: ['variables.json', '.variables'].find((n) => fs.existsSync(path.join(process.cwd(), '.alfred', n))),`,
        `    vars: fs.readFileSync(path.join(process.cwd(), '.alfred', ['variables.json', '.variables'].find((n) => fs.existsSync(path.join(process.cwd(), '.alfred', n))) || ''), 'utf8'),`,
        `    rule: fs.existsSync(path.join(process.cwd(), '.alfred', 'stack', 'rules', 'alfred-one.md')),`,
        `    record: JSON.parse(fs.readFileSync(${JSON.stringify(path.join(at('ws'), '.alfred', 'workspace.json'))}, 'utf8')) }));`,
        "fs.appendFileSync(path.join(process.cwd(), '.claude', 'runs'), 'x');",
    ].join('\n')));
    const r = cli('ignore-child', '--root', at('ws'), '--add', 'api', '--source', src);
    assert.strictEqual(r.code, 0, r.out);
    const got = JSON.parse(fs.readFileSync(seen, 'utf8'));
    assert.strictEqual(got.file, 'variables.json', 'the child\'s file is the one a fresh project holds');
    assert.deepStrictEqual(JSON.parse(got.vars), { Scoring: '1' }, 'the value was kept before the run');
    assert.strictEqual(got.rule, true, 'the rule was kept before the run');
    assert.deepStrictEqual([got.record.children, got.record.ignoredChildren], [['web'], ['api']], 'the mark is written before the child runs');
    assert.deepStrictEqual(heldValues(path.join(at('ws/api'), '.alfred')), { ALFRED_CODE_SCORING: '1' });
    const varsAt = fs.statSync(heldFile(path.join(at('ws/api'), '.alfred'))).mtimeMs;
    assert.ok(varsAt <= fs.statSync(path.join(at('ws'), '.alfred', 'workspace.json')).mtimeMs, 'the values were kept before the mark');
    assert.deepStrictEqual(wsFile(at('ws')), { children: ['web'], ignoredChildren: ['api'] });
    const calls = runs();
    assert.strictEqual(calls[0], `${at('ws/api')} update --source ${src} --scope project --installed-only --keep-pins`);
    assert.deepStrictEqual(calls.slice(1).map((l) => [l.split(' ')[0], l.includes('--print-plan') ? 'plan' : 'run']), [[at('ws/api'), 'plan'], [at('ws/api/tool'), 'run']], 'then the cascade below it');
    assert.match(r.out, /^workspace: api: 1 values this project read from the workspace written into \.alfred\/variables\.json \(ALFRED_CODE_SCORING\)/m);
    assert.match(r.out, /^workspace: api: 1 rules this project read from the workspace copied into its own store \(alfred-one\)$/m);
    assert.match(r.out, /^cascade: tool\tupdated$/m);
    assert.match(r.out, /^workspace: api ignored - nothing of this workspace reaches it$/m);
});

test('ignore-child: a joined child with no --source exits 2 before anything is written', () =>
{
    const at = keptTree();
    const bytes = recordBytes(at('ws'));
    const r = cli('ignore-child', '--root', at('ws'), '--add', 'api');
    assert.deepStrictEqual([r.code, r.out], [2, '!! workspace: --source <repo> is required\n']);
    assert.strictEqual(recordBytes(at('ws')), bytes);
    assert.ok(!fs.existsSync(heldFile(path.join(at('ws/api'), '.alfred'))), 'the child holds no variables file');
});

test('ignore-child: a child whose values cannot be kept exits 1 with nothing marked', () =>
{
    const at = keptTree();
    const bytes = recordBytes(at('ws'));
    fs.writeFileSync(`${heldFile(path.join(at('ws/api'), '.alfred'))}.lock`, String(process.pid)); // the lock of the file a write makes next
    const { src, runs } = fakeSource();
    const r = cli('ignore-child', '--root', at('ws'), '--add', 'api', '--source', src);
    assert.strictEqual(r.code, 1, r.out);
    assert.match(r.out, /^!! workspace: api could not keep its values \(locked\) - nothing marked$/m);
    assert.strictEqual(recordBytes(at('ws')), bytes);
    assert.deepStrictEqual(runs(), []);
});

test('ignore-child: a locked root file exits 3, an unwritable one 1', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root' } }, 'ws/solo': { stamp: true, git: true } });
    const lock = path.join(at('ws'), '.alfred', 'workspace.lock');
    fs.writeFileSync(lock, String(process.pid));
    const locked = cli('ignore-child', '--root', at('ws'), '--add', 'solo');
    assert.deepStrictEqual([locked.code, locked.out], [3, "!! workspace: this project's workspace file could not be written (locked)\n"]);
    fs.rmSync(lock);
    fs.writeFileSync(path.join(at('ws'), '.alfred', 'workspace.json'), '{ not json');
    const garbage = cli('ignore-child', '--root', at('ws'), '--add', 'solo');
    assert.strictEqual(garbage.code, 1, garbage.out);
    assert.match(garbage.out, /^!! workspace: this project's workspace file could not be written \(garbage\)$/m);
    assert.strictEqual(fs.readFileSync(path.join(at('ws'), '.alfred', 'workspace.json'), 'utf8'), '{ not json');
});

test('ignore-child: a failed child run is one !! line and exit 1; the mark stands', () =>
{
    const at = keptTree();
    const { src, runs } = fakeSource('==>   1 step(s) reported a failure above - the rest of the run completed\n');
    const r = cli('ignore-child', '--root', at('ws'), '--add', 'api', '--source', src);
    assert.strictEqual(r.code, 1, r.out);
    assert.match(r.out, /^!! workspace: api is ignored but its own update did not finish - run \/alfred-code:update there$/m);
    assert.doesNotMatch(r.out, /nothing of this workspace reaches it/);
    assert.deepStrictEqual(wsFile(at('ws'))?.ignoredChildren, ['api']);
    assert.ok(!runs().some((l) => l.includes('--print-plan')), 'no cascade below a child whose run failed');
});

// 3.12, W3 deferred minors: the failure line carries the update's own !! reasons; a failure in the cascade below is named
// as the cascade's, not the child's own update.
test('ignore-child: a failed child run prints its !! reasons; a failed cascade below names the cascade', () =>
{
    const at = keptTree();
    const { src } = fakeSource('==>   !! settings: something broke\n==>   1 step(s) reported a failure above - the rest of the run completed\n');
    const r = cli('ignore-child', '--root', at('ws'), '--add', 'api', '--source', src);
    assert.strictEqual(r.code, 1, r.out);
    assert.match(r.out, /^ {2}!! settings: something broke$/m);
    assert.match(r.out, /^!! workspace: api is ignored but its own update did not finish - run \/alfred-code:update there$/m);
    const below = keptTree();
    const fake = fakeSource('==> done\n');
    const script = path.join(fake.src, 'scripts', 'install', 'alfred-code.js');
    fs.writeFileSync(script, fs.readFileSync(script, 'utf8').replace(/process\.stdout\.write\((.*)\);/,
        "process.stdout.write(path.basename(process.cwd()) === 'tool' ? '==>   1 step(s) reported a failure above - the rest of the run completed\\n' : $1);"));
    const c = cli('ignore-child', '--root', below('ws'), '--add', 'api', '--source', fake.src);
    assert.strictEqual(c.code, 1, c.out);
    assert.match(c.out, /^cascade: tool\tfailed$/m);
    assert.match(c.out, /^!! workspace: api ignored and its own update finished, but a project below it did not \(the cascade lines above\) - run \/alfred-code:update in that project$/m);
    assert.doesNotMatch(c.out, /api is ignored but its own update did not finish/);
});

test('ignore-child: a child whose workspace switch is 0 is not said to be released', () =>
{
    const at = keptTree();
    fs.writeFileSync(path.join(at('ws/api'), '.claude', 'settings.local.json'), JSON.stringify({ env: { ALFRED_CODE_WORKSPACE: '0' } }));
    const { src } = fakeSource('==> done\n');
    const r = cli('ignore-child', '--root', at('ws'), '--add', 'api', '--source', src);
    assert.strictEqual(r.code, 0, r.out);
    assert.doesNotMatch(r.out, /nothing of this workspace reaches it/);
    assert.match(r.out, /^workspace: api ignored - its ALFRED_CODE_WORKSPACE is 0, so its update released nothing: it keeps its parent line, and Claude Code still loads this workspace's instruction files there until the switch is on and an update runs there$/m);
});

test('ignore-child: a plain folder holding installed projects that never joined names each of them', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root' } }, 'ws/group': {}, 'ws/group/one': { stamp: true, git: true }, 'ws/group/two/deep': { stamp: true, git: true } });
    const r = cli('ignore-child', '--root', at('ws'), '--add', 'group');
    assert.deepStrictEqual(r, { out: `${MIDDLE_LINE('group/one')}\n${MIDDLE_LINE('group/two/deep')}\n`, err: '', code: 0 });
});

test('ignore-child: on a disk that folds case, a children entry in another case leaves with the mark', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root', children: ['Solo'] } }, 'ws/solo': { stamp: true, git: true } });
    const folds = fs.existsSync(path.join(at('ws'), 'SOLO'));
    assert.strictEqual(cli('ignore-child', '--root', at('ws'), '--add', 'solo').code, 0);
    assert.deepStrictEqual(wsFile(at('ws')), folds ? { role: 'root', ignoredChildren: ['solo'] } : { role: 'root', children: ['Solo'], ignoredChildren: ['solo'] });
});

test('ignore-child: the three lines', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root' } }, 'ws/solo': { stamp: true, git: true }, 'ws/repo': { git: true } });
    assert.deepStrictEqual(cli('ignore-child', '--root', at('ws'), '--add', 'solo'), { out: `${MIDDLE_LINE('solo')}\n`, err: '', code: 0 });
    assert.deepStrictEqual(cli('ignore-child', '--root', at('ws'), '--add', 'repo'), { out: `${LONG_LINE('repo')}\n`, err: '', code: 0 });
    assert.deepStrictEqual(cli('ignore-child', '--root', at('ws'), '--add', 'new/x'), { out: `${LONG_LINE('new/x')}\n`, err: '', code: 0 });
    assert.deepStrictEqual(wsFile(at('ws')), { role: 'root', ignoredChildren: ['solo', 'repo', 'new/x'] });
});

test('ignore-child: a second run changes nothing', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root' } }, 'ws/solo': { stamp: true, git: true } });
    assert.strictEqual(cli('ignore-child', '--root', at('ws'), '--add', 'solo').code, 0);
    const [bytes, files] = [recordBytes(at('ws')), filesOf(at('ws/solo'), ['.git'])];
    assert.deepStrictEqual(cli('ignore-child', '--root', at('ws'), '--add', 'solo'), { out: `${MIDDLE_LINE('solo')}\n`, err: '', code: 0 });
    assert.deepStrictEqual([recordBytes(at('ws')), filesOf(at('ws/solo'), ['.git'])], [bytes, files]);
});

test('status: ignored-children lists the entries; no line with none', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root', ignoredChildren: ['legacy', 'old/app'] } }, alone: { stamp: true, record: { role: 'root' } } });
    const lines = cli('status', '--root', at('ws')).out.split('\n');
    const i = lines.findIndex((l) => l.startsWith('ignored: '));
    assert.strictEqual(lines[i + 1], 'ignored-children: legacy, old/app');
    assert.ok(!cli('status', '--root', at('alone')).out.includes('ignored-children:'));
});

// A throwaway child under a parent folder with the given name; returns the child's real path.
const childOf = (parentName: string, { git = true } = {}) =>
{
    const top = fs.mkdtempSync(path.join(TMP, 'n-'));
    const parent = path.join(top, parentName);
    fs.mkdirSync(path.join(parent, 'api'), { recursive: true });
    fs.mkdirSync(path.join(parent, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(parent, '.claude', 'alfred-code.stamp'), 'sha: x\n');
    if (git) execFileSync('git', ['init', '-q'], { cwd: path.join(parent, 'api') });
    return fs.realpathSync.native(path.join(parent, 'api'));
};

test('the init why line names the parent folder', () =>
{
    const at = tree({ top: { stamp: true, git: true }, 'top/sub': {} });
    assert.match(cli('role', '--root', at('top/sub'), '--when', 'init').out, /^why: \.\. \(top\) is the same git repository /m);
});

test('the join refusal names the parent folder', () =>
{
    const at = tree({ top: { stamp: true, git: true }, 'top/sub': {} });
    const r = cli('role', '--root', at('top/sub'), '--answer', 'join:..');
    assert.strictEqual(r.code, 2, r.out);
    assert.match(r.out, /^!! workspace: \.\. \(top\) is not a folder this project can join/m);
});

test('rootArg is read once: the root is checked for existing once a run, however often a verb asks for it', () =>
{
    const at = tree({ ws: { stamp: true }, 'ws/api': { git: true } });
    const root = at('ws/api');
    const count = path.join(TMP, 'exists-count.txt');
    const stub = path.join(TMP, 'count-exists.js');
    fs.writeFileSync(stub, `const fs = require('node:fs');
const real = fs.existsSync;
let n = 0;
fs.existsSync = function (p) { if (p === ${JSON.stringify(root)}) n += 1; return real.call(this, p); };
process.on('exit', () => fs.writeFileSync(${JSON.stringify(count)}, String(n)));
`);
    // the parent verb asks for the root twice (the verdict, then the folder's name)
    const r = spawnSync(process.execPath, ['--require', stub, CLI, 'parent', '--root', root], { encoding: 'utf8', env: ENV });
    assert.strictEqual(r.status, 0, r.stderr);
    assert.strictEqual(fs.readFileSync(count, 'utf8'), '1');
});

test('a TAB or newline in a folder name becomes a space in the tab-separated output', { skip: process.platform === 'win32' && 'NTFS rejects control characters in a name' }, () =>
{
    const child = childOf('w\ts\nx');
    const out = cli('parent', '--root', child).out;
    assert.strictEqual(out, 'parent: ..\tchild=yes\tname=w s x\n');
    const ask = cli('role', '--root', child, '--when', 'init').out;
    assert.match(ask, /^ask: Child of \.\. \(w s x\) \(Recommended\)\tchild$/m);
    assert.strictEqual(ask.split('\n').filter((l) => l.startsWith('ask: ')).every((l) => l.split('\t').length === 2), true);
});

test('a non-ASCII folder name round-trips', () =>
{
    const child = childOf('проєкт-ü');
    assert.strictEqual(cli('parent', '--root', child).out, 'parent: ..\tchild=yes\tname=проєкт-ü\n');
    assert.match(cli('role', '--root', child, '--when', 'init').out, /^ask: Child of \.\. \(проєкт-ü\) \(Recommended\)\tchild$/m);
});

test('a later ignore and a register keep the root\'s include answer and its kept lines', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root', children: ['api'], includedChildren: [], includeAsked: ['api'], keptFor: { api: ['skill csharp'] } } },
        'ws/api': { stamp: true, git: true, record: { parent: '..' } }, 'ws/web': { git: true } });
    assert.strictEqual(cli('ignore', '--root', at('ws'), '--add', 'skill dotnet').code, 0);
    assert.strictEqual(cli('register', '--root', at('ws/web')).code, 0);
    const v = readWorkspaceRecord(at('ws')).record;   // the full record: wsFile drops an empty list
    assert.deepStrictEqual([v.includedChildren, v.includeAsked, v.keptFor, v.children], [[], ['api'], { api: ['skill csharp'] }, ['api', 'web']]);
});

// ---------------------------------------------------------------- include: which joined children a root includes

const cliWith = (extraEnv: EnvVars, ...argv: string[]) => { const r = spawnSync(process.execPath, [CLI, ...argv], { encoding: 'utf8', env: { ...ENV, ...extraEnv } }); return { out: r.stdout, err: r.stderr, code: r.status }; };
const recordOf = (root: string) => readWorkspaceRecord(root).record;
const childOfRoot: TreeNode = { stamp: true, git: true, record: { parent: '..' } };

test('include lists each joined child unasked until answered, and says why a project has none', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root', children: ['api', 'web'] } },
        'ws/api': { stamp: true, git: true, record: { parent: '..' } }, 'ws/web': { stamp: true, git: true, record: { parent: '..' } },
        lone: { stamp: true, git: true }, empty: { stamp: true, record: { role: 'root' } } });
    assert.deepStrictEqual(cli('include', '--root', at('ws')), { out: 'unasked: api\nunasked: web\ninclude: 0 included, 0 set aside, 2 unasked\n', err: '', code: 0 });
    assert.strictEqual(cli('include', '--root', at('lone')).out, 'include: not a root\n');
    assert.strictEqual(cli('include', '--root', at('empty')).out, 'include: no children\n');
});

test('include leaves a joined child whose folder holds no install out of the states, the count and an answer\'s lines', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root', children: ['api', 'old', 'web'], includedChildren: ['web'], includeAsked: ['web'] } }, 'ws/api': childOfRoot, 'ws/web': childOfRoot });
    assert.strictEqual(cli('include', '--root', at('ws')).out, 'unasked: api\nincluded: web\ninclude: 1 included, 0 set aside, 1 unasked\n', 'the gone child is not asked about');
    assert.strictEqual(cli('include', '--root', at('ws'), '--include', 'api').out, 'included: api\nincluded: web\ninclude: saved 2 included, 0 set aside, 0 unasked\n');
});

test('include --include and --set-aside merge, and a child joined later is the only one unasked', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root', children: ['api', 'web'] } }, 'ws/api': childOfRoot, 'ws/web': childOfRoot, 'ws/docs': childOfRoot });
    const first = cli('include', '--root', at('ws'), '--set-aside', 'api', '--include', 'web');
    assert.deepStrictEqual(first, { out: 'set-aside: api\nincluded: web\ninclude: saved 1 included, 1 set aside, 0 unasked\n', err: '', code: 0 });
    assert.deepStrictEqual(wsFile(at('ws')), { role: 'root', children: ['api', 'web'], includedChildren: ['web'], includeAsked: ['api', 'web'] });
    ws.writeWorkspace(at('ws'), (m: { children: string[] }) => { m.children.push('docs'); });
    assert.strictEqual(cli('include', '--root', at('ws')).out, 'set-aside: api\nincluded: web\nunasked: docs\ninclude: 1 included, 1 set aside, 1 unasked\n');
    const second = cli('include', '--root', at('ws'), '--include', 'docs');
    assert.strictEqual(second.out, 'set-aside: api\nincluded: web\nincluded: docs\ninclude: saved 2 included, 1 set aside, 0 unasked\n');
    assert.deepStrictEqual(wsFile(at('ws')), { role: 'root', children: ['api', 'web', 'docs'], includedChildren: ['web', 'docs'], includeAsked: ['api', 'web', 'docs'] });
    const bytes = recordBytes(at('ws'));
    assert.strictEqual(cli('include', '--root', at('ws'), '--include', 'docs').code, 0);
    assert.strictEqual(recordBytes(at('ws')), bytes, 'the same answer again writes nothing');
});

test('include --keep records a line once for each set-aside child and says who ignores it', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root', children: ['api', 'web', 'app'], includedChildren: ['web'], includeAsked: ['api', 'web', 'app'] } },
        'ws/api': { stamp: true, git: true, record: { parent: '..', ignore: { skill: ['dotnet'] } } }, 'ws/web': childOfRoot, 'ws/app': childOfRoot });
    const first = cli('include', '--root', at('ws'), '--keep', 'skill csharp');
    assert.deepStrictEqual(first, { out: 'include: kept skill csharp for api\ninclude: kept skill csharp for app\n', err: '', code: 0 });
    const bytes = recordBytes(at('ws'));
    assert.strictEqual(cli('include', '--root', at('ws'), '--keep', 'skill csharp').out, first.out);
    assert.strictEqual(recordBytes(at('ws')), bytes, 'a second keep writes nothing');
    assert.strictEqual(cli('include', '--root', at('ws'), '--keep', 'skill dotnet').out, 'include: kept skill dotnet for app\ninclude: api ignores skill dotnet - not kept\n');
    assert.deepStrictEqual(recordOf(at('ws')).keptFor, { api: ['skill csharp'], app: ['skill csharp', 'skill dotnet'] });
    const none = tree({ ws: { stamp: true, record: { role: 'root', children: ['api'], includedChildren: ['api'], includeAsked: ['api'] } }, 'ws/api': childOfRoot });
    const before = recordBytes(none('ws'));
    assert.strictEqual(cli('include', '--root', none('ws'), '--keep', 'skill a').out, 'include: no child set aside\n');
    assert.strictEqual(recordBytes(none('ws')), before);
    const badLine = cli('include', '--root', at('ws'), '--keep', 'skill');
    assert.strictEqual(badLine.code, 2);
    assert.match(badLine.out, /^!! workspace: 'skill' is no ignore entry.*\n$/);
    const badKind = cli('include', '--root', at('ws'), '--keep', 'nonsense thing');
    assert.deepStrictEqual([badKind.code, badKind.out.split('\n').filter((l) => l.startsWith('!!')).length], [2, 1]);
});

test('include refuses a stranger or a rel named twice with exit 2 and writes nothing', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root', children: ['api'] } }, 'ws/api': childOfRoot });
    const bytes = recordBytes(at('ws'));
    const refused = (...flags: string[]) => { const r = cli('include', '--root', at('ws'), ...flags); assert.strictEqual(recordBytes(at('ws')), bytes); return [r.code, r.out]; };
    assert.deepStrictEqual(refused('--include', 'nope'), [2, "!! workspace: 'nope' is no joined child\n"]);
    assert.deepStrictEqual(refused('--include', 'api', '--set-aside', 'api'), [2, "!! workspace: 'api' is named by both --include and --set-aside\n"]);
    assert.deepStrictEqual(refused('--include', 'api,api'), [2, "!! workspace: 'api' is named twice\n"]);
    assert.deepStrictEqual(refused('--keep', 'skill a', '--include', 'api'), [2, '!! workspace: --keep cannot be combined with --include or --set-aside\n']);
    assert.deepStrictEqual(refused('--include'), [2, "!! workspace: '--include' needs a value\n"]);
});

test('include names a deeper project below: and prints unattended: on under ALFRED_CODE_UNATTENDED=1', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root', children: ['api'] } }, 'ws/api': { stamp: true, git: true, record: { parent: '..', children: ['tool'] } }, 'ws/api/tool': { stamp: true, git: true, record: { parent: '..' } } });
    const expected = 'unasked: api\ninclude: 0 included, 0 set aside, 1 unasked\nbelow: api/tool\n';
    assert.strictEqual(cli('include', '--root', at('ws')).out, expected);
    assert.strictEqual(cliWith({ ALFRED_CODE_UNATTENDED: '1' }, 'include', '--root', at('ws')).out, `${expected}unattended: on\n`);
});

test('include on a garbage record prints one !! line and exits 1; a held lock exits 3 on a write and on a keep', () =>
{
    const bad = tree({ ws: { stamp: true, record: { role: 'root', children: ['api'] } }, 'ws/api': childOfRoot });
    fs.writeFileSync(path.join(bad('ws'), '.alfred', 'workspace.json'), '{ nope');
    for (const argv of [[], ['--include', 'api'], ['--keep', 'skill a']])
    {
        const r = cli('include', '--root', bad('ws'), ...argv);
        assert.strictEqual(r.code, 1, r.out);
        assert.strictEqual(r.out.split('\n').filter((l) => l.startsWith('!!')).length, 1, r.out);
        assert.match(r.out, /is not valid JSON/);
    }
    const at = tree({ ws: { stamp: true, record: { role: 'root', children: ['api'], includedChildren: [], includeAsked: ['api'] } }, 'ws/api': childOfRoot });
    const lock = path.join(at('ws'), '.alfred', 'workspace.lock');
    fs.writeFileSync(lock, String(process.pid));
    const bytes = recordBytes(at('ws'));
    const write = cli('include', '--root', at('ws'), '--include', 'api');
    assert.deepStrictEqual([write.code, write.out], [3, "!! workspace: this project's workspace file could not be written (locked)\n"]);
    const keep = cli('include', '--root', at('ws'), '--keep', 'skill a');
    assert.deepStrictEqual([keep.code, keep.out], [3, "!! workspace: this project's workspace file could not be written (locked)\n"]);
    assert.strictEqual(recordBytes(at('ws')), bytes);
});

test('include prints the off line when ALFRED_CODE_WORKSPACE is 0', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root', children: ['api'] } }, 'ws/api': childOfRoot });
    const bytes = recordBytes(at('ws'));
    for (const argv of [[], ['--include', 'api']])
        assert.deepStrictEqual(cliWith({ ALFRED_CODE_WORKSPACE: '0' }, 'include', '--root', at('ws'), ...argv), { out: 'include: off - ALFRED_CODE_WORKSPACE is 0\n', err: '', code: 0 });
    assert.strictEqual(recordBytes(at('ws')), bytes);
});

test('include drops a kept line the child ignores or the root holds, and a kept entry of a child that left', () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root', children: ['api', 'web'], includeAsked: ['api'], keptFor: { api: ['skill a', 'skill b'], gone: ['skill z'] } } },
        'ws/api': { stamp: true, git: true, record: { parent: '..', ignore: { skill: ['a'] } } }, 'ws/web': childOfRoot });
    assert.strictEqual(cli('include', '--root', at('ws'), '--include', 'web').code, 0);
    assert.deepStrictEqual(recordOf(at('ws')).keptFor, { api: ['skill b'] });
});

test('include keeps and extends a kept entry whose key differs from its child only in case, where the disk folds case', { skip: process.platform !== 'darwin' && process.platform !== 'win32' }, () =>
{
    const at = tree({ ws: { stamp: true, record: { role: 'root', children: ['api', 'web'], includedChildren: ['web'], includeAsked: ['api', 'web'], keptFor: { API: ['skill a'] } } },
        'ws/api': childOfRoot, 'ws/web': childOfRoot });
    assert.strictEqual(cli('include', '--root', at('ws'), '--include', 'web').code, 0);
    assert.deepStrictEqual(recordOf(at('ws')).keptFor, { API: ['skill a'] });
    assert.strictEqual(cli('include', '--root', at('ws'), '--keep', 'skill b').out, 'include: kept skill b for api\n');
    assert.deepStrictEqual(recordOf(at('ws')).keptFor, { API: ['skill a', 'skill b'] });
});
