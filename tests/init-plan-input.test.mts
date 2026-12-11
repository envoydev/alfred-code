// init-plan.js on input it cannot use: an --installed flag that names no file.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const SCRIPT = path.join(import.meta.dirname, '..', 'scripts', 'init-plan.js');
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'init-plan-input-'));
test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('CLI: an --installed flag with no value, or none at all, exits 2 and says no file was named', () =>
{
    for (const args of [['--root', TMP, '--installed'], ['--root', TMP]])
    {
        const run = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: TMP, CLAUDE_CONFIG_DIR: path.join(TMP, 'acct') } });
        assert.strictEqual(run.status, 2, run.stdout + run.stderr);
        assert.strictEqual(run.stdout, '', `no plan line: ${args.join(' ')}`);
        assert.match(run.stderr, /^init-plan: cannot read --installed \(missing\) \(no file named\) - it is update --installed-only --print-plan --plan-out's file$/m);
    }
});
