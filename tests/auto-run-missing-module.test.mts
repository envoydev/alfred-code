// A missing or broken module of the unasked routes means 'not passed': the guards give their verdict of before, through
// both dispatchers, with auto-run on and off (T13 fix pass 1, D).
import test from 'node:test';
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { bash, edit, fixture, gitDid, readTool, session, verdict, write } from './auto-run-acts-fixture.mts';

isolateHookSuite({ ownTmp: true });

const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');
const MODULES = ['run-made.mts', 'discard-consent.mts', 'run-messages.mts', 'run-made-rows.mts', 'run-scan.mts', 'run-words.mts', 'run-made-constants.mts', 'run-made-git.mts', 'run-words-constants.mts', 'own-lines.mts', 'quality-args.mts', 'hook-prelude-presence.mts'];

// The worktree-removal check is no unasked route: without its module a forced `git worktree remove` and a recursive `rm`
// of a folder that holds a `.git` file ask, since nothing else judges them. Every other removal passes, one line says the
// check did not run, and the guard judges every other command as ever.
const BROKEN: Record<string, string> = { broken: 'export const = ;\n', empty: '', throwing: 'throw new Error("x");\n', 'throwing when called': 'export function removalLosses() { throw new Error("x"); }\nexport function removalCleared() { throw new Error("x"); }\n' };
for (const how of ['absent', ...Object.keys(BROKEN)])
    test(`guard-catastrophic-rm-trees.mts ${how}: a forced removal and an rm of a worktree ask, and the miss is said`, () =>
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
        for (const command of [`rm -rf ${dir}`, 'rm -r .worktrees/wt', 'cd .worktrees && rm --recursive wt', `W=${dir}; rm -fr "$W"`])
            for (const auto of [true, false])
                assert.ok(['ask', 'deny'].includes(verdict(fx, shell, session(fx, [], { auto, prompt: 'go on' }), bash(command))), `auto ${auto}: ${command}`);
        for (const command of [`git worktree remove ${dir}`, 'rm -rf build', `rm -rf ${path.join(dir, 'src')}`, 'git worktree list', 'git worktree prune --force'])
            assert.strictEqual(verdict(fx, shell, s, bash(command)), '0', command);
        const said = (command: string): string => spawnSync(process.execPath, [path.join(hooks, 'guard-catastrophic-rm.js')], {
            cwd: fx.proj, encoding: 'utf8', env: { ...process.env, HOME: fx.home, USERPROFILE: fx.home, CLAUDE_PROJECT_DIR: fx.proj },
            input: JSON.stringify({ cwd: fx.proj, session_id: s.sid, hook_event_name: 'PreToolUse', ...bash(command) }),
        }).stderr;
        assert.match(said('rm -rf build'), /^[^\n]*the worktree check did not run[^\n]*\n$/);
        assert.strictEqual(said('ls -la'), '', 'a command that removes nothing says nothing');
        // the dispatcher drops a guard's stderr at exit 0, so it hands this line on as a note
        const noted = (command: string): string => spawnSync(process.execPath, [shell], {
            cwd: fx.proj, encoding: 'utf8', env: { ...process.env, HOME: fx.home, USERPROFILE: fx.home, CLAUDE_PROJECT_DIR: fx.proj },
            input: JSON.stringify({ cwd: fx.proj, session_id: s.sid, hook_event_name: 'PreToolUse', ...bash(command) }),
        }).stdout;
        assert.match(String(JSON.parse(noted('rm -rf build') || '{}').systemMessage), /the worktree check did not run/);
        assert.doesNotMatch(noted('ls -la'), /did not run/);
        assert.ok(['ask', 'deny'].includes(verdict(fx, shell, s, bash(`git -C ${dir} checkout -- app.js`))), 'a discard still asks');
    });

// The write guard reads a command through the shared readers and goes on without one that does not load, so its entry and
// the dispatcher load them first: there the guard did not load, and it asks.
for (const reader of ['shell-writes.mts', 'hook-prelude.mts'])
    for (const how of ['absent', 'empty', 'throwing'])
        test(`${reader} ${how}: a Bash write outside the project asks`, () =>
        {
            const tree = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-')));
            const hooks = path.join(tree, 'stack', 'hooks');
            fs.cpSync(HOOKS, hooks, { recursive: true });
            fs.cpSync(path.join(HOOKS, '..', '..', 'package.json'), path.join(tree, 'package.json'));
            if (how === 'absent') fs.rmSync(path.join(hooks, reader));
            else fs.writeFileSync(path.join(hooks, reader), BROKEN[how] as string);
            const fx = fixture();
            const s = session(fx, [], { auto: false, prompt: 'go on' });
            const command = `echo x > ${path.join(fx.other, 'f.txt').replace(/\\/g, '/')}`;
            for (const entry of ['guard-cross-project-write.js', 'shell-guards.js'])
            {
                // run straight: `verdict` would send either one through the dispatcher
                const run = spawnSync(process.execPath, [path.join(hooks, entry)], {
                    cwd: fx.proj, encoding: 'utf8', env: { ...process.env, HOME: fx.home, USERPROFILE: fx.home, CLAUDE_PROJECT_DIR: fx.proj },
                    input: JSON.stringify({ cwd: fx.proj, session_id: s.sid, hook_event_name: 'PreToolUse', ...bash(command) }),
                });
                // held: a prompt, or exit 2 where the broken reader is the one that writes the prompt
                assert.ok(run.status === 2 || /"permissionDecision":"(ask|deny)"/.test(run.stdout), `${entry}: ${run.status} ${run.stdout}`);
            }
        });

// With any part of the prelude gone the cross-project guard judges from its entry alone: a read that resolves inside the project
// passes, anything that may lead out asks.
const DAMAGE: Record<string, (file: string) => void> = {
    absent: (file) => fs.rmSync(file),
    empty: (file) => fs.writeFileSync(file, ''),
    cut: (file) => fs.writeFileSync(file, fs.readFileSync(file, 'utf8').slice(0, Math.floor(fs.statSync(file).size / 2))),
};
const hooksCopy = (): string =>
{
    const tree = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-')));
    const hooks = path.join(tree, 'stack', 'hooks');
    fs.cpSync(HOOKS, hooks, { recursive: true });
    fs.cpSync(path.join(HOOKS, '..', '..', 'package.json'), path.join(tree, 'package.json'));
    return hooks;
};
const PARTS = fs.readdirSync(HOOKS).filter((name) => /^hook-prelude.*\.mts$/.test(name));

test('each prelude part absent, empty or cut: a shell read outside the project never passes', () =>
{
    const hooks = hooksCopy();
    const fx = fixture();
    const read = bash(`cat ${fx.put('shared/data/notes.md')}`);
    const shell = path.join(hooks, 'shell-guards.js');
    for (const part of PARTS)
        for (const [how, damage] of Object.entries(DAMAGE))
        {
            const file = path.join(hooks, part);
            const whole = fs.readFileSync(file);
            damage(file);
            for (const extra of [{}, { payload: { agent_id: 'seat-1' } }])
                assert.ok(['ask', 'deny'].includes(verdict(fx, shell, session(fx, [], { auto: false, prompt: 'go on' }), read, extra)), `${part} ${how}`);
            fs.writeFileSync(file, whole);
        }
});

test('without the prelude only a read that stays inside the project passes', () =>
{
    const hooks = hooksCopy();
    fs.rmSync(path.join(hooks, 'hook-prelude-host.mts'));
    const fx = fixture();
    const notes = fx.put('shared/data/notes.md');
    fs.mkdirSync(path.join(fx.proj, 'src'), { recursive: true });
    fs.writeFileSync(path.join(fx.proj, 'src', 'a.ts'), 'x\n');
    fs.symlinkSync(path.dirname(notes), path.join(fx.proj, 'out'), 'junction');
    const s = session(fx, [], { auto: false, prompt: 'go on' });
    const shell = path.join(hooks, 'guard-cross-project-write.js');
    const run = (command: string): string =>
    {
        const got = spawnSync(process.execPath, [shell], { cwd: fx.proj, encoding: 'utf8', env: { ...process.env, HOME: fx.home, USERPROFILE: fx.home, CLAUDE_PROJECT_DIR: fx.proj },
            input: JSON.stringify({ cwd: fx.proj, session_id: s.sid, hook_event_name: 'PreToolUse', ...bash(command) }) });
        return /"permissionDecision":"(\w+)"/.exec(got.stdout)?.[1] ?? String(got.status);
    };
    const out = notes.replace(/\\/g, '/');
    for (const command of [`cat ${out}`, 'cat ../../shared/data/notes.md', 'cat ~/shared/data/notes.md', 'cat out/notes.md', `grep -f${out} x src`, 'grep -fout/notes.md x src',
        `git diff --no-index src/a.ts ${out}`, `grep --file=${out} x src`, 'grep -R x .', 'rg --follow x .', 'cat ./*/notes.md', "cat '..'/../shared/data/notes.md", 'cat ..\\..\\shared\\data\\notes.md'])
        assert.strictEqual(run(command), 'ask', command);
    for (const command of ['cat src/a.ts', 'ls -la', 'ls', 'pwd', 'git status', 'git log --oneline -5', 'grep -rn x src', 'head -20 src/a.ts', 'git diff HEAD~1 -- src/a.ts'])
        assert.strictEqual(run(command), '0', command);
});

// With the shared reader broken the guard reads the raw text, and a forced worktree removal is a harm it names there too.
for (const how of ['absent', 'throwing'])
    test(`shell-writes.mts ${how}: a forced worktree removal asks`, () =>
    {
        const tree = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'hooks-')));
        const hooks = path.join(tree, 'stack', 'hooks');
        fs.cpSync(HOOKS, hooks, { recursive: true });
        fs.cpSync(path.join(HOOKS, '..', '..', 'package.json'), path.join(tree, 'package.json'));
        if (how === 'absent') fs.rmSync(path.join(hooks, 'shell-writes.mts'));
        else fs.writeFileSync(path.join(hooks, 'shell-writes.mts'), BROKEN.throwing as string);
        const fx = fixture();
        const dir = path.join(fx.proj, '.worktrees', 'wt');
        gitDid(fx.proj, ['worktree', 'add', '-b', 'run', dir]);
        fs.writeFileSync(path.join(dir, 'app.js'), 'const a = 2;\n');
        const rm = path.join(hooks, 'guard-catastrophic-rm.js');
        const s = session(fx, [], { auto: false, prompt: 'go on' });
        for (const command of [`git worktree remove --force ${dir}`, `git worktree remove -f ${dir}`, `git worktree remove -f -f ${dir}`, `git worktree remove -ff ${dir}`, `git -C ${fx.proj} worktree remove --f ${dir}`])
            assert.strictEqual(verdict(fx, rm, s, bash(command)), 'ask', command);
        // the write guard does not load without the reader and asks by itself: it is switched off to read the rm guard alone
        const alone = { env: { ALFRED_CODE_HOOKS_OFF: 'guard-cross-project-write' } };
        for (const command of [`git worktree remove ${dir}`, 'git worktree list', 'git worktree prune --force'])
            assert.strictEqual(verdict(fx, rm, s, bash(command), alone), '0', command);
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
