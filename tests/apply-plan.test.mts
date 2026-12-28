// `apply-plan check`, `plan` and `report`: the prereq report, the delta and the one installer argv. The per-fixture output against the
// goldens is in command-scripts-parity.test.mts; this file holds each flag, the 'nothing to apply' rule, the quoting and the
// writes. Nothing here spawns a child but the stack-select comparison and the CLI cases: the functions run in-process.
import assert from 'node:assert';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { check, final, parseArgs, plan, quoteForBash, report, type Answers } from '../scripts/apply-plan-command.mts';
import { buildFixture, FIXTURES_DIR, fixtureEnv } from './command-scripts-fixture.mts';
import { stampFile } from '../scripts/install/brand.mts';
import { DOUBT_LINE, TRACKED_STAMP } from '../scripts/install/cursor-rules/constants.mts';
import { renderStamp } from '../scripts/install/stamp-command.mts';

const REPO = path.join(import.meta.dirname, '..');
const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'apply-plan.js');
// `quoteForBash` is checked by running `bash -c`, which a Windows runner does not put on PATH.
const BASH_ONLY = { skip: process.platform === 'win32' && 'the case runs bash, which a Windows runner does not put on PATH' };
const NO_BINS = { bins: {}, envs: {}, forgeCli: null };
const ALL_BINS = { bins: { node: true, git: true, claude: true, dotnet: true }, envs: {}, forgeCli: null };
const RUN_HEAD = 'run: node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope project --installed-only';

const sandboxes: string[] = [];
test.after(() => { for (const dir of sandboxes) fs.rmSync(dir, { recursive: true, force: true }); });
const sandbox = (): string => { const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-plan-')); sandboxes.push(dir); return dir; };

// Every file of a tree by path and content, as one hash.
function treeHash(dir: string): string
{
    const hash = createHash('sha256');
    const walk = (at: string): void =>
    {
        for (const name of fs.readdirSync(at).sort())
        {
            const file = path.join(at, name);
            hash.update(path.relative(dir, file));
            if (fs.statSync(file).isDirectory()) walk(file); else hash.update(fs.readFileSync(file));
        }
    };
    walk(dir);
    return hash.digest('hex');
}

const answers = (over: Partial<Answers> = {}): Answers => ({ keepPins: false, scopeOf: [], memoryCopy: false, keptForChild: [], otherChanges: 0, ...over });

interface Setup { dir: string; opts: { repo: string; installed: string; selectionTxt: string; picked: string; scope: string; deltaOut: string } }
// A work folder holding an installed inventory and a selection file: `have` installed skills, `want` selected ones.
function setup(have: string[], want: string[], extra: Record<string, unknown> = {}): Setup
{
    const dir = sandbox();
    fs.writeFileSync(path.join(dir, 'installed.json'), JSON.stringify({ skills: have, ...extra }));
    fs.writeFileSync(path.join(dir, 'selection.txt'), want.map((s) => `skill ${s}\n`).join(''));
    fs.writeFileSync(path.join(dir, 'final.json'), JSON.stringify({ skills: want }));
    return { dir, opts: { repo: REPO, installed: path.join(dir, 'installed.json'), selectionTxt: path.join(dir, 'selection.txt'), picked: path.join(dir, 'final.json'), scope: 'project', deltaOut: path.join(dir, 'delta.out') } };
}
const run = (s: Setup, over: Partial<Answers> = {}, root?: string): string[] => plan({ ...s.opts, ...(root ? { root } : {}), answers: answers(over) }).lines;

// A raw selection the real graph closes with no blocker: the copy-route fixture's.
const rawFixture = (): { dir: string; selection: string } =>
{
    const dir = sandbox();
    fs.copyFileSync(path.join(FIXTURES_DIR, 'copy-route', 'raw.json'), path.join(dir, 'raw.json'));
    return { dir, selection: path.join(dir, 'raw.json') };
};

test('check: prints the prereq report as stack-select does', () =>
{
    const { dir, selection } = rawFixture();
    const got = check({ repo: REPO, selection, hooksAnswered: true });
    const theirs = path.join(dir, 'theirs.txt');
    // A machine missing a prereq binary (the Linux gate's container) gets a blocker: stack-select then exits 1, and
    // check() prints its lines plus one `blocker:` line per blocker, so both are compared rather than a clean run assumed.
    const run = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'stack-select.js'), '--selection', selection, '--emit', theirs, '--check', '--hooks-answered'], { encoding: 'utf8' });
    assert.strictEqual(got.report, [run.stdout.trimEnd(), ...got.blockers.map((need) => `blocker: ${need}`)].join('\n'));
    assert.strictEqual(run.status, got.blockers.length > 0 ? 1 : 0, run.stderr);
    assert.strictEqual(fs.readFileSync(got.selectionTxt, 'utf8'), fs.readFileSync(theirs, 'utf8'));
    assert.strictEqual(got.selectionTxt, path.join(dir, 'selection.txt'));
});

test('check: a blocker prints blocker:', () =>
{
    const { selection } = rawFixture();
    const got = check({ repo: REPO, selection, hooksAnswered: false, detected: NO_BINS });
    assert.ok(got.blockers.length >= 3, 'node, git and claude are blockers');
    assert.ok(got.report.split('\n').some((l) => l.startsWith('blocker: Node.js')), got.report);
    assert.match(got.report, /prereqs: BLOCKED/);
    assert.ok(!check({ repo: REPO, selection, hooksAnswered: false, detected: ALL_BINS }).report.includes('blocker:'));
});

test('check: --graph names the graph; the default is <repo>/meta/stack-graph.json', () =>
{
    const { dir, selection } = rawFixture();
    const bad = path.join(dir, 'graph.json');
    fs.writeFileSync(bad, '{}');
    assert.throws(() => check({ repo: REPO, selection, hooksAnswered: false, graph: bad, detected: ALL_BINS }));
    const repo = path.join(dir, 'snap');
    fs.mkdirSync(path.join(repo, 'meta'), { recursive: true });
    fs.copyFileSync(path.join(REPO, 'meta', 'stack-graph.json'), path.join(repo, 'meta', 'stack-graph.json'));
    assert.ok(check({ repo, selection, hooksAnswered: false, detected: ALL_BINS }).report.includes('prereqs: ok'));
});

test('check: writes only selection.txt', () =>
{
    const { dir, selection } = rawFixture();
    const before = treeHash(dir);
    check({ repo: REPO, selection, hooksAnswered: true, detected: ALL_BINS });
    assert.deepStrictEqual(fs.readdirSync(dir).sort(), ['raw.json', 'selection.txt']);
    fs.rmSync(path.join(dir, 'selection.txt'));
    assert.strictEqual(treeHash(dir), before);
});

test('plan: adds and drops become --add and --drop', () =>
{
    const lines = run(setup(['a', 'b'], ['b', 'c']));
    assert.deepStrictEqual(lines, [`${RUN_HEAD} --add 'skill c' --drop 'skill a'`]);
});

test('plan: keep-parked becomes a --drop', () =>
{
    const s = setup(['a'], ['a', 'c'], { parked_plugins: ['claude-hud'] });
    assert.deepStrictEqual(run(s), [`${RUN_HEAD} --add 'skill c' --drop 'plugin claude-hud'`, 'keep-parked plugin claude-hud']);
});

test('plan: kept-off lines follow the run line', () =>
{
    const s = setup(['a'], ['a', 'c'], { left_out: ['skill c'] });
    fs.writeFileSync(s.opts.picked, JSON.stringify({ skills: ['a'] }));   // the walk never picked c
    assert.deepStrictEqual(run(s), ['nothing to apply', 'kept-off skill c']);
});

test('plan: each answer flag reaches the argv', () =>
{
    const base = (): Setup => setup(['a'], ['a', 'b']);
    const cases: [Partial<Answers>, string][] = [
        [{ keepPins: true }, '--keep-pins'],
        [{ scopeOf: ['claude-hud=global', 'b=local'] }, '--scope-of claude-hud=global --scope-of b=local'],
        [{ docsVersioning: 'local' }, '--docs-versioning local'],
        [{ instructionsFile: 'claude' }, '--instructions-file claude'],
        [{ instructionsAt: 'root' }, '--instructions-at root'],
        [{ memory: 'docs' }, '--memory docs'],
        [{ memory: 'custom', memoryCopy: true }, '--memory custom --memory-copy'],
        [{ seatsRoute: 'copy' }, '--seats-route copy'],
        [{ agents: 'cursor' }, '--agents cursor'],
        [{ agents: 'claude,cursor' }, '--agents claude,cursor'],
    ];
    for (const [over, flags] of cases) assert.deepStrictEqual(run(base(), over), [`${RUN_HEAD} --add 'skill b' ${flags}`], flags);
    // All together, in the template's order.
    const all = run(base(), { keepPins: true, scopeOf: ['x=global'], docsVersioning: 'git', instructionsFile: 'agents', instructionsAt: 'claude', memory: 'default', seatsRoute: 'plugin', agents: 'claude' });
    assert.deepStrictEqual(all, [`${RUN_HEAD} --add 'skill b' --keep-pins --scope-of x=global --docs-versioning git --instructions-file agents --instructions-at claude --memory default --seats-route plugin --agents claude`]);
});

test('plan: each flag alone is a change that runs the installer', () =>
{
    for (const over of [{ scopeOf: ['x=global'] }, { docsVersioning: 'git' }, { instructionsFile: 'claude' }, { instructionsAt: 'root' }, { memory: 'docs' }, { seatsRoute: 'copy' }] as Partial<Answers>[])
        assert.ok(run(setup(['a'], ['a']), over)[0]?.startsWith('run: '), JSON.stringify(over));
});

test('plan: --agents makes the run and rides the run line', () =>
{
    // With no other change the run still happens, and the flag follows --seats-route on the line.
    assert.deepStrictEqual(run(setup(['a'], ['a']), { agents: 'cursor' }), [`${RUN_HEAD} --agents cursor`]);
    assert.deepStrictEqual(run(setup(['a'], ['a']), { seatsRoute: 'copy', agents: 'claude,cursor' }), [`${RUN_HEAD} --seats-route copy --agents claude,cursor`]);
});

test('plan: a bad --agents list is refused with the installer\'s text, one line, nothing printed', () =>
{
    // A value of letters, commas and spaces up to 40 characters is quoted; any other shows by its length, so no free text is echoed.
    const shown = (bad: string): string => (/^[A-Za-z, ]{0,40}$/.test(bad) ? `'${bad}'` : `(${bad.length} chars)`);
    for (const bad of ['Cursor', 'claude, cursor', 'cursor,claude', 'claude,', 'claude,claude', '', 'x; rm -rf ~', 'claude\ncursor'])
    {
        const s = setup(['a'], ['a']);
        assert.throws(() => run(s, { agents: bad }), (err: Error) => err.message === `--agents takes claude, cursor or claude,cursor (got ${shown(bad)})` && !err.message.includes('\n'), JSON.stringify(bad));
        assert.ok(!fs.existsSync(s.opts.deltaOut), `${JSON.stringify(bad)}: the refusal came before the delta file was written`);
    }
    assert.throws(() => run(setup(['a'], ['a']), { agents: 'x; rm -rf ~' }), /\(got \(11 chars\)\)$/);
});

test('plan: --agents-mine makes the run and rides the run line', () =>
{
    for (const value of ['claude', 'cursor', 'claude,cursor', 'team'])
        assert.deepStrictEqual(run(setup(['a'], ['a']), { agentsMine: value }), [`${RUN_HEAD} --agents-mine ${value}`]);
    const got = parseArgs(['plan', '--repo', 'r', '--installed', 'i', '--selection', 's', '--picked', 'p', '--scope', 'local', '--delta-out', 'd', '--agents-mine', 'cursor']);
    assert.ok(typeof got !== 'string' && got.mode === 'plan' && got.answers.agentsMine === 'cursor', String(got));
});

test('plan: a bad --agents-mine, or one beside --agents, is refused with the installer\'s text, nothing written', () =>
{
    const cases: [Partial<Answers>, string][] = [
        [{ agentsMine: 'x' }, '--agents-mine takes claude, cursor, claude,cursor or team (got \'x\')'],
        [{ agentsMine: '' }, '--agents-mine takes claude, cursor, claude,cursor or team (got \'\')'],
        [{ agentsMine: 'x; rm -rf ~' }, '--agents-mine takes claude, cursor, claude,cursor or team (got (11 chars))'],
        [{ agentsMine: 'cursor', agents: 'claude' }, '--agents-mine and --agents cannot be given together - --agents is the team\'s value, --agents-mine your own'],
    ];
    for (const [over, message] of cases)
    {
        const s = setup(['a'], ['a']);
        assert.throws(() => run(s, over), (err: Error) => err.message === message, message);
        assert.ok(!fs.existsSync(s.opts.deltaOut), message);
    }
});

test('report: configure keeps the installer\'s agents refusals, which no other line of its report says', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-plan-report-'));
    const at = (name: string, text: string): string => { const file = path.join(dir, name); fs.writeFileSync(file, text); return file; };
    const refused = '!! agents: git does not ignore .claude/settings.local.json here - your own choice is not written; add it to .gitignore';
    const dropped = '!! variables: ALFRED_CODE_AGENTS - variables.json is tracked here and the chain reads claude';
    const out = report({ for: 'configure', log: at('log', `==>   ${refused}\n==>   ${dropped}\n==>   agents: claude (saved)\n`), delta: at('delta', 'none\n') });
    fs.rmSync(dir, { recursive: true, force: true });
    assert.deepStrictEqual(out.map((line) => line.replace(/^==>\s*/, '')), [refused, dropped]);
});

test('report: both reports keep the lines that say the Cursor rule files were left alone', () =>
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'apply-plan-report-'));
    const at = (name: string, text: string): string => { const file = path.join(dir, name); fs.writeFileSync(file, text); return file; };
    const lines = [...Object.values(TRACKED_STAMP), ...Object.values(DOUBT_LINE)];
    const log = at('log', `${lines.map((l) => `==>   ${l}`).join('\n')}\n==>   agents: claude (saved)\n`);
    for (const kind of ['configure', 'validate'] as const)
    {
        const out = report({ for: kind, log, delta: at('delta', 'none\n') });
        assert.deepStrictEqual(out.map((line) => line.replace(/^==>\s*/, '')), lines, kind);
    }
    fs.rmSync(dir, { recursive: true, force: true });
});

test('plan: kept-for-child removes that --drop', () =>
{
    const s = setup(['a', 'b', 'c'], ['c']);
    assert.deepStrictEqual(run(s, { keptForChild: ['drop skill a'] }), [`${RUN_HEAD} --drop 'skill b'`]);
    assert.deepStrictEqual(run(setup(['a', 'b'], ['b', 'c']), { keptForChild: ['skill a'] }), [`${RUN_HEAD} --add 'skill c'`]);
});

test('plan: when every change is a drop kept for the child, there is nothing to apply - the installer never runs for nothing', () =>
{
    const s = setup(['a', 'b'], ['b']);
    assert.deepStrictEqual(run(s, { keptForChild: ['drop skill a'] }), ['nothing to apply']);
    assert.strictEqual(fs.readFileSync(s.opts.deltaOut, 'utf8'), 'drop skill a\n', 'the raw delta still names the drop');
    assert.deepStrictEqual(run(setup(['a', 'b'], ['b']), { keptForChild: ['drop skill a'], docsVersioning: 'local' }), [`${RUN_HEAD} --docs-versioning local`], 'another answer still runs it, without that drop');
});

test('plan: other changes alone still run the installer', () =>
{
    assert.deepStrictEqual(run(setup(['a'], ['a']), { otherChanges: 1 }), [RUN_HEAD]);
});

// A project root in the real file shapes: instruction files on disk and the install stamp that holds the answer, as the installer writes them.
function project(files: string[], answer?: 'agents' | 'claude'): string
{
    const root = sandbox();
    for (const rel of files) { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), 'x\n'); }
    fs.mkdirSync(path.join(root, '.claude'), { recursive: true });
    const base = { repoUrl: 'u', ref: 'r', sha: 's', version: '1', installed: 'i', action: 'install', scope: 'project', hooks: [], alwaysRules: [], alwaysMcps: [] };
    fs.writeFileSync(stampFile(path.join(root, '.claude')).write, renderStamp(answer ? { ...base, instructionsFile: answer } : base));
    return root;
}

test('plan: an instructions answer equal to the project runs nothing', () =>
{
    const s = setup(['a'], ['a']);
    const root = project(['AGENTS.md'], 'agents');
    assert.deepStrictEqual(run(s, { instructionsFile: 'agents', instructionsAt: 'root' }, root), ['nothing to apply']);
    // A differing answer counts, and only the differing flag is passed.
    assert.deepStrictEqual(run(s, { instructionsFile: 'claude', instructionsAt: 'root' }, root), [`${RUN_HEAD} --instructions-file claude`]);
    assert.deepStrictEqual(run(s, { instructionsAt: 'claude' }, root), [`${RUN_HEAD} --instructions-at claude`]);
    // `answer=none` differs from any name; a `split` place differs from any place.
    assert.deepStrictEqual(run(s, { instructionsFile: 'agents' }, project(['AGENTS.md'])), [`${RUN_HEAD} --instructions-file agents`]);
    assert.deepStrictEqual(run(s, { instructionsFile: 'agents', instructionsAt: 'root' }, project(['AGENTS.md', '.claude/CLAUDE.md'], 'agents')), [`${RUN_HEAD} --instructions-at root`]);
    // No root, or a root with no instruction file: no fact to read, so any answer is a change.
    assert.deepStrictEqual(run(s, { instructionsAt: 'root' }), [`${RUN_HEAD} --instructions-at root`]);
});

test('plan: nothing to apply', () =>
{
    assert.deepStrictEqual(run(setup(['a'], ['a'])), ['nothing to apply']);
});

test('plan: --keep-pins alone prints nothing to apply', () =>
{
    assert.deepStrictEqual(run(setup(['a'], ['a']), { keepPins: true }), ['nothing to apply']);
});

test('plan: --memory-copy without a differing --memory, or --kept-for-child alone, prints nothing to apply', () =>
{
    assert.deepStrictEqual(run(setup(['a'], ['a']), { memoryCopy: true }), ['nothing to apply']);
    assert.deepStrictEqual(run(setup(['a'], ['a']), { keptForChild: ['drop skill z'] }), ['nothing to apply']);
    // Beside a real change, --memory-copy without --memory is not passed: the template nests it under --memory.
    assert.deepStrictEqual(run(setup(['a'], ['a', 'b']), { memoryCopy: true }), [`${RUN_HEAD} --add 'skill b'`]);
});

test('plan: writes the raw delta to --delta-out', () =>
{
    const s = setup(['a'], ['b'], { parked_plugins: ['claude-hud'], left_out: ['skill k'] });
    fs.appendFileSync(s.opts.selectionTxt, 'skill k\n');
    run(s);
    assert.strictEqual(fs.readFileSync(s.opts.deltaOut, 'utf8'), 'add skill b\ndrop skill a\nkept-off skill k\nkeep-parked plugin claude-hud\n');
    const quiet = setup(['a'], ['a']);
    run(quiet);
    assert.strictEqual(fs.readFileSync(quiet.opts.deltaOut, 'utf8'), 'none\n');
});

test('plan: writes nothing but --delta-out', () =>
{
    const s = setup(['a'], ['b']);
    const before = treeHash(s.dir);
    run(s);
    assert.deepStrictEqual(fs.readdirSync(s.dir).sort(), ['delta.out', 'final.json', 'installed.json', 'selection.txt']);
    fs.rmSync(s.opts.deltaOut);
    assert.strictEqual(treeHash(s.dir), before);
});

test('plan: the run: line starts node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" with $TMP unexpanded', () =>
{
    const line = run(setup(['a'], ['b']), { keepPins: true })[0] as string;
    assert.ok(line.startsWith('run: node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope project --installed-only'), line);
    assert.ok(!line.includes(os.tmpdir()), 'no expanded temp path');
    const scoped = plan({ ...setup(['a'], ['b']).opts, scope: 'user', answers: answers() }).lines[0] as string;
    assert.ok(scoped.includes('--scope user '), scoped);
});

test('plan: quotes each line for Bash', BASH_ONLY, () =>
{
    assert.strictEqual(quoteForBash('skill a'), "'skill a'");
    const odd = "skill it's a \"b\" $HOME `x`";
    const quoted = quoteForBash(odd);
    const got = spawnSync('bash', ['-c', `printf %s\\\\n ${quoted}`], { encoding: 'utf8' });
    assert.strictEqual(got.stdout, `${odd}\n`);
    const line = run(setup(['a'], [odd.replace('skill ', '')]))[0] as string;
    assert.ok(line.includes(`--add ${quoteForBash(`skill ${odd.replace('skill ', '')}`)}`), line);
});

test('plan: a scope-of item with a shell character is quoted, a plain one is not', () =>
{
    assert.deepStrictEqual(run(setup(['a'], ['a']), { scopeOf: ['x y=global'] }), [`${RUN_HEAD} --scope-of 'x y=global'`]);
});

test('parseArgs: the flags of check and plan, and a usage error for anything else', () =>
{
    const got = parseArgs(['plan', '--repo', 'r', '--installed', 'i', '--selection', 's', '--picked', 'p', '--scope', 'project', '--delta-out', 'd', '--keep-pins', '--scope-of', 'a=global', '--scope-of', 'b=local',
        '--kept-for-child', 'drop skill q', '--other-changes', '2', '--memory', 'docs', '--memory-copy', '--agents', 'cursor', '--root', 'ro']);
    assert.ok(typeof got !== 'string' && got.mode === 'plan');
    if (typeof got === 'string' || got.mode !== 'plan') return;
    assert.deepStrictEqual(got.answers, answers({ keepPins: true, scopeOf: ['a=global', 'b=local'], keptForChild: ['drop skill q'], otherChanges: 2, memory: 'docs', memoryCopy: true, agents: 'cursor' }));
    assert.strictEqual(got.root, 'ro');
    for (const bad of [[], ['nope'], ['check'], ['check', '--repo', 'r', '--selection'], ['check', '--repo', 'r', '--selection', 's', '--bogus'], ['plan', '--repo', 'r'],
        ['plan', '--repo', 'r', '--installed', 'i', '--selection', 's', '--picked', 'p', '--scope', 'project', '--delta-out', 'd', '--other-changes', 'x']])
        assert.strictEqual(typeof parseArgs(bad), 'string', JSON.stringify(bad));
    const checked = parseArgs(['check', '--repo', 'r', '--selection', 's', '--hooks-answered', '--graph', 'g']);
    assert.deepStrictEqual(checked, { mode: 'check', repo: 'r', selection: 's', hooksAnswered: true, graph: 'g' });
});

test('parseArgs: --other-changes takes a count or none, and nothing else', () =>
{
    const base = ['plan', '--repo', 'r', '--installed', 'i', '--selection', 's', '--picked', 'p', '--scope', 'project', '--delta-out', 'd', '--other-changes'];
    for (const [value, count] of [['none', 0], ['3', 3]] as const)
    {
        const got = parseArgs([...base, value]);
        assert.ok(typeof got !== 'string' && got.mode === 'plan', value);
        if (typeof got !== 'string' && got.mode === 'plan') assert.strictEqual(got.answers.otherChanges, count, value);
    }
    for (const bad of ['x', '-1', 'None']) assert.strictEqual(typeof parseArgs([...base, bad]), 'string', bad);
});

test('apply-plan.js: check and plan run as a command', () =>
{
    const { dir, selection } = rawFixture();
    const cli = (args: string[]): { status: number | null; stdout: string; stderr: string } => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
    const checked = cli(['check', '--repo', REPO, '--selection', selection, '--hooks-answered']);
    assert.ok(checked.stdout.includes('prereqs:'), checked.stdout + checked.stderr);
    assert.ok(fs.existsSync(path.join(dir, 'selection.txt')));
    for (const f of ['installed.json', 'final.json']) fs.copyFileSync(path.join(FIXTURES_DIR, 'copy-route', f), path.join(dir, f));
    const planned = cli(['plan', '--repo', REPO, '--installed', path.join(dir, 'installed.json'), '--selection', path.join(dir, 'selection.txt'), '--picked', path.join(dir, 'final.json'),
        '--scope', 'project', '--delta-out', path.join(dir, 'delta.out'), '--keep-pins']);
    assert.strictEqual(planned.status, 0, planned.stderr);
    assert.strictEqual(planned.stdout, `${RUN_HEAD} --add 'skill dotnet-realtime' --drop 'skill npm' --keep-pins\n`);
    assert.strictEqual(fs.readFileSync(path.join(dir, 'delta.out'), 'utf8'), 'add skill dotnet-realtime\ndrop skill npm\n');
    const usage = cli(['plan']);
    assert.strictEqual(usage.status, 2);
    assert.match(usage.stderr, /usage: node scripts\/apply-plan\.js/);
});

// `report`: the post-check lines of the installer's log, each body with its own pattern set.
const LOG = [
    '==> source: <plugin> (provided) @ develop 207f4c9a9c68',
    '==>   plugin moved [project]: claude-hud (user -> project)',
    '==> installed-only: dropping skill npm - named by --drop',
    '==> installed-only: dropping plugin claude-hud - named by --drop',
    '==> installed-only: dropping plugin alfred-lsp - named by --drop',
    '==> installed-only: required: skill markdown-style - required by rule markdown-docs',
    '==> installed-only: required: skill markdown - required by rule other',
    '==> installed-only: required: skill locked-one - required by rule markdown-docs',
    '==> installed-only: --drop skill markdown-style not applied - something kept requires it (named in the required line above)',
    '==> installed-only: --drop skill locked-one not applied - locked, every install carries it',
    '==>   skill removed (dropped): npm',
    '==>   narrower than this run: local row',
    "==>   claude-hud@envoydev is installed at managed scope - your organization's managed settings own it; only an admin removes or switches it",
    '==>   stamp: <root>/.claude/alfred-code.stamp @ 207f4c9a9c68',
    '==>   installed/refreshed this run - skills=37, plugins=0, hooks=19, agents=1, rules=7; keep-pins=on',
];
function reportOf(lines: string[], forBody: 'configure' | 'validate', deltaText = 'none\n', eol = '\n'): string[]
{
    const dir = sandbox();
    fs.writeFileSync(path.join(dir, 'install.log'), lines.join(eol) + eol);
    fs.writeFileSync(path.join(dir, 'delta.out'), deltaText);
    return report({ log: path.join(dir, 'install.log'), delta: path.join(dir, 'delta.out'), for: forBody });
}

test('report: validate keeps its own pattern set', () =>
{
    const configure = reportOf(LOG, 'configure');
    const validate = reportOf(LOG, 'validate');
    assert.ok(configure.includes('==>   plugin moved [project]: claude-hud (user -> project)'));
    assert.ok(configure.includes('==>   narrower than this run: local row'));
    assert.ok(configure.some((l) => l.includes('is installed at managed scope')));
    assert.ok(!validate.some((l) => l.includes('plugin moved')));
    assert.ok(configure[0]?.includes('installed/refreshed this run'), 'configure prints the refreshed line first');
    assert.ok(!validate.some((l) => l.includes('installed/refreshed')));
    assert.deepStrictEqual(validate.filter((l) => l.includes('dropping skill')), ['==> installed-only: dropping skill npm - named by --drop']);
});

test('report: validate keeps the narrower-scope and managed-scope lines of a drop', () =>
{
    const validate = reportOf(LOG, 'validate');
    assert.ok(validate.includes('==>   narrower than this run: local row'), 'a narrower row is named');
    assert.ok(validate.some((l) => l.includes('is installed at managed scope')), 'a managed row is named');
});

test('report: validate shows the overwrite of a hand-edited copy', () =>
{
    const line = '==>   overwriting a hand-edited copy: .claude/skills/npm/SKILL.md';
    assert.deepStrictEqual(reportOf(['==> other line', line], 'validate'), [line]);
    assert.deepStrictEqual(reportOf(['==> other line', line], 'configure'), [line]);
});

test('report: configure keeps the line that git shows a local instruction file', () =>
{
    const line = '==>   instructions: git shows AGENTS.md - it is yours to commit or to exclude';
    assert.deepStrictEqual(reportOf(['==> other line', line], 'configure'), [line]);
});

test('report: configure keeps the line that Cursor does not read the instruction file', () =>
{
    const line = '==>   instructions: Cursor does not read .claude/AGENTS.md - the place is the team\'s choice';
    assert.deepStrictEqual(reportOf(['==> other line', line], 'configure'), [line]);
});

test('report: a not-applied drop carries its required: reason', () =>
{
    for (const body of ['configure', 'validate'] as const)
    {
        const got = reportOf(LOG, body);
        const at = got.indexOf('==> installed-only: --drop skill markdown-style not applied - something kept requires it (named in the required line above)');
        assert.ok(at >= 0, `${body} prints the not-applied line`);
        assert.strictEqual(got[at + 1], '==> installed-only: required: skill markdown-style - required by rule markdown-docs', 'the reason follows it');
        assert.ok(!got.some((l) => l.includes('required: skill markdown ')), 'a longer name does not match: the grep -F carries a trailing space');
        const locked = got.indexOf('==> installed-only: --drop skill locked-one not applied - locked, every install carries it');
        assert.ok(locked >= 0 && !(got[locked + 1] ?? '').includes('required:'), 'a locked drop has no required: line');
    }
});

test('report: a keep-parked plugin drop is left out', () =>
{
    const delta = 'add skill x\nkept-off skill y\nkeep-parked plugin claude-hud\n';
    for (const body of ['configure', 'validate'] as const)
    {
        const got = reportOf(LOG, body, delta);
        assert.ok(!got.some((l) => l.includes('dropping plugin claude-hud')));
        assert.ok(got.some((l) => l.includes('dropping plugin alfred-lsp')), 'another plugin drop stays');
        assert.ok(got.some((l) => l.includes('dropping skill npm')));
    }
    assert.ok(reportOf(LOG, 'validate', 'drop plugin claude-hud\n').some((l) => l.includes('dropping plugin claude-hud')), 'a real drop stays');
});

test('report: CRLF log lines match', () =>
{
    for (const body of ['configure', 'validate'] as const)
    {
        const crlf = reportOf(LOG, body, 'none\n', '\r\n');
        assert.deepStrictEqual(crlf, reportOf(LOG, body));
        assert.ok(crlf.length > 0 && crlf.every((l) => !l.includes('\r')), 'no carriage return survives');
    }
});

test('report: a missing log or delta throws', () =>
{
    const dir = sandbox();
    assert.throws(() => report({ log: path.join(dir, 'no.log'), delta: path.join(dir, 'no.delta'), for: 'validate' }), /cannot read log/);
    fs.writeFileSync(path.join(dir, 'a.log'), '');
    assert.throws(() => report({ log: path.join(dir, 'a.log'), delta: path.join(dir, 'no.delta'), for: 'validate' }), /cannot read delta/);
});

test('report: parseArgs and the command', () =>
{
    assert.deepStrictEqual(parseArgs(['report', '--for', 'validate', '--log', 'l', '--delta', 'd']), { mode: 'report', for: 'validate', log: 'l', delta: 'd' });
    for (const bad of [['report'], ['report', '--for', 'status', '--log', 'l', '--delta', 'd'], ['report', '--for', 'configure', '--log', 'l'], ['report', '--for', 'configure', '--log', 'l', '--delta', 'd', '--x', 'y']])
        assert.strictEqual(typeof parseArgs(bad), 'string', JSON.stringify(bad));
    const dir = sandbox();
    fs.writeFileSync(path.join(dir, 'install.log'), LOG.join('\r\n'));
    fs.writeFileSync(path.join(dir, 'delta.out'), 'none\n');
    const got = spawnSync(process.execPath, [SCRIPT, 'report', '--for', 'configure', '--log', path.join(dir, 'install.log'), '--delta', path.join(dir, 'delta.out')], { encoding: 'utf8' });
    assert.strictEqual(got.status, 0, got.stderr);
    assert.ok(got.stdout.startsWith('==>   installed/refreshed this run'), got.stdout);
    assert.ok(!got.stdout.includes('\r'));
    const bad = spawnSync(process.execPath, [SCRIPT, 'report', '--for', 'configure', '--log', path.join(dir, 'none.log'), '--delta', path.join(dir, 'delta.out')], { encoding: 'utf8' });
    assert.strictEqual(bad.status, 1);
    assert.match(bad.stderr, /apply-plan: cannot read log/);
});

test('report: a real installer log', () =>
{
    // The installer runs on the copy-route fixture: its stub `claude` and no-op npm, uvx and curl first on PATH, HOME and the account inside the sandbox.
    const dir = sandbox();
    const fixture = buildFixture('copy-route', dir);
    const ran = spawnSync(process.execPath, [path.join(REPO, 'scripts', 'install', 'alfred-code.js'), 'update', '--source', fixture.pluginRoot, '--scope', 'project', '--installed-only', '--drop', 'skill npm', '--keep-pins'],
        { cwd: fixture.root, env: { ...fixtureEnv(dir), ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false', ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false' }, encoding: 'utf8' });
    assert.strictEqual(ran.status, 0, ran.stderr + ran.stdout);
    fs.writeFileSync(path.join(dir, 'install.log'), ran.stdout + ran.stderr);
    fs.writeFileSync(path.join(dir, 'delta.out'), 'drop skill npm\n');
    const configure = report({ log: path.join(dir, 'install.log'), delta: path.join(dir, 'delta.out'), for: 'configure' });
    const validate = report({ log: path.join(dir, 'install.log'), delta: path.join(dir, 'delta.out'), for: 'validate' });
    assert.ok(/^==>\s+installed\/refreshed this run - skills=\d+/.test(configure[0] ?? ''), `configure opens with the refreshed line: ${configure.join('|')}`);
    for (const got of [configure, validate])
    {
        assert.ok(got.some((l) => /installed-only: dropping skill npm\b/.test(l)), `the drop is named: ${got.join('|')}`);
        assert.ok(got.some((l) => /removed \(dropped\): npm$/.test(l)), 'the removal is named');
    }
    assert.ok(!validate.some((l) => l.includes('installed/refreshed')));
});

// D3 lift, Task 3: `final` writes validate's final selection from the read-back and the accepted rows.
const INSTALLED = {
    skills: ['npm', 'markdown'], agents: ['wpf-implementer'], rules: ['wpf-style'], mcps: [], hooks: ['guard-secret-value'],
    plugins: [{ name: 'claude-hud', scope: 'user' }, { name: 'csharp-lsp', scope: 'project' }],
    plugins_disabled: ['docs-kit'], parked_plugins: ['security-kit'], left_out: ['skill denied-one'], scopes: { 'claude-hud': 'global' },
};
function finalSetup(accepted: string, installed: unknown = INSTALLED): { dir: string; installed: string; accepted: string; out: string }
{
    const dir = sandbox();
    fs.writeFileSync(path.join(dir, 'installed.json'), JSON.stringify(installed));
    fs.writeFileSync(path.join(dir, 'accepted.txt'), accepted);
    return { dir, installed: path.join(dir, 'installed.json'), accepted: path.join(dir, 'accepted.txt'), out: path.join(dir, 'final.json') };
}
const finalOf = (f: ReturnType<typeof finalSetup>): { notes: string[]; json: Record<string, unknown> } =>
{
    const notes = final({ installed: f.installed, accepted: f.accepted, out: f.out }).notes;
    return { notes, json: JSON.parse(fs.readFileSync(f.out, 'utf8')) as Record<string, unknown> };
};

test('final: an add and a remove change the installed set, the rest stays as the read-back has it', () =>
{
    const got = finalOf(finalSetup('+ skill dotnet-realtime\n- skill npm\n+ agent aspnet-verifier\n- rule wpf-style\n+ hook guard-ungated-commit\n'));
    assert.deepStrictEqual(got.json.skills, ['markdown', 'dotnet-realtime']);
    assert.deepStrictEqual(got.json.agents, ['wpf-implementer', 'aspnet-verifier']);
    assert.deepStrictEqual(got.json.rules, []);
    assert.deepStrictEqual(got.json.hooks, ['guard-secret-value', 'guard-ungated-commit']);
    assert.deepStrictEqual(got.json.mcps, []);
    assert.deepStrictEqual(got.notes, []);
});

test('final: an add already installed adds no duplicate; a remove of an absent item is no error and is named', () =>
{
    const got = finalOf(finalSetup('+ skill npm\n- skill not-here\n'));
    assert.deepStrictEqual(got.json.skills, ['npm', 'markdown']);
    assert.deepStrictEqual(got.notes, ['skipped: + skill npm - already installed', 'skipped: - skill not-here - not installed']);
});

test('final: a plugin is added at the scope its line names, and a kept one keeps its read-back scope', () =>
{
    const got = finalOf(finalSetup('+ plugin typescript-lsp global\n- plugin csharp-lsp\n'));
    assert.deepStrictEqual(got.json.plugins, [{ name: 'claude-hud', scope: 'user' }, { name: 'typescript-lsp', scope: 'global' }]);
    const dup = finalOf(finalSetup('+ plugin claude-hud project\n'));
    assert.deepStrictEqual(dup.json.plugins, INSTALLED.plugins, 'an installed plugin keeps its scope');
});

test('final: a plugin added with no scope is accepted and written as a bare name', () =>
{
    const got = finalOf(finalSetup('+ plugin csharp-lsp\n+ plugin typescript-lsp project\n', { skills: [], plugins: [{ name: 'claude-hud', scope: 'user' }] }));
    assert.deepStrictEqual(got.json.plugins, [{ name: 'claude-hud', scope: 'user' }, 'csharp-lsp', { name: 'typescript-lsp', scope: 'project' }]);
    assert.deepStrictEqual(got.notes, []);
});

test('final: plugins_disabled, left_out and parked_plugins are copied unchanged; a disabled plugin stays out of plugins', () =>
{
    const got = finalOf(finalSetup('+ skill a\n'));
    assert.deepStrictEqual(got.json.plugins_disabled, ['docs-kit']);
    assert.deepStrictEqual(got.json.parked_plugins, ['security-kit']);
    assert.deepStrictEqual(got.json.left_out, ['skill denied-one']);
    assert.ok(!(got.json.plugins as { name: string }[]).some((p) => p.name === 'docs-kit'));
});

test('final: an installed plugin given as a bare name stays a bare name; a blank line and a # line are skipped', () =>
{
    const got = finalOf(finalSetup('# note\n\n- plugin b\n', { skills: [], plugins: ['a', 'b'] }));
    assert.deepStrictEqual(got.json.plugins, ['a']);
});

test('final: an unknown category or a malformed line exits 2 naming the line, and writes nothing', () =>
{
    for (const bad of ['* skill a', 'skill a', '+ widget a', '+ skill', '+ plugin typescript-lsp global extra', '- skill a b', '+ skill a extra', '- plugin csharp-lsp project'])
    {
        const f = finalSetup(`+ skill ok\n${bad}\n`);
        const got = spawnSync(process.execPath, [SCRIPT, 'final', '--installed', f.installed, '--accepted', f.accepted, '--out', f.out], { encoding: 'utf8' });
        assert.strictEqual(got.status, 2, `${bad}: ${got.stderr}`);
        assert.ok(got.stderr.includes(bad), `${bad} named in: ${got.stderr}`);
        assert.ok(!fs.existsSync(f.out), `${bad}: nothing written`);
    }
});

test('final: the output is what check --selection reads', () =>
{
    const f = finalSetup('+ skill dotnet-realtime\n- skill npm\n', JSON.parse(fs.readFileSync(path.join(FIXTURES_DIR, 'copy-route', 'installed.json'), 'utf8')));
    finalOf(f);
    const checked = check({ repo: REPO, selection: f.out, hooksAnswered: true, detected: ALL_BINS });
    assert.ok(checked.report.includes('prereqs:'), checked.report);
    assert.ok(fs.readFileSync(checked.selectionTxt, 'utf8').includes('skill dotnet-realtime'));
    assert.ok(!fs.readFileSync(checked.selectionTxt, 'utf8').split('\n').includes('skill npm'));
});

test('parseArgs: final takes --installed, --accepted and --out, and nothing else', () =>
{
    assert.deepStrictEqual(parseArgs(['final', '--installed', 'i', '--accepted', 'a', '--out', 'o']), { mode: 'final', installed: 'i', accepted: 'a', out: 'o' });
    for (const bad of [['final'], ['final', '--installed', 'i', '--accepted', 'a'], ['final', '--installed', 'i', '--accepted', 'a', '--out', 'o', '--repo', 'r']])
        assert.strictEqual(typeof parseArgs(bad), 'string', JSON.stringify(bad));
});

test('apply-plan.js final: runs as a command and prints the skipped notes', () =>
{
    const f = finalSetup('- skill gone\n+ skill fresh\n');
    const got = spawnSync(process.execPath, [SCRIPT, 'final', '--installed', f.installed, '--accepted', f.accepted, '--out', f.out], { encoding: 'utf8' });
    assert.strictEqual(got.status, 0, got.stderr);
    assert.strictEqual(got.stdout, `skipped: - skill gone - not installed\nfinal: +1 -0 -> ${f.out}\n`);
    const absent = spawnSync(process.execPath, [SCRIPT, 'final', '--installed', path.join(f.dir, 'nope.json'), '--accepted', f.accepted, '--out', f.out], { encoding: 'utf8' });
    assert.strictEqual(absent.status, 1);
    assert.match(absent.stderr, /cannot read installed/);
});

test('apply-plan.js final: a run that accepted nothing writes no accepted file, and the final selection is the read-back as it is', () =>
{
    const f = finalSetup('');
    fs.rmSync(f.accepted);
    const got = spawnSync(process.execPath, [SCRIPT, 'final', '--installed', f.installed, '--accepted', f.accepted, '--out', f.out], { encoding: 'utf8' });
    assert.strictEqual(got.status, 0, got.stderr);
    assert.strictEqual(got.stdout, `final: +0 -0 -> ${f.out}\n`);
    assert.deepStrictEqual((JSON.parse(fs.readFileSync(f.out, 'utf8')) as { skills: string[] }).skills, INSTALLED.skills);
    const other = spawnSync(process.execPath, [SCRIPT, 'final', '--installed', f.installed, '--accepted', f.dir, '--out', f.out], { encoding: 'utf8' });
    assert.strictEqual(other.status, 1, 'an accepted path that is no file still fails');
    assert.match(other.stderr, /cannot read accepted/);
});

// --- check --grouped: the closed selection by category, each closure add marked with its reason.

// A small graph: rule r1 needs skill s2 and agent a1; a1 needs skill s3 and plugin p1; s1 and s4 need nothing.
function groupedGraph(): { dir: string; graph: string }
{
    const dir = sandbox();
    const node = { skills: [], agents: [], mcps: [], plugins: [] };
    const graph = {
        rules: { r1: { ...node, skills: ['s2'], agents: ['a1'] }, shared: { ...node, skills: ['shared'] } },
        agents: { a1: { ...node, skills: ['s3'], plugins: ['p1'] } },
        skills: { s1: { mcps: [], plugins: [] }, s2: { mcps: [], plugins: [] }, s3: { mcps: [], plugins: [] }, s4: { mcps: [], plugins: [] }, shared: { mcps: [], plugins: [] } },
        catalog: { mcps: [], plugins: ['p1'], hooks: [] },
    };
    fs.writeFileSync(path.join(dir, 'graph.json'), JSON.stringify(graph));
    return { dir, graph: path.join(dir, 'graph.json') };
}
const groupedCheck = (picks: Record<string, string[]>, grouped: boolean): { report: string; dir: string } =>
{
    const { dir, graph } = groupedGraph();
    fs.writeFileSync(path.join(dir, 'raw.json'), JSON.stringify(picks));
    return { report: check({ repo: REPO, selection: path.join(dir, 'raw.json'), hooksAnswered: true, graph, detected: ALL_BINS, ...(grouped ? { grouped: true } : {}) }).report, dir };
};
const groupedLinesOf = (report: string): string[] => report.split('\n').filter((l) => l.startsWith('selection '));

test('check --grouped: closure adds are marked (added: <reason>), a pick is not, each category is one line', () =>
{
    const { report } = groupedCheck({ rules: ['r1'], skills: ['s1'] }, true);
    const lines = groupedLinesOf(report);
    const skills = lines.find((l) => l.startsWith('selection skills ')) ?? '';
    assert.match(skills, /\bs1(,|$)/, 'a pick stays bare');
    assert.ok(skills.includes('s2 (added: required by rule r1)'), skills);
    assert.ok(skills.includes('s3 (added: required by agent a1)'), skills);
    assert.ok(!skills.includes('s4'), 'an item nobody picked stays out');
    assert.ok((lines.find((l) => l.startsWith('selection agents ')) ?? '').includes('a1 (added: required by rule r1)'));
    assert.ok((lines.find((l) => l.startsWith('selection plugins ')) ?? '').includes('p1 (added: required by agent a1)'));
    assert.ok((lines.find((l) => l.startsWith('selection rules ')) ?? '').includes('r1'));
    assert.strictEqual(new Set(lines.map((l) => l.split(' ')[1])).size, lines.length, 'one line per category');
    assert.ok(!lines.some((l) => l.startsWith('selection mcps ')), 'an empty category prints no line');
});

test('check --grouped: the count in each line is the number of items, and the lines come after every existing line', () =>
{
    const { report } = groupedCheck({ rules: ['r1'], skills: ['s1'] }, true);
    for (const line of groupedLinesOf(report))
    {
        const [, count, names] = /^selection \w+ \((\d+)\): (.*)$/.exec(line) ?? [];
        assert.strictEqual(Number(count), (names ?? '').split(/, (?![^(]*\))/).length, line);
    }
    const all = report.split('\n');
    const firstGrouped = all.findIndex((l) => l.startsWith('selection '));
    assert.ok(firstGrouped > 0 && all.slice(firstGrouped).every((l) => l.startsWith('selection ')), 'the grouped block is last');
    assert.ok(all.slice(0, firstGrouped).some((l) => l.startsWith('required: ') || l.startsWith('prereqs:')), 'the existing lines come first');
});

test('check --grouped: a selection with no closure add marks nothing from the graph', () =>
{
    const { report } = groupedCheck({ skills: ['s1', 's4'] }, true);
    const skills = groupedLinesOf(report).find((l) => l.startsWith('selection skills ')) ?? '';
    assert.ok(skills.includes('s1') && skills.includes('s4'), skills);
    assert.ok(!skills.includes('s2') && !skills.includes('s3'), skills);
    assert.ok(!/\(added: required by/.test(skills), skills);
});

test('check --grouped: a drop that something kept requires returns, named with the reason the check prints', () =>
{
    // s2 was dropped from the picks, but the kept rule r1 requires it: the check re-adds it and says why.
    const { report } = groupedCheck({ rules: ['r1'], skills: ['s1'] }, true);
    const requiredLine = report.split('\n').find((l) => l.startsWith('required: skill s2 - ')) ?? '';
    assert.strictEqual(requiredLine, 'required: skill s2 - required by rule r1');
    assert.ok((groupedLinesOf(report).find((l) => l.startsWith('selection skills ')) ?? '').includes('s2 (added: required by rule r1)'));
});

test('check: without --grouped the report has no grouped line, and the grouped report only adds lines to it', () =>
{
    const plain = groupedCheck({ rules: ['r1'], skills: ['s1'] }, false).report;
    const grouped = groupedCheck({ rules: ['r1'], skills: ['s1'] }, true).report;
    assert.deepStrictEqual(groupedLinesOf(plain), []);
    assert.ok(grouped.startsWith(plain), 'every earlier line is the same');
});

test('parseArgs: --grouped is a flag of check only', () =>
{
    assert.deepStrictEqual(parseArgs(['check', '--repo', 'r', '--selection', 's', '--grouped']), { mode: 'check', repo: 'r', selection: 's', hooksAnswered: false, grouped: true });
    for (const bad of [['plan', '--repo', 'r', '--grouped'], ['final', '--installed', 'i', '--accepted', 'a', '--out', 'o', '--grouped'], ['report', '--for', 'configure', '--log', 'l', '--delta', 'd', '--grouped']])
        assert.strictEqual(typeof parseArgs(bad), 'string', JSON.stringify(bad));
});

test('apply-plan.js check --grouped: runs as a command and prints the grouped lines last', () =>
{
    const { dir, graph } = groupedGraph();
    fs.writeFileSync(path.join(dir, 'raw.json'), JSON.stringify({ rules: ['r1'] }));
    const got = spawnSync(process.execPath, [SCRIPT, 'check', '--repo', REPO, '--selection', path.join(dir, 'raw.json'), '--graph', graph, '--grouped'], { encoding: 'utf8' });
    const lines = got.stdout.trimEnd().split('\n');
    assert.ok(lines[lines.length - 1]?.startsWith('selection '), got.stdout + got.stderr);
    assert.ok(got.stdout.includes('selection skills ('), got.stdout);
});

test('check --grouped: a pick that shares its name with a closure add in another category stays bare', () =>
{
    // Rule `shared` requires skill `shared`: the skill is an add, the rule is a pick - reasons are keyed by bare name.
    const lines = groupedLinesOf(groupedCheck({ rules: ['shared'] }, true).report);
    const line = (category: string): string => lines.find((l) => l.startsWith(`selection ${category} `)) ?? '';
    assert.match(line('rules'), /\bshared(,|$)/);
    assert.ok(!line('rules').includes('shared (added'), line('rules'));
    assert.ok(line('skills').includes('shared (added: required by rule shared)'), line('skills'));
    // The same name picked in both categories: neither is an add.
    const both = groupedLinesOf(groupedCheck({ rules: ['shared'], skills: ['shared'] }, true).report);
    assert.ok(!both.some((l) => l.includes('shared (added')), both.join('\n'));
});
