// A missing or broken module of the unasked routes means 'not passed': the guards give their verdict of before, through
// both dispatchers, with auto-run on and off (T13 fix pass 1, D).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { bash, edit, fixture, gitDid, readTool, session, verdict, write } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const MODULES = ['run-made.mts', 'discard-consent.mts', 'run-messages.mts', 'run-made-rows.mts', 'run-scan.mts', 'run-words.mts', 'own-lines.mts', 'quality-args.mts'];

// The worktree-removal check is no unasked route: without its module a forced `git worktree remove` asks, since nothing
// else judges it, every other removal gets the verdict of before the check came, and the guard judges every other command
// as ever.
const BROKEN: Record<string, string> = { broken: 'export const = ;\n', empty: '', throwing: 'throw new Error("x");\n', 'throwing when called': 'export function removalLosses() { throw new Error("x"); }\nexport function removalCleared() { throw new Error("x"); }\n' };
for (const how of ['absent', ...Object.keys(BROKEN)])
    test(`guard-catastrophic-rm-trees.mts ${how}: a forced worktree removal asks, every other removal passes as before`, () =>
    {
        const tree = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-')));
        const hooks = path.join(tree, 'stack', 'hooks');
        fs.cpSync(HOOKS, hooks, { recursive: true });
        fs.cpSync(path.join(HOOKS, '..', '..', 'package.json'), path.join(tree, 'package.json'));
        if (how === 'absent') fs.rmSync(path.join(hooks, 'guard-catastrophic-rm-trees.mts'));
        else fs.writeFileSync(path.join(hooks, 'guard-catastrophic-rm-trees.mts'), BROKEN[how] as string);
        const fx = fixture();
        const dir = path.join(fx.proj, '.worktrees', 'wt');
        gitDid(fx.proj, ['worktree', 'add', '-b', 'run', dir]);
        fs.writeFileSync(path.join(dir, 'app.js'), 'const a = 2;\n');
        const s = session(fx, [], { prompt: 'go on' });
        const shell = path.join(hooks, 'shell-guards.js');
        for (const command of [`git worktree remove --force ${dir}`, `git worktree remove -f ${dir}`, `git -C ${fx.proj} worktree remove --f ${dir}`, 'for w in .worktrees/*; do git worktree remove --forc "$w"; done'])
            for (const auto of [true, false])
                assert.ok(['ask', 'deny'].includes(verdict(fx, shell, session(fx, [], { auto, prompt: 'go on' }), bash(command))), `auto ${auto}: ${command}`);
        for (const command of [`git worktree remove ${dir}`, `rm -rf ${dir}`, 'git worktree list', 'git worktree prune --force'])
            assert.strictEqual(verdict(fx, shell, s, bash(command)), '0', command);
        assert.ok(['ask', 'deny'].includes(verdict(fx, shell, s, bash(`git -C ${dir} checkout -- app.js`))), 'a discard still asks');
    });

for (const module of MODULES)
    for (const how of ['absent', 'broken'])
        test(`${module} ${how}: each act still holds`, () =>
        {
            const tree = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-')));
            const hooks = path.join(tree, 'stack', 'hooks');
            fs.cpSync(HOOKS, hooks, { recursive: true });
            fs.cpSync(path.join(HOOKS, '..', '..', 'package.json'), path.join(tree, 'package.json'));
            if (how === 'absent') fs.rmSync(path.join(hooks, module));
            else fs.writeFileSync(path.join(hooks, module), 'export const = ;\n');
            const fx = fixture();
            const dir = fx.at('wt');
            const added = gitDid(fx.other, ['worktree', 'add', '-b', 'run', dir]);
            fs.writeFileSync(path.join(dir, 'app.js'), 'const a = 2;\n');
            const notes = fx.put('shared/data/notes.md');
            for (const auto of [true, false])
            {
                const s = session(fx, added, { auto, prompt: 'go on' });
                const shell = path.join(hooks, 'shell-guards.js');
                const file = path.join(hooks, 'file-guards.js');
                const got = [
                    verdict(fx, shell, s, bash(`git -C ${dir} checkout -- app.js`)),
                    verdict(fx, shell, s, bash(`cat ${notes}`)),
                    verdict(fx, shell, s, bash(`echo x > ${notes}`)),
                    verdict(fx, file, s, readTool(notes)),
                    verdict(fx, file, s, write(path.join(dir, 'fresh.txt'))),
                    verdict(fx, file, s, edit(notes)),
                ];
                // quality-args.mts is no module of the unasked routes: without it the write into the run's own worktree (act 4) still passes.
                got.forEach((one, i) => assert.ok(one === 'ask' || one === 'deny' || (module === 'quality-args.mts' && i === 4), `auto ${auto}, act ${i}: ${one}`));
            }
        });
