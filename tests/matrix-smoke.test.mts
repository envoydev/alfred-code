// THE MATRIX SLICE CI RUNS. The temp-project matrix in CLAUDE.md stays mandatory by hand before every
// commit; this pins the three cases that regress most, on every push, on both delivery routes: a fresh
// install lands what it claims, a re-run changes nothing, and a project's own MCP server, settings key
// and hook survive the installer's merge. Each case drives the Node seed end to end inside the
// recording sandbox the other seed tests use (seed-sandbox.mts): isolated HOME and CLAUDE_CONFIG_DIR, a
// stub `claude`, and every outward tool (npm and curl for the pin lookups, uvx, npx) answering 'no' by
// the sandbox's own default, so no registry is reached and no account on the machine is read or written.
import assert from 'node:assert';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import { POSIX_ONLY, seedRun } from '../scripts/seed-sandbox.mts';

const require = createRequire(import.meta.url);

// The member of ./install/copy.mts this file uses, typed by hand: the module is plain JavaScript.
interface CopyApi { ruleAt(projectRoot: string, name: string): string }
// What a JSON file read from disk holds: the shape is the file's, not the type's.
type Json = ReturnType<typeof JSON.parse>;
type Env = Record<string, string | undefined>;
// Every file of the sandbox, by its path below the sandbox.
type Tree = Record<string, string>;

const ROOT = path.join(import.meta.dirname, '..');
// The three `mcp` lines are an older release's selection: since 2.10.1 the stack ships no server, so they register nothing.
const SELECTION = 'skill markdown-style\nrule markdown-docs\nhook guard-secret-value\nmcp serena\nmcp context7\nmcp memory\n';
const ROUTES: { plugin: Env; copy: Env } = {
    plugin: {},
    copy: { ALFRED_CODE_SKILLS_VIA_PLUGIN: 'false', ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' },
};
const STAMP = path.join('repo', '.claude', 'alfred-code.stamp');
type Route = keyof typeof ROUTES;

// Every file the sandbox holds after a run - the project (its .git aside) AND the HOME around it, where
// the account dir lives - so a write that lands outside the project is counted too. The stub's own call
// log grows by design and is left out.
function tree(repo: string): Tree
{
    const work = path.dirname(repo);
    const files: Tree = {};
    (function walk(dir)
    {
        for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        {
            const abs = path.join(dir, e.name);
            const rel = path.relative(work, abs);
            if (rel === path.join('repo', '.git') || rel === 'claude-calls.log') continue;
            if (e.isDirectory()) walk(abs);
            else files[rel] = fs.readFileSync(abs, 'utf8');
        }
    })(work);
    return files;
}
const untimed = (stamp: string): string => stamp.replace(/^installed: .*$/m, 'installed: <time>').replace(/^installed-ms: .*$/m, 'installed-ms: <time>');
const json = (repo: string, rel: string): Json => JSON.parse(fs.readFileSync(path.join(repo, rel), 'utf8'));
const run = <Result = null, Step = null>(actions: string | string[], route: Route, extra: NonNullable<Parameters<typeof seedRun<Result, Step>>[2]> = {}) =>
    seedRun<Result, Step>(actions, SELECTION, { env: ROUTES[route], ...extra });
// A snapshot's stamp: a failure where the run wrote none.
const stampIn = (snap: Tree): string =>
{
    const stamp = snap[STAMP];
    assert.ok(stamp !== undefined, 'the snapshot holds a stamp');
    return stamp;
};

for (const route of Object.keys(ROUTES) as Route[])
{
    test(`matrix ${route} route: a fresh install lands the picks, the seeds and a stamp naming the run`, POSIX_ONLY, () =>
    {
        const { result, calls } = run('install', route, {
            inspect: (repo) => ({
                rule: fs.readFileSync((require('../scripts/install/copy.mts') as CopyApi).ruleAt(repo, 'markdown-docs'), 'utf8'),
                agentsMd: fs.existsSync(path.join(repo, '.claude', 'AGENTS.md')),
                engines: ['docs.js', 'handoff.js', 'history.js', 'layout.mts', 'memory.js', 'model-windows.json', 'plan-status.js', 'secret-chain.mts', 'secrets-run.js', 'workspace-file.mts'].filter((f) => fs.existsSync(path.join(repo, '.claude', 'hooks', f))),
                stamp: fs.readFileSync(path.join(repo, '.claude', 'alfred-code.stamp'), 'utf8'),
                // Mode v2 stage 2: the stack's settings rows land in settings.local.json at every scope.
                settings: json(repo, path.join('.claude', 'settings.local.json')),
                skill: fs.existsSync(path.join(repo, '.claude', 'skills', 'markdown-style', 'SKILL.md')),
                mcp: fs.existsSync(path.join(repo, '.mcp.json')) ? json(repo, '.mcp.json') : null,
            }),
        });
        assert.strictEqual(result.rule, fs.readFileSync(path.join(ROOT, 'stack', 'rules', 'markdown-docs.md'), 'utf8'), 'the picked rule landed byte for byte');
        assert.ok(result.agentsMd, 'the AGENTS.md seed landed');
        assert.deepStrictEqual(result.engines, ['docs.js', 'handoff.js', 'history.js', 'layout.mts', 'model-windows.json', 'plan-status.js', 'secret-chain.mts', 'secrets-run.js', 'workspace-file.mts'], 'the hook engines and the window table are copied on every route - no memory engine since 2.10.1');
        assert.strictEqual(result.mcp, null, 'nothing is registered in .mcp.json on either route - an old selection naming a server included');
        assert.ok(!calls.some((c) => /^mcp add /.test(c)), 'no claude mcp add');
        assert.match(result.stamp, /^action: install$/m, 'the stamp names the action');
        // E-batch O4: install closes a hand-written selection - the markdown-docs rule requires docs-as-code, as update added before
        // the pick, its closure and (burn-down Task 5's finding) the locked always-on skills the install adopts - plain names
        const picked = (/^picked-skills: (.*)$/m.exec(result.stamp) || [])[1] || '';
        assert.deepStrictEqual(picked.split(',').sort(), [...new Set(['markdown-style', 'docs-as-code', ...JSON.parse(fs.readFileSync(new URL('../meta/recommendations.json', import.meta.url), 'utf8')).always.skills])].sort(), 'the stamp records the pick, its closure and the always-on skills - a copy, no plugin home (2.1.0)');
        assert.match(result.stamp, route === 'plugin' ? /^seats-route: library$/m : /^seats-route: copy$/m, 'how the seats came');
        assert.strictEqual(typeof result.settings.env.ALFRED_CODE_HOOKS_OFF, 'string', 'the settings env is seeded');
        for (const key of ['ALFRED_CODE_DATA_PATH', 'ALFRED_CODE_DOCS_PATH']) assert.strictEqual(result.settings.env[key], undefined, `${key}: no path key is ever written`);
        if (route === 'plugin')
        {
            assert.ok(calls.includes('plugin install alfred-code@envoydev --scope project -y'), 'the core entry is installed');
            assert.ok(!calls.some((c) => /-hooks@/.test(c)), 'no hooks entry is installed - the hooks ride the core');
            assert.ok(result.skill, 'every skill is a copy on the plugin route too (2.1.0)');
        }
        else
        {
            assert.ok(result.skill, 'the skill is copied');
            const wired = JSON.stringify(result.settings.hooks || {});
            // the secret guard rides both dispatchers (the shell tools, and since 2.1.5 M3 the file tools), named in their args
            assert.match(wired, /file-guards\.js\\" guard-secret-value/, 'the picked hook is wired on the file tools');
            assert.match(wired, /shell-guards\.js\\" guard-secret-value/, 'and on the shell tools');
        }
    });

    test(`matrix ${route} route: a re-run changes nothing but the stamp's time`, POSIX_ONLY, () =>
    {
        const { steps } = run(['install', 'install', 'update', 'update'], route, { each: tree });
        const [first, again, update, updateAgain] = steps;
        assert.ok(first && again && update && updateAgain, 'all four runs answered');
        assert.ok(first[STAMP], 'the first run wrote a stamp');
        const rest = (snap: Tree): Tree => Object.fromEntries(Object.entries(snap).filter(([rel]) => rel !== STAMP));
        // Every file but the stamp is byte-identical across all four runs; the stamp differs only in its
        // time between two runs of one action (install and update each name themselves in it).
        assert.deepStrictEqual(rest(again), rest(first), 'a second install changed a file');
        assert.deepStrictEqual(rest(update), rest(first), 'an update over the install changed a file');
        assert.deepStrictEqual(rest(updateAgain), rest(update), 'a second update changed a file');
        assert.strictEqual(untimed(stampIn(again)), untimed(stampIn(first)), 'a second install changed the stamp beyond its time');
        assert.strictEqual(untimed(stampIn(updateAgain)), untimed(stampIn(update)), 'a second update changed the stamp beyond its time');
    });

    test(`matrix ${route} route: the project's own MCP server, settings key and hook survive install and update`, POSIX_ONLY, () =>
    {
        const OWN_SERVER = { type: 'stdio', command: 'node', args: ['tools/own-mcp.js'], env: { OWN_MODE: 'strict' } };
        const OWN_HOOK = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node "$CLAUDE_PROJECT_DIR/tools/own-hook.js"' }] };
        const prepare = (repo: string): void =>
        {
            fs.mkdirSync(path.join(repo, '.claude'));
            fs.writeFileSync(path.join(repo, '.mcp.json'), `${JSON.stringify({ mcpServers: { 'own-server': OWN_SERVER } }, null, 2)}\n`);
            fs.writeFileSync(path.join(repo, '.claude', 'settings.json'), `${JSON.stringify({
                includeCoAuthoredBy: false,
                env: { OWN_FLAG: 'on' },
                hooks: { PreToolUse: [OWN_HOOK] },
            }, null, 2)}\n`);
        };
        const own = (repo: string) =>
        {
            const settings = json(repo, path.join('.claude', 'settings.json'));
            return {
                server: json(repo, '.mcp.json').mcpServers['own-server'],
                key: settings.includeCoAuthoredBy,
                env: settings.env.OWN_FLAG,
                hook: (settings.hooks.PreToolUse || []).find((e: unknown) => JSON.stringify(e).includes('own-hook.js')),
                // Mode v2 stage 2: the stack's own env sits beside them in settings.local.json.
                stack: typeof (json(repo, path.join('.claude', 'settings.local.json')).env || {}).ALFRED_CODE_HOOKS_OFF,
            };
        };
        const { steps } = run(['install', 'update'], route, { prepare, each: own });
        for (const [i, s] of steps.entries())
        {
            const act = i ? 'update' : 'install';
            assert.deepStrictEqual(s.server, OWN_SERVER, `${act}: the hand-added MCP server changed or vanished`);
            assert.strictEqual(s.key, false, `${act}: the project's own settings key changed or vanished`);
            assert.strictEqual(s.env, 'on', `${act}: the project's own env key changed or vanished`);
            assert.deepStrictEqual(s.hook, OWN_HOOK, `${act}: the project's own hook changed or vanished`);
            assert.strictEqual(s.stack, 'string', `${act}: the stack's own env was not merged in beside them`);
        }
    });
}
