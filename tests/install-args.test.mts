// THE FLAG SURFACE OF THE NODE SEED: every flag in both spellings (`--flag value` and `--flag=value`), the enums
// lower-cased, and every refusal made before anything is written - a typo that reaches settings.json is a bad value a
// later run reads back as a deliberate choice.
import test from 'node:test';
import assert from 'node:assert';

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { parseArgs } from '../scripts/install/args.mts';
import { FLAG_LIST } from '../scripts/install/args-constants.mts';
import type { ParsedArgs } from '../scripts/install/args-types.mts';
import { main } from '../scripts/install/alfred-code-command.mts';

const ROOT = path.resolve(import.meta.dirname, '..');
const TMP_ENTRY = fs.mkdtempSync(path.join(os.tmpdir(), 'install-entry-'));
test.after(() => fs.rmSync(TMP_ENTRY, { recursive: true, force: true }));

const ok = (argv: string[]): ParsedArgs => parseArgs(argv);
const fails = (argv: string[], pattern: RegExp, message = `${JSON.stringify(argv)} was accepted`): void =>
{
    assert.throws(() => parseArgs(argv), (err: unknown) =>
    {
        assert.ok(err instanceof Error, `${JSON.stringify(argv)} threw a non-Error`);
        assert.match(err.message, pattern, `wrong refusal for ${JSON.stringify(argv)}: ${err.message}`);
        return true;
    }, message);
};
// parseArgs takes no environment: a variable reaches it only through process.env, set here for the call and put back.
const withAmbient = <Value,>(vars: Record<string, string>, read: () => Value): Value =>
{
    const before = Object.keys(vars).map((key): [string, string | undefined] => [key, process.env[key]]);
    Object.assign(process.env, vars);
    try { return read(); }
    finally
    {
        for (const [key, value] of before)
        {
            if (value === undefined) delete process.env[key];
            else process.env[key] = value;
        }
    }
};

test('install-args: the action is positional and REQUIRED - there is no default install', () =>
{
    assert.strictEqual(ok(['install']).action, 'install');
    assert.strictEqual(ok(['update']).action, 'update');
    fails([], /action/i);
    fails(['provision'], /install.*update|action/i);
});

test('install-args: both spellings of every valued flag mean the same thing', () =>
{
    const cases: [string, string, keyof ParsedArgs][] = [
        ['--scope', 'local', 'scope'],
        ['--docs-versioning', 'local', 'docsVersioning'],
        ['--selection', '/tmp/sel.txt', 'selection'],
        ['--source', '/tmp/src', 'source'],
        ['--agents', 'claude,cursor', 'agents'],
    ];
    for (const [flag, value, key] of cases)
    {
        const spaced = ok(['install', flag, value])[key];
        const equals = ok(['install', `${flag}=${value}`])[key];
        assert.strictEqual(spaced, equals, `${flag} disagrees between its two spellings`);
        assert.strictEqual(spaced, value, `${flag} did not land in '${key}'`);
    }
});

test('install-args: a valued flag given LAST with no value is refused, not read as empty', () =>
{
    for (const flag of ['--scope',
        '--docs-versioning', '--selection', '--source', '--agents'])
        fails(['install', flag], new RegExp(`${flag}.*needs a value`));
});

test('install-args: the boolean flags take no value', () =>
{
    const p = ok(['install', '--forge-cli', '--keep-pins', '--installed-only', '--print-plan', '--skills-only']);
    assert.strictEqual(p.forgeCli, true);
    assert.strictEqual(p.keepPins, true);
    assert.strictEqual(p.installedOnly, true);
    assert.strictEqual(p.printPlan, true);
    assert.strictEqual(p.skillsOnly, true);
});

// fn-11 (E-batch): the old spelling reads as --forge-cli with a note - a walk copied before the rename still passes it.
test('install-args: --forge-cli installs the CLI of whichever forge the origin is; --github-cli is its old spelling', () =>
{
    assert.strictEqual(ok(['install', '--github-cli']).forgeCli, true);
    assert.strictEqual(ok(['install']).forgeCli, false);
});

test('install-args: an unknown argument is refused and the message NAMES the flags', () =>
{
    fails(['install', '--oops'], /unknown argument '--oops'/);
    fails(['install', '--oops'], /--docs-versioning/);   // the message lists what IS accepted
});

test('install-args: the enums are lower-cased, so PowerShell casing works on both seeds', () =>
{
    assert.strictEqual(ok(['install', '--scope', 'Local']).scope, 'local');
    assert.strictEqual(ok(['install', '--docs-versioning', 'Git']).docsVersioning, 'git');
});

// The --space profile flag is gone (the user's ruling of 2026-10-23): the account is the one CLAUDE_CONFIG_DIR names, so
// either spelling of the flag is an unknown argument.
test('install-args: --space is refused as unknown', () =>
{
    fails(['install', '--space', 'work'], /unknown argument '--space'/);
    fails(['install', '--space=work'], /unknown argument '--space=work'/);
    assert.ok(!('space' in ok(['install'])), 'no space key is parsed');
});

test('install-args: every enum refuses a value outside its set', () =>
{
    fails(['install', '--scope', 'repo'], /--scope must be 'project', 'user' or 'local'/);
    fails(['install', '--docs-versioning', 'svn'], /--docs-versioning must be 'git' or 'local'/);
});

test('install-args: the defaults are nothing decided - scope included (I3)', () =>
{
    const p = ok(['install']);
    // I3 (R47): '' means 'not given' here too - alfred-code-command.mts resolves it (project on a plain
    // install, the stamp's own scope on an update with no stamp line) once it can read the stamp.
    // Collapsing to 'project' in args.mts is the bug this fixes: a later update on a user/local
    // install would silently fall back to project scope.
    assert.strictEqual(p.scope, '');
    // '' means 'not given' - a later rule decides, and that is NOT the same as a default
    assert.strictEqual(p.docsVersioning, '');
    assert.deepStrictEqual(p.ignored, [], 'nothing was ignored');
    for (const key of ['memoryLevel', 'playwrightBrowsers', 'playwrightEnabled']) assert.ok(!(key in p), `${key} is still parsed`);
});

// A-M4 (final review A): a generic ambient SCOPE is another tool's variable - read as this installer's
// scope, a `SCOPE=user` in the launching shell made a project run account-wide. Only the flag counts.
test('install-args: the scope comes from --scope alone - an ambient SCOPE is never read (A-M4)', () =>
{
    assert.strictEqual(withAmbient({ SCOPE: 'user' }, () => ok(['install'])).scope, '');
    assert.strictEqual(withAmbient({ SCOPE: 'global' }, () => ok(['install'])).scope, '');
    assert.strictEqual(withAmbient({ SCOPE: 'user' }, () => ok(['install', '--scope', 'project'])).scope, 'project');
});

test("install-args: 'global' is accepted as an alias of 'user' - a 1.x command body still passes it", () =>
{
    assert.strictEqual(ok(['install', '--scope', 'global']).scope, 'user');
    assert.strictEqual(ok(['install', '--scope', 'GLOBAL']).scope, 'user');
});

// 2.10.1 took the servers out (the user's ruling of 2026-10-24), and with them the flags that configured them. A session
// started before the update still runs the older command body against this snapshot, so each is ACCEPTED with its value,
// in either spelling, and ignored - one line each, which the installer logs - never refused, never read as the action.
test('install-args: the server flags 2.10.1 retired are accepted with their value and ignored, one line each', () =>
{
    for (const flag of ['--memory-level', '--browsers', '--browser-enabled', '--playwright-browsers', '--playwright-enabled'])
    {
        const line = new RegExp(`^${flag} ignored - the (memory|browser) servers? left the stack in 2\\.10\\.1$`);
        for (const argv of [['update', flag, 'project'], ['update', `${flag}=chrome,firefox`], [flag, 'all', 'update']])
        {
            const p = ok(argv);
            assert.strictEqual(p.action, 'update', `${argv.join(' ')}: the value was read as the action`);
            assert.strictEqual(p.ignored.length, 1, argv.join(' '));
            assert.match(p.ignored[0] ?? '', line);
        }
        assert.strictEqual(ok(['update', flag]).ignored.length, 1, `${flag} given last with no value is still only ignored`);
        assert.ok(!FLAG_LIST.includes(flag), `the usage still lists ${flag}`);
    }
    assert.deepStrictEqual(ok(['install', '--browsers', 'chrome', '--memory-level', 'global']).ignored.length, 2, 'one line per flag');
});

// ------------------------------------------------------------------ the entry point

// The entry is driven in-process with captured streams - an execFileSync per case would add seconds
// to a file that runs in milliseconds - so it is SANDBOXED BY ITS CWD. `main` takes the project
// root from `io.cwd`'s git root, and this suite runs inside the stack's own checkout: a case that
// reaches the layers with the default cwd installs the whole stack into THIS repo, over the
// developer's own `.claude/` (measured 2026-09-22 - it wrote a settings.json env pointing at
// /nonexistent-home and turned two hook cases red). A temp cwd outside any repo makes that
// impossible for every case in this file, including the ones added next.
const ENTRY_CWD = fs.mkdtempSync(path.join(TMP_ENTRY, 'cwd-'));
function run(argv: string[], env: Record<string, string> = {}): { code: number; out: string; err: string }
{
    let out = '';
    let err = '';
    const code = main(argv, { HOME: '/nonexistent-home', CLAUDE_CONFIG_DIR: path.join(ENTRY_CWD, '.acct'), ...env },
        { out: (s: string) => { out += s; }, err: (s: string) => { err += s; }, cwd: ENTRY_CWD });
    return { code, out, err };
}

test('install-entry: a bad flag prints the usage and exits 1 - nothing is resolved first', () =>
{
    const r = run(['install', '--scope', 'repo']);
    assert.strictEqual(r.code, 1);
    assert.match(r.err, /--scope must be 'project', 'user' or 'local'/);
    assert.match(r.err, /Usage:/, 'the refusal printed no usage');
    assert.strictEqual(r.out, '', 'a refused run still resolved a source');
});

test('install-entry: --print-plan prints the six resolved lists and exits 0, writing nothing', () =>
{
    const r = run(['install', '--source', ROOT, '--print-plan', '--memory-level', 'project']);
    assert.strictEqual(r.code, 0, `--print-plan failed: ${r.err}`);
    assert.match(r.out, /source: .*\(provided\)/);
    for (const list of ['skills', 'plugins', 'agents', 'rules', 'hooks'])
        assert.match(r.out, new RegExp(`^plan ${list}: \\S`, 'm'), `the plan named no ${list}`);
    // The stack ships no MCP server since 2.10.1: the line stays, so a reader of the six lists still finds it, empty.
    assert.match(r.out, /^plan mcps:$/m);
    assert.match(r.out, /--memory-level ignored - the memory server left the stack in 2\.10\.1/, 'the ignored flag was not said');
});

test('install-entry: --print-plan resolves NO runtime versions - a dry run makes no network call', () =>
{
    const r = run(['install', '--source', ROOT, '--print-plan']);
    assert.ok(!/resolving latest|pinned /.test(r.out), `a dry run went to the network: ${r.out.slice(0, 200)}`);
});

test('install-entry: the project root comes from io.cwd, never from the process', () =>
{
    // The sandbox above is only real if `main` actually anchors there. --installed-only names the
    // directory it looked in, so one refusal proves the whole file cannot reach this repo: with the
    // process cwd it would find the stack's own .claude and run a real update over it.
    const r = run(['update', '--source', ROOT, '--installed-only']);
    assert.strictEqual(r.code, 1);
    assert.match(r.err, /found nothing installed under/);
    assert.ok(r.err.includes(ENTRY_CWD), `looked somewhere else: ${r.err}`);
});

// R95 (Task 18b fix round 1): a git worktree whose own `.claude` holds no install record shares its main
// checkout's install. A run here would write a second install into the worktree, or - for an update -
// find nothing and name setup, which named update back (the loop the review measured). Every action
// stops before anything is resolved or written, naming the checkout to run from.
test('install-entry: in a worktree of an installed checkout every action stops, naming the main checkout, and writes nothing (R95)', () =>
{
    const checkout = fs.mkdtempSync(path.join(TMP_ENTRY, 'wt-main-'));
    const git = (...a: string[]) => execFileSync('git', ['-C', checkout, ...a], { stdio: 'ignore', env: { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' } });
    git('init', '-q');
    fs.writeFileSync(path.join(checkout, 'README.md'), 'x\n');
    git('add', 'README.md');
    git('commit', '-q', '-m', 'init');
    fs.mkdirSync(path.join(checkout, '.claude'), { recursive: true });
    fs.writeFileSync(path.join(checkout, '.claude', 'alfred-code.stamp'), 'version: 2.0.0\nscope: project\n');
    const wt = path.join(TMP_ENTRY, `wt-${path.basename(checkout)}`);
    git('worktree', 'add', '-q', wt);
    const checkoutBefore = fs.readdirSync(path.join(checkout, '.claude')).sort();
    for (const argv of [['install'], ['update'], ['update', '--installed-only'], ['update', '--installed-only', '--print-plan']])
    {
        let out = '';
        let err = '';
        const code = main([...argv, '--source', ROOT], { HOME: '/nonexistent-home', CLAUDE_CONFIG_DIR: path.join(wt, '..', 'wt-acct') },
            { out: (x: string) => { out += x; }, err: (x: string) => { err += x; }, cwd: wt });
        assert.strictEqual(code, 1, `${argv.join(' ')}: ${out.slice(-300)}`);
        assert.match(err, /^error: this is a git worktree of .+, which holds the install - run the installer from there$/m, `${argv.join(' ')}: ${err}`);
        // git names the checkout in the file system's own letter case, which a temp root can spell differently
        assert.ok([checkout, fs.realpathSync(checkout), fs.realpathSync.native(checkout)].some((p) => err.includes(p)), err);
        assert.ok(!/found nothing installed/.test(err), 'never the setup-naming refusal');
        assert.ok(!fs.existsSync(path.join(wt, '.claude')), `${argv.join(' ')}: wrote into the worktree`);
        assert.deepStrictEqual(fs.readdirSync(path.join(checkout, '.claude')).sort(), checkoutBefore, `${argv.join(' ')}: wrote into the main checkout`);
        assert.ok(!/^action: /m.test(out), 'no run started');
    }
});

test('install-entry: a --source that is not the stack fails before any layer is reached', () =>
{
    const r = run(['install', '--source', path.join(TMP_ENTRY, 'nope')]);
    assert.strictEqual(r.code, 1);
    assert.match(r.out, /not an alfred-code checkout/);
});

// An install carrying one copied skill and nothing else, read back by a copy-route update's dry run.
function planOverSkillOnly(skill: string): string[]
{
    const repo = fs.mkdtempSync(path.join(TMP_ENTRY, `only-${skill}-`));
    fs.mkdirSync(path.join(repo, '.claude', 'skills', skill), { recursive: true });
    fs.copyFileSync(path.join(ROOT, 'stack', 'skills', skill, 'SKILL.md'), path.join(repo, '.claude', 'skills', skill, 'SKILL.md'));
    let out = '';
    let err = '';
    const copyRoute = { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false', ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false', ALFRED_CODE_MCPS_VIA_PLUGIN: 'false' };
    const code = main(['update', '--source', ROOT, '--installed-only', '--print-plan'],
        { HOME: '/nonexistent-home', CLAUDE_CONFIG_DIR: path.join(repo, '.acct'), ...copyRoute },
        { out: (s: string) => { out += s; }, err: (s: string) => { err += s; }, cwd: repo });
    assert.strictEqual(code, 0, `the update failed: ${err}`);
    const mcps = /^plan mcps:(.*)$/m.exec(out)?.[1];
    assert.ok(mcps !== undefined, `the plan printed no mcps line: ${out}`);
    return mcps.trim().split(/\s+/).filter(Boolean);
}

// 2.10.1: no server is locked, seeded or required by a skill any more, so an update plans none - on any route.
test('install-entry: an update plans no MCP server, whatever the picks', () =>
{
    assert.deepStrictEqual(planOverSkillOnly('csharp'), [], 'csharp required the documentation server until 2.10.1');
    assert.deepStrictEqual(planOverSkillOnly('markdown-style'), []);
});

// 2.0.0 cut the sentry and context7-local servers (R26, R32): their flags are refused in one line
// naming the release, in either spelling and with any value - a command body still passing one fails
// loudly before anything is written, instead of reading as a choice nothing honours.
test('install-args: --context7, --sentry-slug and --sentry-auth are refused - removed in 2.0.0', () =>
{
    const removed: [string, string][] = [['--context7', 'local'], ['--context7', 'remote'], ['--sentry-slug', 'acme/api'], ['--sentry-auth', 'oauth']];
    for (const [flag, value] of removed)
    {
        fails(['install', flag, value], new RegExp(`^${flag} was removed in 2\\.0\\.0`));
        fails(['update', `${flag}=${value}`], new RegExp(`^${flag} was removed in 2\\.0\\.0`));
        fails(['update', flag], new RegExp(`^${flag} was removed in 2\\.0\\.0`));
        assert.throws(() => parseArgs(['install', flag, value]), (err: unknown) => err instanceof Error && !err.message.includes('\n'), `${flag}: one line`);
    }
    // The environment spellings are no flags: nothing reads them, and nothing refuses them.
    const p = withAmbient({ SENTRY_SLUG: 'from-env', CONTEXT7_MODE: 'local' }, () => ok(['install']));
    for (const key of ['documentation', 'context7Given', 'sentrySlug', 'sentryAuth']) assert.ok(!(key in p), `${key} is still parsed`);
});

test('args: --add is repeatable, takes <category> <name>, and belongs to --installed-only', () =>
{
    const got = parseArgs(['update', '--installed-only', '--add', 'rule sql-conventions', '--add=skill csharp']);
    assert.deepStrictEqual(got.add, ['rule sql-conventions', 'skill csharp']);
    assert.deepStrictEqual(parseArgs(['update']).add, []);
    assert.throws(() => parseArgs(['update', '--add', 'rule sql-conventions']), /--add needs --installed-only/);
    assert.throws(() => parseArgs(['update', '--installed-only', '--add', 'sql-conventions']), /--add takes/);
    assert.throws(() => parseArgs(['update', '--installed-only', '--add', 'widget x']), /--add takes/);
});

test('args: --drop mirrors --add - repeatable, <category> <name>, only with --installed-only', () =>
{
    const got = parseArgs(['update', '--installed-only', '--drop', 'hook communication-reminder', '--drop=agent security-auditor']);
    assert.deepStrictEqual(got.drop, ['hook communication-reminder', 'agent security-auditor']);
    assert.throws(() => parseArgs(['update', '--drop', 'hook x']), /--drop needs --installed-only/);
    assert.throws(() => parseArgs(['update', '--installed-only', '--drop', 'x']), /--drop takes/);
});

test('args: --move-aside is repeatable, takes <agent|skill|rule|hook> <name>, in both spellings', () =>
{
    const got = parseArgs(['update', '--installed-only', '--move-aside', 'skill csharp', '--move-aside=agent security-auditor', '--move-aside', 'rule sql-conventions', '--move-aside', 'hook guard-x']);
    assert.deepStrictEqual(got.moveAside, ['skill csharp', 'agent security-auditor', 'rule sql-conventions', 'hook guard-x']);
    assert.deepStrictEqual(parseArgs(['update']).moveAside, []);
    assert.deepStrictEqual(parseArgs(['install', '--move-aside', 'skill csharp']).moveAside, ['skill csharp'], 'no --installed-only is needed');
    assert.throws(() => parseArgs(['update', '--move-aside', 'mcp x']), /--move-aside takes/);
    assert.throws(() => parseArgs(['update', '--move-aside', 'plugin x']), /--move-aside takes/);
    assert.throws(() => parseArgs(['update', '--move-aside', 'csharp']), /--move-aside takes/);
    assert.throws(() => parseArgs(['update', '--move-aside']), /--move-aside takes/);
    assert.throws(() => parseArgs(['update', '--move-aside=']), /--move-aside takes/);
    assert.throws(() => parseArgs(['update', '--move-aside', 'skill ../x']), /--move-aside takes/);
});

test('args: --plan-out takes a file and belongs to --print-plan', () =>
{
    assert.strictEqual(parseArgs(['update', '--installed-only', '--print-plan', '--plan-out', 'inv.json']).planOut, 'inv.json');
    assert.throws(() => parseArgs(['update', '--plan-out', 'inv.json']), /--plan-out needs --print-plan/);
});

test('args: --parent-plan takes a file - the root\'s plan-out a cascade or a walk hands a child', () =>
{
    assert.strictEqual(parseArgs(['update', '--installed-only', '--parent-plan', 'root.json']).parentPlan, 'root.json');
    assert.strictEqual(parseArgs(['install']).parentPlan, '');
    assert.throws(() => parseArgs(['update', '--parent-plan']), /--parent-plan/);
    assert.match(FLAG_LIST, /--parent-plan/);
});

// The answer to update's hand-set docs-root ask (the user's answers of 2026-10-20): a move, naming the team's own entries
// to leave where they are - no keep, since every docs file of the stack's belongs under the data root.
test('install-args: --docs-root-leave names top-level entries and belongs to --docs-root-move move; keep is gone', () =>
{
    assert.deepStrictEqual(ok(['update', '--docs-root-move', 'move', '--docs-root-leave', 'architecture/, decisions']).docsRootLeave, ['architecture', 'decisions']);
    assert.deepStrictEqual(ok(['update']).docsRootLeave, []);
    fails(['update', '--docs-root-move', 'keep'], /--docs-root-move must be 'move'/);
    fails(['update', '--docs-root-leave', 'architecture'], /--docs-root-leave needs --docs-root-move move/);
    fails(['update', '--docs-root-move', 'move', '--docs-root-leave', '../x'], /--docs-root-leave names top-level entries/);
    fails(['update', '--docs-root-move', 'move', '--docs-root-leave', 'a/b'], /--docs-root-leave names top-level entries/);
});

// T4: configure and validate take their inventory from this dry run, so it names what the plan
// answered and writes the walk's --installed JSON - and nothing else.
test('install-entry: --print-plan --plan-out writes the inventory JSON and names what was answered', () =>
{
    const inv = path.join(ENTRY_CWD, 'installed.json');
    const r = run(['install', '--source', ROOT, '--print-plan', '--plan-out', inv], { PATH: '/nonexistent-bin' });
    assert.strictEqual(r.code, 0, `--plan-out failed: ${r.err}`);
    assert.match(r.out, /^plan answered: hooks=yes agents=yes$/m);
    const got = JSON.parse(fs.readFileSync(inv, 'utf8'));
    for (const k of ['rules', 'agents', 'skills', 'hooks', 'mcps', 'plugins', 'plugins_disabled']) assert.ok(Array.isArray(got[k]), k);
    assert.deepStrictEqual(got.mcps, [], 'no server is in the inventory');
    assert.ok(!fs.existsSync(path.join(ENTRY_CWD, '.claude')), 'the dry run wrote into the project');
});


// 2.2.0 (the user's ruling of 2026-10-06): each optional item - an LSP, claude-hud - takes its own scope, global (every
// project on the account) or project (this one); the core follows --scope and takes none. A retired server's own scope
// (a browser engine, a desktop or mobile server, until 2.10.1) is ignored with a line - an older walk still passes it.
test('install-args: --scope-of gives an optional item its own scope; the required ones take none', () =>
{
    assert.deepStrictEqual(ok(['install']).scopeOf, {}, 'no choice made: the run decides');
    const a = ok(['install', '--scope-of', 'claude-hud=global', '--scope-of=csharp-lsp=project', '--scope-of', 'TypeScript-LSP=User']);
    assert.deepStrictEqual(a.scopeOf, { 'claude-hud': 'user', 'csharp-lsp': 'project', 'typescript-lsp': 'user' }, 'global and user are one, the spelling is case-free');
    for (const item of ['alfred-code', 'superpowers'])
        fails(['install', '--scope-of', `${item}=global`], /--scope-of: '.*' has no scope of its own - one of typescript-lsp, csharp-lsp, claude-hud; the core follows --scope/);
    const c = ok(['install', '--scope-of', 'claude-hud=local']);
    assert.deepStrictEqual(c.scopeOf, { 'claude-hud': 'local' }, 'local is a scope of its own');
    for (const item of ['browser', 'chrome-control', 'webkit-control', 'windows-control', 'macos-control', 'mobile-control', 'alfred-navigation', 'alfred-memory', 'alfred-documentation'])
    {
        const p = ok(['update', '--scope-of', `${item}=global`]);
        assert.deepStrictEqual(p.scopeOf, {}, `${item}: a retired server took a scope`);
        assert.deepStrictEqual(p.ignored, [`--scope-of ${item} ignored - the server left the stack in 2.10.1`], item);
    }
    // managed is the admin's - no run installs there, so it is no answer.
    for (const bad of ['claude-hud', 'claude-hud=managed', 'claude-hud=', '=project'])
        fails(['install', '--scope-of', bad], /--scope-of takes '<item>=<global\|project\|local>'/);
    fails(['install', '--scope-of'], /--scope-of takes/);
    assert.ok(FLAG_LIST.includes('--scope-of'));
});

test('install-args: --instructions-at places the instruction file - root or claude, lower-cased, anything else refused', () =>
{
    assert.strictEqual(ok(['install']).instructionsAt, '', 'not given: nothing moves and a seed goes to .claude/');
    assert.strictEqual(ok(['install', '--instructions-at', 'root']).instructionsAt, 'root');
    assert.strictEqual(ok(['update', '--instructions-at=Claude']).instructionsAt, 'claude');
    fails(['install', '--instructions-at', 'docs'], /--instructions-at must be 'root' or 'claude'/);
    fails(['install', '--instructions-at'], /--instructions-at.*needs a value/);
});

test('install-args: --instructions-file names the instruction file - agents or claude, lower-cased, anything else refused', () =>
{
    assert.strictEqual(ok(['install']).instructionsFile, '', 'not given: the stamp\'s answer stands, else AGENTS.md');
    assert.strictEqual(ok(['install', '--instructions-file', 'claude']).instructionsFile, 'claude');
    assert.strictEqual(ok(['update', '--instructions-file=Agents']).instructionsFile, 'agents');
    fails(['install', '--instructions-file', 'CLAUDE.md'], /--instructions-file must be 'agents' or 'claude'/);
    fails(['install', '--instructions-file'], /--instructions-file.*needs a value/);
    fails(['update', '--rename-claude-md'], /unknown argument '--rename-claude-md'/, 'the name answer renames now - the old flag is gone');
});

// The user's ask of 2026-10-23: /alfred-code:uninstall asks before an unedited instruction-file seed is deleted, and
// passes the answer; a run with no answer keeps the file.
test('install-args: --instructions-seed is uninstall\'s answer for the seed - keep or remove, lower-cased, anything else refused', () =>
{
    assert.strictEqual(ok(['uninstall']).instructionsSeed, '', 'not given: the seed is kept');
    assert.strictEqual(ok(['uninstall', '--instructions-seed', 'remove']).instructionsSeed, 'remove');
    assert.strictEqual(ok(['uninstall', '--instructions-seed=Keep']).instructionsSeed, 'keep');
    assert.ok(FLAG_LIST.includes('--instructions-seed'));
    fails(['uninstall', '--instructions-seed', 'delete'], /--instructions-seed must be 'keep' or 'remove'/);
    fails(['uninstall', '--instructions-seed'], /--instructions-seed.*needs a value/);
    fails(['update', '--instructions-seed', 'remove'], /--instructions-seed is uninstall's answer/);
});

test('install-args: --seats-route is plugin or copy, lower-cased, anything else refused', () =>
{
    assert.strictEqual(ok(['update']).seatsRoute, '', 'not given: the route stands');
    assert.strictEqual(ok(['update', '--seats-route', 'copy']).seatsRoute, 'copy');
    assert.strictEqual(ok(['update', '--seats-route=Plugin']).seatsRoute, 'plugin');
    assert.ok(FLAG_LIST.includes('--seats-route'));
    fails(['update', '--seats-route', 'sideways'], /--seats-route must be 'plugin' or 'copy'/);
    fails(['update', '--seats-route'], /--seats-route.*needs a value/);
});

test('install-args: --agents takes both flag spellings and the three values exactly', () =>
{
    assert.strictEqual(ok(['install', '--agents', 'cursor']).agents, 'cursor');
    assert.strictEqual(ok(['update', '--agents=claude,cursor']).agents, 'claude,cursor');
    assert.strictEqual(ok(['install']).agents, '');
    assert.ok(FLAG_LIST.includes('--agents'));
});

test('install-args: a bad --agents list is refused in one line', () =>
{
    for (const bad of ['claude,claude', 'Cursor', 'cursor,claude', 'claude, cursor', 'claude,', ' ', 'both'])
        fails(['install', '--agents', bad], new RegExp(`--agents takes claude, cursor or claude,cursor \\(got '${bad}'\\)`));
    // A value with other characters shows by its length, never quoted: one line, the value in no output.
    fails(['install', '--agents', 'claude\ncursor'], /^--agents takes claude, cursor or claude,cursor \(got \(13 chars\)\)$/);
    fails(['install', '--agents', 'x; rm -rf ~'], /^--agents takes claude, cursor or claude,cursor \(got \(11 chars\)\)$/);
    fails(['install', '--agents='], /--agents needs a value/);
    fails(['uninstall', '--agents', 'cursor'], /--agents is install's and update's answer/);
});

test('install-args: --agents-mine takes the three literals and team', () =>
{
    for (const v of ['claude', 'cursor', 'claude,cursor', 'team']) assert.strictEqual(ok(['install', '--agents-mine', v]).agentsMine, v);
    assert.strictEqual(ok(['update', '--agents-mine=cursor']).agentsMine, 'cursor');
    assert.strictEqual(ok(['install']).agentsMine, '');
    assert.ok(FLAG_LIST.includes('--agents-mine'));
});

test('install-args: a bad --agents-mine is refused', () =>
{
    for (const bad of ['Cursor', 'both', 'claude, cursor', 'Team', 'remove'])
        fails(['install', '--agents-mine', bad], new RegExp(`^--agents-mine takes claude, cursor, claude,cursor or team \\(got '${bad}'\\)$`));
    fails(['install', '--agents-mine', 'claude\ncursor'], /^--agents-mine takes claude, cursor, claude,cursor or team \(got \(13 chars\)\)$/);
    fails(['install', '--agents-mine='], /--agents-mine needs a value/);
});

test('install-args: --agents-mine with --agents is refused', () =>
{
    fails(['update', '--agents-mine', 'team', '--agents', 'cursor'], /^--agents-mine and --agents cannot be given together - --agents is the team's value, --agents-mine your own$/);
});

test('install-args: --agents-mine on uninstall is refused', () =>
{
    fails(['uninstall', '--agents-mine', 'team'], /^--agents-mine is install's and update's answer - uninstall removes the key where it holds one of the three values$/);
});

test('install-args: --memory takes default, docs or custom, lower-cased', () =>
{
    assert.strictEqual(ok(['install']).memory, '');
    assert.strictEqual(ok(['install', '--memory', 'CUSTOM']).memory, 'custom');
    assert.strictEqual(ok(['update', '--memory=default']).memory, 'default');
    fails(['install', '--memory'], /--memory.*needs a value/);
    assert.deepStrictEqual(ok(['install', '--memory-level', 'project']).ignored, ['--memory-level ignored - the memory server left the stack in 2.10.1'], '--memory-level stays the retired flag');
});

test('install-args: --memory takes docs; --memory-copy rides with --memory', () =>
{
    assert.strictEqual(ok(['install', '--memory', 'DOCS']).memory, 'docs');
    assert.strictEqual(ok(['update', '--memory', 'docs', '--memory-copy']).memoryCopy, true);
    assert.strictEqual(ok(['install']).memoryCopy, false);
    assert.ok(FLAG_LIST.includes('--memory-copy'));
    fails(['update', '--memory-copy'], /^--memory-copy goes with --memory/);
    fails(['install', '--memory', 'bogus'], /^--memory must be 'default', 'docs' or 'custom'/);
});

// E-batch fn-11 (forge-neutral ledger): --github-cli, the flag's name before --forge-cli, failed as an unknown flag.
test('fn-11: --github-cli is the old spelling of --forge-cli', () =>
{
    const p = parseArgs(['install', '--github-cli']);
    assert.strictEqual(p.forgeCli, true);
    assert.deepStrictEqual(p.notes, ['--github-cli is the old spelling of --forge-cli - read as --forge-cli']);
    assert.deepStrictEqual(parseArgs(['install', '--forge-cli']).notes, [], 'the current spelling says nothing');
    assert.throws(() => parseArgs(['install', '--github-cli', '--forge-cli']), /--forge-cli and --github-cli are one flag - pass --forge-cli alone/);
});
