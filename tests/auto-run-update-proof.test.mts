// auto-run-update-proof.test.mts - an update over a real v3.28.0 install (update-command rule: the change is hook code, so
// the proof is that it reaches the install). On both hook routes the two pass routes work after the update, the copy route
// holds the new modules, and the user's own hook, settings key and ALFRED_CODE_HOOKS_OFF value stay.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { isolateHookSuite } from '../scripts/hook-test-env.mts';
import { releaseExport, seedRun, skipWithout } from '../scripts/seed-sandbox.mts';
import { MANY, bash, editCall, gitDid, repo as gitRepo, readTool, session, verdict, type Fixture } from './auto-run-acts-fixture.mts';
import { git } from './cross-read-fixture.mts';
isolateHookSuite({ ownTmp: true });

const ROOT = path.join(import.meta.dirname, '..');
const SEL = 'skill markdown-style\nhook guard-catastrophic-rm\nhook guard-cross-project-write\n';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.28.0', scope: 'project', enabled: true }]);
const installerOf = (dir: string): string => path.join(dir, 'scripts', 'install', 'alfred-code.js');
const OWN_HOOK = { matcher: 'Bash', hooks: [{ type: 'command', command: 'node mine.js' }] };
const OFF = 'communication-reminder';

interface Held { env?: Record<string, string>; hooks?: { PreToolUse?: unknown[] }; spinnerTipsEnabled?: boolean }
interface Step { before?: string; after?: Held; modules?: boolean[]; got?: string[] }

function fixtureOf(proj: string): Fixture
{
    const home = fs.realpathSync.native(path.dirname(proj));
    const at = (...parts: string[]) => path.join(home, ...parts);
    const put = (rel: string, text = 'x\n'): string =>
    {
        const file = at(...rel.split('/'));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, text);
        return file;
    };
    fs.mkdirSync(at('tmp-area'), { recursive: true });
    return { home, proj: path.join(home, path.basename(proj)), other: at('other-repo'), at, put };
}

// The two new pass routes, each with a twin that must still hold, through the hooks in `hooks`.
function behaviours(proj: string, hooks: string): string[]
{
    const fx = fixtureOf(proj);
    gitRepo(fx.other);
    fs.writeFileSync(path.join(fx.proj, 'app.js'), 'const a = 1;\n');
    git(fx.proj, 'add', '--', 'app.js');
    git(fx.proj, '-c', 'commit.gpgsign=false', 'commit', '-qm', 'seed');
    const tree = path.join(fx.proj, '.worktrees', 'run-tree');
    const added = gitDid(fx.proj, ['worktree', 'add', tree, '-b', 'run-tree']);
    fs.writeFileSync(path.join(tree, 'app.js'), MANY);
    fs.writeFileSync(path.join(fx.proj, 'app.js'), MANY);
    const named = fx.put('other-repo/notes.txt');
    const unnamed = fx.put('other-repo/other.txt');
    const s = session(fx, [...added, ...editCall(fx.proj, path.join(tree, 'app.js'))], { prompt: `read \`${named}\`. Then tell me what it says` });
    const rm = path.join(hooks, 'guard-catastrophic-rm.js');
    const outside = path.join(hooks, 'guard-cross-project-write.js');
    // The install holds preferences docs, so the session's first git write is handed them once; take that hold first.
    verdict(fx, rm, s, bash('git reset --hard'), { cwd: tree });
    return [verdict(fx, rm, s, bash('git reset --hard'), { cwd: tree }), verdict(fx, rm, s, bash('git reset --hard')),
        verdict(fx, outside, s, readTool(named)), verdict(fx, outside, s, readTool(unnamed))];
}

for (const route of ['copy', 'plugin'])
{
    test(`update over v3.28.0, ${route} route: both pass routes work and the user's own settings stay`, skipWithout('v3.28.0'), () =>
    {
        const old = releaseExport('v3.28.0') ?? ROOT;
        const { steps, outs } = seedRun<null, Step>(['install', 'update'], SEL, {
            plugins: PLUGINS, seed: [installerOf(old), installerOf(ROOT)], source: [old, ROOT],
            args: [['--scope', 'local'], ['--scope', 'local', '--installed-only']],
            env: route === 'copy' ? { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' } : {},
            each: (proj, step): Step =>
            {
                const file = path.join(proj, '.claude', 'settings.local.json');
                if (step === 0)
                {
                    const held = JSON.parse(fs.readFileSync(file, 'utf8')) as Held;
                    held.spinnerTipsEnabled = false;
                    held.env = { ...held.env, ALFRED_CODE_HOOKS_OFF: OFF };
                    held.hooks = { ...held.hooks, PreToolUse: [...(held.hooks?.PreToolUse ?? []), OWN_HOOK] };
                    fs.writeFileSync(file, `${JSON.stringify(held, null, 2)}\n`);
                    return { before: JSON.stringify(held) };
                }
                const copies = path.join(proj, '.claude', 'hooks');
                const after = JSON.parse(fs.readFileSync(file, 'utf8')) as Held;
                return { after, modules: ['run-made.mts', 'prompt-asked.mts', 'run-messages.mts', 'run-made-rows.mts', 'own-lines.mts', 'guard-catastrophic-rm-trees.mts'].map((m) => fs.existsSync(path.join(copies, m))), got: behaviours(proj, route === 'copy' ? copies : path.join(ROOT, 'stack', 'hooks')) };
            },
        });
        const updated = steps[1] as Step;
        const after = updated.after as Held;
        assert.strictEqual(after.spinnerTipsEnabled, false, outs[1]);
        assert.ok(after.env?.['ALFRED_CODE_HOOKS_OFF']?.split(',').includes(OFF), `ALFRED_CODE_HOOKS_OFF stays (${after.env?.['ALFRED_CODE_HOOKS_OFF']})`);
        assert.ok(after.hooks?.PreToolUse?.some((h) => JSON.stringify(h) === JSON.stringify(OWN_HOOK)), 'the own hook stays');
        assert.deepStrictEqual(updated.modules, route === 'copy' ? [true, true, true, true, true, true] : [false, false, false, false, false, false], `the new modules\n${outs[1]}`);
        assert.deepStrictEqual(updated.got?.map((v) => v === '0'), [true, false, true, false], `${updated.got}`);
    });
}
