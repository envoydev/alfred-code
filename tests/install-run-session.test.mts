import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import { snapshotSessionError } from '../scripts/install/run-session.mts';
import { realLong } from '../scripts/test-paths.mts';

interface Dirs { runDir: string; project: string; home: string }

const INSTALLER = path.join(import.meta.dirname, '..', 'scripts', 'install', 'alfred-code.js');
const SUITE_TMP = realLong(fs.mkdtempSync(path.join(os.tmpdir(), 'run-session-')));
test.after(() => fs.rmSync(SUITE_TMP, { recursive: true, force: true }));

const STUB_BIN = path.join(SUITE_TMP, 'bin');
fs.mkdirSync(STUB_BIN);
if (process.platform !== 'win32')
{
    const securityStub = path.join(STUB_BIN, 'security');
    fs.writeFileSync(securityStub, '#!/bin/sh\ncase "$1" in find-*) exit 44;; esac\nexit 1\n');
    fs.chmodSync(securityStub, 0o755);
}

test('snapshotSessionError: no file, a blank file or an unset variable goes on', () =>
{
    assert.equal(snapshotSessionError('/d/repo', null, 's2'), null);
    assert.equal(snapshotSessionError('/d/repo', '', 's2'), null);
    assert.equal(snapshotSessionError('/d/repo', ' \n', 's2'), null);
    assert.equal(snapshotSessionError('/d/repo', 's1\n', ''), null);
    assert.equal(snapshotSessionError('/d/repo', 's1\n', undefined), null);
});

test('snapshotSessionError: the same session goes on', () =>
{
    assert.equal(snapshotSessionError('/d/repo', 's1\n', 's1'), null);
});

test('snapshotSessionError: another session is refused with the one error line', () =>
{
    assert.equal(
        snapshotSessionError('/d/repo', 's1\n', 's2'),
        'error: --source /d/repo is another session\'s snapshot - run the resolve block again',
    );
});

function setup(name: string, runSession: string | null): Dirs
{
    const base = realLong(fs.mkdtempSync(path.join(SUITE_TMP, `${name}-`)));
    const runDir = path.join(base, 'alfred-code.AbC123');
    const project = path.join(base, 'project');
    const home = path.join(base, 'home');
    for (const dir of [path.join(runDir, 'repo'), project, home]) fs.mkdirSync(dir, { recursive: true });
    if (runSession !== null) fs.writeFileSync(path.join(runDir, 'run-session'), runSession);
    return { runDir, project, home };
}

function runInstaller({ runDir, project, home }: Dirs, sessionId: string)
{
    const env: NodeJS.ProcessEnv = { ...process.env, HOME: home, USERPROFILE: home, PATH: STUB_BIN };
    delete env.CLAUDE_CONFIG_DIR;
    delete env.CLAUDE_CODE_SESSION_ID;
    if (sessionId) env.CLAUDE_CODE_SESSION_ID = sessionId;
    return spawnSync(process.execPath, [INSTALLER, 'update', '--source', path.join(runDir, 'repo')], { cwd: project, env, encoding: 'utf8' });
}

test('the installer refuses a --source whose run-session is another session\'s, before any write', () =>
{
    const dirs = setup('other', 's1\n');
    const result = runInstaller(dirs, 's2');
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(`error: --source ${path.join(dirs.runDir, 'repo')} is another session's snapshot - run the resolve block again`), result.stderr);
    assert.equal(fs.existsSync(path.join(dirs.project, '.claude')), false, 'nothing was written under the project');
});

test('the installer goes past the check with no run-session file, a matching one or no session variable', () =>
{
    assert.deepEqual(fs.readdirSync(STUB_BIN).filter((name) => /^claude(\.|$)/.test(name)), [], 'the test PATH holds no claude');
    const marker = 'is another session\'s snapshot';
    const cases: [string, string | null, string][] = [['none', null, 's2'], ['same', 's2\n', 's2'], ['unset', 's1\n', '']];
    for (const [name, text, sessionId] of cases)
    {
        const result = runInstaller(setup(name, text), sessionId);
        assert.equal(result.stderr.includes(marker), false, `${name}: ${result.stderr}`);
        assert.equal(result.stdout.includes(marker), false, `${name}: ${result.stdout}`);
    }
});
