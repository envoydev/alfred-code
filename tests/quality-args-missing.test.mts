// The commit gate reads quality-args.mts for the types a quality run proves. A missing, empty or throwing one leaves the
// gate stricter - a loop proves no type - and never silent: an uncaught import is a hook that exits and lets the commit pass.
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { bash, fixture, gitDid, session, verdict } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const BROKEN: Record<string, string> = { broken: 'export const = ;\n', empty: '', throwing: 'throw new Error("x");\n' };

for (const how of ['absent', ...Object.keys(BROKEN)])
    test(`quality-args.mts ${how}: a large commit and a push to the main branch are still refused`, () =>
    {
        const tree = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-')));
        const hooks = path.join(tree, 'stack', 'hooks');
        fs.cpSync(HOOKS, hooks, { recursive: true });
        fs.cpSync(path.join(HOOKS, '..', '..', 'package.json'), path.join(tree, 'package.json'));
        if (how === 'absent') fs.rmSync(path.join(hooks, 'quality-args.mts'));
        else fs.writeFileSync(path.join(hooks, 'quality-args.mts'), BROKEN[how] as string);
        const fx = fixture();
        fs.writeFileSync(path.join(fx.proj, 'big.js'), 'const a = 1;\n'.repeat(60));
        gitDid(fx.proj, ['add', 'big.js']);
        const s = session(fx, [], { prompt: 'go on' });
        for (const hook of ['shell-guards.js', 'guard-ungated-commit.js'])
            for (const command of ['git commit -am x', 'git push origin main'])
                assert.ok(['ask', 'deny'].includes(verdict(fx, path.join(hooks, hook), s, bash(command))), `${hook}: ${command}`);
    });
