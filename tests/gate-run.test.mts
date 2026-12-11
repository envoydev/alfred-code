// scripts/gate-leg.mts on a fixture repo, and the gate end to end on macOS: a real leg from a bundle, the stamp, the hook and --tests.

import assert from 'node:assert';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import test from 'node:test';
import * as leg from '../scripts/gate-leg.mts';
import * as gate from '../scripts/gate.mts';
import { SHA_B, ZERO, tmp } from './gate-fixture.mts';

const require = createRequire(import.meta.url);

// ---- a real leg on a fixture repo: CI-style checkout from a bundle, npm install, lint, test ---------

function fixtureRepo({ lint = 'node -e 0', withTest = true } = {})
{
    const dir = tmp('gate-fx-');
    const repo = path.join(dir, 'src');
    fs.mkdirSync(repo);
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    git('init', '-q', '-b', 'main');
    fs.writeFileSync(path.join(repo, 'package.json'), JSON.stringify({ name: 'fx', version: '1.0.0', private: true, scripts: { lint, test: 'node --test' } }));
    fs.writeFileSync(path.join(repo, '.gitignore'), 'node_modules/\npackage-lock.json\n');
    git('add', '-A');
    git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'main');
    git('checkout', '-q', '-b', 'develop');
    if (withTest)
    {
        fs.writeFileSync(path.join(repo, 'a.test.js'), "require('node:test')('one', () => {});\nrequire('node:test')('two', () => {});\n");
        git('add', '-A');
        git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'tests');
    }
    git('update-ref', 'refs/alfred-gate/t', 'HEAD');
    const bundle = path.join(dir, 'repo.bundle');
    git('bundle', 'create', '-q', bundle, 'refs/alfred-gate/t', 'refs/heads/main');
    return { dir, repo, bundle, git };
}

function runLeg(fx: ReturnType<typeof fixtureRepo>, extra = {})
{
    const cfg = path.join(fx.dir, 'leg.json');
    fs.writeFileSync(cfg, JSON.stringify({ bundle: fx.bundle, gateRef: 'refs/alfred-gate/t', mainRef: 'refs/heads/main', branch: 'develop', name: 'fx', work: path.join(fx.dir, 'work'), ...extra }));
    const r = spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'gate-leg.mts'), cfg], { encoding: 'utf8', env: { ...process.env, GIT_DIR: path.join(fx.dir, 'not-a-repo') } });
    const line = r.stdout.split('\n').find(l => l.startsWith(leg.RESULT));
    return { status: r.status, result: line && JSON.parse(line.slice(leg.RESULT.length)), out: r.stdout + r.stderr };
}

test('gate-leg: a fixture repo passes - checked out on its branch with a local main, its two tests counted', () => {
    const fx = fixtureRepo();
    try
    {
        const r = runLeg(fx, { keep: true });
        assert.strictEqual(r.status, 0, r.out);
        assert.strictEqual(r.result.ok, true);
        assert.deepStrictEqual(r.result.steps.map((s: { name: string; status: number }) => [s.name, s.status]), [['checkout', 0], ['install', 0], ['lint', 0], ['test', 0]]);
        assert.strictEqual(r.result.tests.tests, 2);
        assert.strictEqual(r.result.head, fx.git('rev-parse', 'develop'));
        const clone = path.join(fx.dir, 'work', 'fx');
        const cg = (...args: string[]) => execFileSync('git', ['-C', clone, ...args], { encoding: 'utf8' }).trim();
        assert.strictEqual(cg('symbolic-ref', '--short', 'HEAD'), 'develop');
        assert.strictEqual(cg('rev-parse', 'main'), fx.git('rev-parse', 'main'), 'ci.yml needs a local main');
    }
    finally { fs.rmSync(fx.dir, { recursive: true, force: true }); }
});

test('gate-leg: zero tests and a failing lint each fail the leg, though npm test exits 0', () => {
    const fx = fixtureRepo({ lint: 'node -e "process.exit(3)"', withTest: false });
    try
    {
        const r = runLeg(fx);
        assert.strictEqual(r.status, 1, r.out);
        assert.strictEqual(r.result.ok, false);
        assert.deepStrictEqual(r.result.steps.map((s: { name: string; status: number }) => [s.name, s.status]), [['checkout', 0], ['install', 0], ['lint', 3], ['test', 0]]);
        assert.deepStrictEqual(r.result.reasons, ['lint exited 3', '0 tests ran - a gate that runs nothing passes nothing']);
        assert.ok(!fs.existsSync(path.join(fx.dir, 'work')), 'the work dir is removed unless keep is set');
    }
    finally { fs.rmSync(fx.dir, { recursive: true, force: true }); }
});

test('gate: end to end on macOS - a pass is stamped and skipped next time, the temp ref is gone, a failing commit stops a push', { skip: process.platform !== 'darwin' && 'the mac leg runs natively on macOS only' }, () => {
    const fx = fixtureRepo();
    try
    {
        fx.git('update-ref', '-d', 'refs/alfred-gate/t');
        // HOME moves too: the mac leg clones under ~/Library/Caches, and a test never writes the real home
        const home = path.join(fx.dir, 'home');
        fs.mkdirSync(home);
        // and its own lock: the machine-wide one is held when this test runs inside a gate
        const lock = path.join(fx.dir, 'gate.lock');
        const run = (args: string[], input?: string) => spawnSync(process.execPath, [path.join(import.meta.dirname, '..', 'scripts', 'gate.mts'), ...args], { cwd: fx.repo, encoding: 'utf8', input, env: { ...process.env, HOME: home, GATE_LEGS: 'mac', GATE_LOCK_DIR: lock } });
        const first = run([]);
        assert.strictEqual(first.status, 0, first.stdout + first.stderr);
        assert.match(first.stdout, /mac\s+PASS\s+2 tests, 0 failed, 0 skipped/);
        const sha = fx.git('rev-parse', 'HEAD');
        assert.deepStrictEqual(JSON.parse(fs.readFileSync(path.join(fx.repo, '.git', 'alfred-gate', 'pass', `${sha}.json`), 'utf8')).legs, ['mac']);
        assert.strictEqual(fx.git('for-each-ref', 'refs/alfred-gate/'), '', 'the temp ref is deleted');
        assert.ok(!fs.existsSync(lock), 'the lock is released');
        assert.deepStrictEqual(fs.readdirSync(path.join(home, 'Library', 'Caches', 'alfred-gate')), [], 'the clone is removed');
        const again = run(['--pre-push', 'origin', 'url'], `refs/heads/develop ${sha} refs/heads/develop ${ZERO}\n`);
        assert.strictEqual(again.status, 0);
        assert.match(again.stdout, /already passed on mac - skipped/);
        // a commit whose test fails stops the push
        fs.writeFileSync(path.join(fx.repo, 'b.test.js'), "require('node:test')('breaks', () => { throw new Error('no'); });\n");
        fx.git('add', '-A');
        fx.git('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-qm', 'broken');
        const bad = fx.git('rev-parse', 'HEAD');
        const blocked = run(['--pre-push', 'origin', 'url'], `(delete) ${ZERO} refs/heads/gone ${SHA_B}\nrefs/heads/develop ${bad} refs/heads/develop ${sha}\n`);
        assert.strictEqual(blocked.status, 1, blocked.stdout + blocked.stderr);
        assert.match(blocked.stdout, /mac\s+FAIL\s+3 tests, 1 failed/);
        assert.match(blocked.stdout, /not ok - breaks/);
        assert.match(blocked.stdout, /push stopped .* git push --no-verify/);
        assert.ok(!fs.existsSync(path.join(fx.repo, '.git', 'alfred-gate', 'pass', `${bad}.json`)), 'a failure stamps nothing');
        // nothing to gate: a deletion alone
        assert.strictEqual(run(['--pre-push', 'origin', 'url'], `(delete) ${ZERO} refs/heads/gone ${SHA_B}\n`).status, 0);
        // --tests names a file the commit lacks: the refusal shows the suite's own form
        const missing = run(['--tests', 'tests/nope.test.mts']);
        assert.strictEqual(missing.status, 2, missing.stdout + missing.stderr);
        assert.match(missing.stderr, /as repo paths \(tests\/<name>\.test\.mts\); not one: tests\/nope\.test\.mts/);
    }
    finally { fs.rmSync(fx.dir, { recursive: true, force: true }); }
});

test('gate: --uninstall-hook turns the hook off when core.hooksPath names the hooks folder by its absolute path', () => {
    const repo = tmp('gate-hook-');
    try
    {
        execFileSync('git', ['init', '-q', repo]);
        const abs = path.join(repo, 'scripts', 'git-hooks');
        execFileSync('git', ['-C', repo, 'config', 'core.hooksPath', abs]);
        gate.installHook(repo);
        assert.strictEqual(path.resolve(repo, execFileSync('git', ['-C', repo, 'config', '--get', 'core.hooksPath'], { encoding: 'utf8' }).trim()), abs, 'install accepts a same-folder absolute path');
        execFileSync('git', ['-C', repo, 'config', 'core.hooksPath', abs]);
        gate.uninstallHook(repo);
        assert.strictEqual(spawnSync('git', ['-C', repo, 'config', '--get', 'core.hooksPath']).status, 1, 'the absolute spelling is unset');
        execFileSync('git', ['-C', repo, 'config', 'core.hooksPath', path.join(repo, 'other-hooks')]);
        gate.uninstallHook(repo);
        assert.strictEqual(execFileSync('git', ['-C', repo, 'config', '--get', 'core.hooksPath'], { encoding: 'utf8' }).trim(), path.join(repo, 'other-hooks'), 'a foreign folder is left alone');
        assert.throws(() => gate.installHook(repo), /already/);
    }
    finally { fs.rmSync(repo, { recursive: true, force: true }); }
});

test('gate: --tests runs only the named test files, never skips on a stamp and never writes one', () => {
    assert.deepStrictEqual(gate.parseArgs(['--tests', 'scripts/a.test.js,scripts/b.test.js']).tests, ['scripts/a.test.js', 'scripts/b.test.js']);
    assert.strictEqual(gate.parseArgs([]).tests, null);
    assert.throws(() => gate.parseArgs(['--tests']), /--tests takes a comma-separated list of test files/);
    assert.throws(() => gate.parseArgs(['--tests', ',']), /--tests takes a comma-separated list of test files/);
    const testStep = (cfg: { concurrency?: number; tests?: string[] }) =>
    {
        const step = leg.steps(cfg).find(s => s.name === 'test');
        assert.ok(step !== undefined, 'the test step is there');
        return step.args;
    };
    assert.deepStrictEqual(testStep({ concurrency: 2, tests: ['scripts/a.test.js'] }).slice(-1), ['scripts/a.test.js'], 'the files go last, after every flag');
    assert.ok(testStep({ concurrency: 2 }).every(a => !(a.endsWith('.test.js') || a.endsWith('.test.mts'))), 'no files named: the default pattern');
    // a partial run proves nothing about the commit: no skip on a full run's stamp, no stamp of its own
    assert.strictEqual(gate.stampsPass({ ok: true, tests: null }), true);
    assert.strictEqual(gate.stampsPass({ ok: true, tests: ['scripts/a.test.js'] }), false);
    assert.strictEqual(gate.stampsPass({ ok: false, tests: null }), false);
    assert.strictEqual(gate.skipsOnStamp({ force: false, tests: null }), true);
    assert.strictEqual(gate.skipsOnStamp({ force: false, tests: ['scripts/a.test.js'] }), false);
    assert.strictEqual(gate.skipsOnStamp({ force: true, tests: null }), false);
});
