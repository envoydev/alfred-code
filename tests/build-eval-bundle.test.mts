// build-eval-bundle.js: the core plus the whole library as ONE plugin named alfred-code, so
// `claude plugin eval` can measure a library item the way a project that copied it would load it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { execFileSync, spawnSync } from 'node:child_process';

const require = createRequire(import.meta.url);
const REPO = path.resolve(import.meta.dirname, '..');
const SCRIPT = path.join(REPO, 'scripts', 'build-eval-bundle.js');
const hasClaude = () => spawnSync('claude', ['--version'], { stdio: 'ignore' }).status === 0;
const roots: string[] = [];
test.after(() => { for (const r of roots) fs.rmSync(r, { recursive: true, force: true }); });
const tmp = (p: string): string => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); roots.push(d); return d; };

// A `claude` under a throwaway HOME finds no keychain, and its credential save opens macOS's 'Keychain Not Found' dialog on
// the user's screen: a `security` that answers 'not found' goes first on the PATH of each run (SM-8).
const KEYCHAIN_STUB = '#!/bin/sh\ncase "$1" in find-*) exit 44;; esac\nexit 1\n';
function validateEnv(cfg: string): NodeJS.ProcessEnv
{
    const env: NodeJS.ProcessEnv = { ...process.env, CLAUDE_CONFIG_DIR: cfg, HOME: cfg };
    if (process.platform === 'win32') return env;
    const bin = path.join(tmp('stub-'), 'bin');
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, 'security'), KEYCHAIN_STUB, { mode: 0o755 });
    env.PATH = `${bin}${path.delimiter}${process.env.PATH ?? ''}`;
    return env;
}

test('the validate runs put a security stub first on PATH, so a throwaway HOME opens no keychain dialog (SM-8)', { skip: process.platform === 'win32' && 'no security on Windows' }, () =>
{
    const env = validateEnv(tmp('cfg-'));
    assert.equal(spawnSync('security', ['find-generic-password', '-s', 'x'], { env }).status, 44, 'a find answers not-found');
    assert.equal(spawnSync('security', ['delete-keychain', 'x'], { env }).status, 1, 'anything else fails');
});

test('the bundle carries every shipped skill and agent, and every preload resolves inside it', () =>
{
    const out = path.join(tmp('bundle-'), 'b');
    const printed: object = JSON.parse(execFileSync(process.execPath, [SCRIPT, out], { encoding: 'utf8' }));
    const graph: { skills: object; agents: object } = JSON.parse(fs.readFileSync(path.join(REPO, 'meta/stack-graph.json'), 'utf8'));
    assert.equal(fs.readdirSync(path.join(out, 'skills')).length, Object.keys(graph.skills).length + 1, 'every skill plus the router skill');
    assert.equal(fs.readdirSync(path.join(out, 'agents')).length, Object.keys(graph.agents).length);
    assert.ok(fs.existsSync(path.join(out, 'skills', 'alfred-code', 'SKILL.md')), 'the router skill');
    assert.ok(fs.readdirSync(path.join(out, 'commands')).length > 0, 'the guided-walk commands');
    const skills = new Set(fs.readdirSync(path.join(out, 'skills')));
    for (const f of fs.readdirSync(path.join(out, 'agents')))
    {
        const fm = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(out, 'agents', f), 'utf8'))?.[1];
        assert.ok(fm !== undefined, `${f} has frontmatter`);
        for (const m of fm.matchAll(/^\s*-\s*alfred-code:(\S+)\s*$/mg)) assert.ok(m[1] !== undefined && skills.has(m[1]), `${f} preloads ${m[1]}`);
        assert.doesNotMatch(fm, /^\s*-\s*[a-z0-9-]+\s*$/m, `${f} keeps a bare house preload`);
    }
    const manifest: { name: string; author?: unknown; version?: string } = JSON.parse(fs.readFileSync(path.join(out, '.claude-plugin/plugin.json'), 'utf8'));
    assert.equal(manifest.name, 'alfred-code');
    assert.ok(manifest.author && manifest.version, 'the strict validate needs both');
    assert.ok(fs.readdirSync(path.join(out, 'evals')).length >= 14);
    assert.deepEqual(Object.keys(printed).sort(), ['agents', 'cases', 'commands', 'skills']);
});

test('the bundle leaves the source tree untouched - the rewrite happens in the copy', () =>
{
    const before = fs.readFileSync(path.join(REPO, 'stack/agents/web-angular-implementer.md'), 'utf8');
    execFileSync(process.execPath, [SCRIPT, path.join(tmp('bundle-'), 'b')], { encoding: 'utf8' });
    assert.equal(fs.readFileSync(path.join(REPO, 'stack/agents/web-angular-implementer.md'), 'utf8'), before);
    assert.match(before, /^\s*-\s*angular-conventions\s*$/m, 'the shipped library seat keeps its bare preload');
});

test('the bundle refuses to wipe a directory that is not a previous bundle - the repo above all', () =>
{
    const mine = path.join(tmp('bundle-'), 'work');
    fs.mkdirSync(mine);
    fs.writeFileSync(path.join(mine, 'notes.txt'), 'keep me\n');
    const file = path.join(path.dirname(mine), 'precious.txt');
    fs.writeFileSync(file, 'keep me too\n');
    for (const target of [mine, REPO, file])
    {
        const r = spawnSync(process.execPath, [SCRIPT, target], { encoding: 'utf8' });
        assert.notEqual(r.status, 0, `${target} refused`);
        assert.match(r.stderr, /not a previous eval bundle/);
    }
    assert.equal(fs.readFileSync(path.join(mine, 'notes.txt'), 'utf8'), 'keep me\n');
    assert.equal(fs.readFileSync(file, 'utf8'), 'keep me too\n', 'a FILE target is refused, never replaced by the bundle');
    const out = path.join(tmp('bundle-'), 'b');
    execFileSync(process.execPath, [SCRIPT, out]);
    execFileSync(process.execPath, [SCRIPT, out]);
    assert.ok(fs.existsSync(path.join(out, '.claude-plugin', 'plugin.json')), 'a previous bundle is rebuilt in place');
});

// A `tool_used: Skill` grader and one marked `arm: with-only` are not scored in the without-arm
// (`claude plugin eval --help`, --ablation); `arm: both` forces it. An inline case grades its Skill load, so
// it carries `arm: both`; a case with a graders/ folder (the size-first cases, moved here in 2.1.4 - I9)
// scores its result with regex and llm graders, which both arms score - a Skill grader there is the
// plugin-fired indicator on top.
test('every library case grades on both arms, so the case has a delta', () =>
{
    const dir = path.join(REPO, 'meta', 'evals', 'library');
    const cases = fs.readdirSync(dir);
    assert.equal(cases.length, 17);
    for (const c of cases)
    {
        const y = fs.readFileSync(path.join(dir, c, 'case.yaml'), 'utf8');
        assert.match(y, /^schema_version: "1\.1"$/m, c);
        assert.match(y, new RegExp(`^name: ${c}$`, 'm'), `${c}: the name matches its folder`);
        const graders = path.join(dir, c, 'graders');
        if (!fs.existsSync(graders)) { assert.match(y, /^\s+arm: both$/m, `${c}: arm both`); continue; }
        const both = fs.readdirSync(graders).filter((g) =>
        {
            const fm = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(graders, g), 'utf8'))?.[1] ?? '';
            return !/^arm: with-only$/m.test(fm) && (!/^tool: Skill$/m.test(fm) || /^arm: both$/m.test(fm));
        });
        assert.ok(both.length, `${c}: no grader is scored on both arms - the case has no delta`);
    }
});

// A path-scoped project rule never attaches inside `claude plugin eval` (the same scaffolded rule
// attaches under plain `claude -p` - measured 2026-09-24), so a language skill's case can only give its
// DESCRIPTION a real file to trigger on: the scaffold writes it, the prompt edits it.
test('a case that edits a file carries an executable scaffold that writes every file its prompt names', () =>
{
    const dir = path.join(REPO, 'meta', 'evals', 'library');
    const scaffolded: string[] = [];
    for (const c of fs.readdirSync(dir))
    {
        const y = fs.readFileSync(path.join(dir, c, 'case.yaml'), 'utf8');
        const scriptName = /^\s+scaffold_script:\s*(\S+)\s*$/m.exec(y)?.[1];
        if (!scriptName) continue;
        scaffolded.push(c);
        const script = path.join(dir, c, scriptName);
        assert.ok(fs.existsSync(script), `${c}: ${scriptName} exists`);
        const named = [...y.matchAll(/\b(src\/[\w./-]+\.[a-z]+)\b/g)].flatMap((n) => (n[1] === undefined ? [] : [n[1]]));
        // A language skill's case names the file its description must trigger on; a size-first case
        // edits the workspace its scaffold lays out, and its prompt names no path.
        if (c.startsWith('skill-')) assert.ok(named.length, `${c}: the prompt names the file it edits`);
        // Windows carries no exec bit and runs no bash scaffold; the eval CLI runs these on macOS / Linux.
        if (process.platform === 'win32') continue;
        assert.ok(fs.statSync(script).mode & 0o100, `${c}: ${scriptName} is executable`);
        const ws = tmp('scaffold-');
        execFileSync(script, { cwd: ws, stdio: 'pipe' });
        for (const f of named) assert.ok(fs.existsSync(path.join(ws, f)), `${c}: the scaffold writes ${f}`);
    }
    for (const c of ['skill-typescript', 'skill-javascript']) assert.ok(scaffolded.includes(c), `${c} edits a scaffolded file`);
});

test('the bundle passes claude plugin validate --strict when the CLI is here', { skip: !hasClaude() && 'claude CLI not on PATH' }, () =>
{
    const out = path.join(tmp('bundle-'), 'b');
    execFileSync(process.execPath, [SCRIPT, out]);
    execFileSync('claude', ['plugin', 'validate', '--strict', out], { env: validateEnv(tmp('cfg-')), stdio: 'pipe' });
});

// D7 (2026-11-03, the user's design): `claude plugin eval alfred-code@envoydev` resolved setup-plugin/, where the
// commands' `${CLAUDE_PLUGIN_ROOT}/scripts/install/stamp.js` does not exist. `--core` builds the CORE alone as one plugin
// - its commands, router, seats and the trees they name - with setup-plugin/evals/ as its evals/, so a path target loads
// what an install loads and the core's own cases run there.
test('--core: the core alone, its own eval cases as evals/, every path its commands name resolving inside it', () =>
{
    const out = path.join(tmp('bundle-'), 'core');
    const printed: { cases: number; commands: number } = JSON.parse(execFileSync(process.execPath, [SCRIPT, '--core', out], { encoding: 'utf8' }));
    const { placement, CORE } = require('../scripts/plugin-placement.mts') as typeof import('../scripts/plugin-placement.mts');
    const core = placement().plugins[CORE];
    assert.deepEqual(fs.readdirSync(path.join(out, 'skills')).sort(), ['alfred-code', ...core.skills].sort(), 'the router and the core\'s own skills, no library skill');
    assert.equal(fs.readdirSync(path.join(out, 'agents')).length, core.agents.length, 'the core\'s seats');
    const evalCases = fs.readdirSync(path.join(REPO, 'setup-plugin', 'evals'), { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'results').map((e) => e.name).sort();
    assert.deepEqual(fs.readdirSync(path.join(out, 'evals')).sort(), evalCases, 'setup-plugin/evals/ cases, no library case');
    for (const c of evalCases) assert.ok(fs.existsSync(path.join(out, 'evals', c, 'prompt.md')), `${c} travels whole`);
    assert.ok(fs.existsSync(path.join(out, 'commands', 'mode', 'scoring.md')), 'a command one folder down travels at its own path');
    for (const f of (require('../scripts/lint-skills.mts') as typeof import('../scripts/lint-skills.mts')).commandFiles(path.join(out, 'commands')).map((n) => path.join(out, 'commands', n)).concat(path.join(out, 'skills', 'alfred-code', 'SKILL.md')))
        for (const m of fs.readFileSync(f, 'utf8').matchAll(/\$\{CLAUDE_PLUGIN_ROOT\}\/([A-Za-z0-9_./-]+[A-Za-z0-9_-])/g))
            assert.ok(m[1] !== undefined && fs.existsSync(path.join(out, m[1])), `${path.basename(f)} names ${m[1]}, which the core bundle holds`);
    assert.ok(fs.existsSync(path.join(out, 'scripts', 'install', 'stamp.js')), 'the stamp script the status and router bodies run');
    assert.match(JSON.parse(fs.readFileSync(path.join(out, '.claude-plugin/plugin.json'), 'utf8')).description, /core alone/);
    assert.equal(printed.cases, evalCases.length);
    assert.equal(printed.commands, (require('../scripts/lint-skills.mts') as typeof import('../scripts/lint-skills.mts')).commandFiles(path.join(out, 'commands')).length, 'the printed count is the command files, not the manifest entries');
    // a re-build over its own output is allowed, over a full bundle too - both are this script's
    execFileSync(process.execPath, [SCRIPT, '--core', out]);
    execFileSync(process.execPath, [SCRIPT, out]);
    execFileSync(process.execPath, [SCRIPT, '--core', out]);
    assert.deepEqual(fs.readdirSync(path.join(out, 'evals')).sort(), evalCases, 'a full bundle rebuilt as the core leaves no library case behind');
    const r = spawnSync(process.execPath, [SCRIPT, '--core'], { encoding: 'utf8' });
    assert.notEqual(r.status, 0, 'no output dir is a usage error');
    assert.match(r.stderr, /usage/);
    // the flag anywhere: after the folder it still builds the core alone (the fresh review of 2026-11-03: it built the full one)
    execFileSync(process.execPath, [SCRIPT, out, '--core']);
    assert.match(JSON.parse(fs.readFileSync(path.join(out, '.claude-plugin/plugin.json'), 'utf8')).description, /core alone/);
    for (const bad of [[out, '--cor'], [out, out + '2']])
        assert.notEqual(spawnSync(process.execPath, [SCRIPT, ...bad], { encoding: 'utf8' }).status, 0, `${bad.join(' ')} is a usage error, no build`);
});

test('--core: each plugin eval case grants no Write or Edit, and Bash only as node', () =>
{
    const dir = path.join(REPO, 'setup-plugin', 'evals');
    for (const c of fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'results').map((e) => e.name))
    {
        const fm = /^---\n([\s\S]*?)\n---/.exec(fs.readFileSync(path.join(dir, c, 'prompt.md'), 'utf8'))?.[1];
        assert.ok(fm !== undefined, `${c} prompt.md has frontmatter`);
        const tools = /^allowed_tools: \[(.*)\]$/m.exec(fm)?.[1] ?? '';
        assert.match(tools, /"Bash\(node:\*\)"/, `${c} grants node`);
        assert.doesNotMatch(tools.replace(/"Bash\(node:\*\)"/, ''), /\b(Bash|Write|Edit|NotebookEdit)\b/, `${c} grants no other writing tool`);
    }
});

test('--core passes claude plugin validate --strict when the CLI is here', { skip: !hasClaude() && 'claude CLI not on PATH' }, () =>
{
    const out = path.join(tmp('bundle-'), 'core');
    execFileSync(process.execPath, [SCRIPT, '--core', out]);
    execFileSync('claude', ['plugin', 'validate', '--strict', out], { env: validateEnv(tmp('cfg-')), stdio: 'pipe' });
});
