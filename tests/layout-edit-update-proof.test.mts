// layout-edit-update-proof.test.mts - an update over a real v3.28.0 install (update-command rule: guard-layout-edit is a new hook, so the proof
// is that it reaches the install). On both hook routes the guard denies a hand split after the update and was not there before it.
import assert from 'node:assert';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { isolateHookSuite, verdictOf } from '../scripts/hook-test-env.mts';
import { releaseExport, seedRun, skipWithout } from '../scripts/seed-sandbox.mts';
isolateHookSuite({ ownTmp: true });

const ROOT = path.join(import.meta.dirname, '..');
const SEL = 'skill markdown-style\nhook guard-catastrophic-rm\nhook guard-cross-project-write\nhook guard-config-protection\n';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', version: '3.28.0', scope: 'project', enabled: true }]);
const installerOf = (dir: string): string => path.join(dir, 'scripts', 'install', 'alfred-code.js');

interface Step { copied: boolean; off: string; wired: boolean; verdict: ReturnType<typeof verdictOf> | null }

for (const route of ['copy', 'plugin'])
{
    test(`update over v3.28.0, ${route} route: the layout-edit guard is wired`, skipWithout('v3.28.0'), () =>
    {
        const old = releaseExport('v3.28.0') ?? ROOT;
        const { steps, outs } = seedRun<null, Step>(['install', 'update'], SEL, {
            plugins: PLUGINS, seed: [installerOf(old), installerOf(ROOT)], source: [old, ROOT],
            args: [['--scope', 'local'], ['--scope', 'local', '--installed-only']],
            env: route === 'copy' ? { ALFRED_CODE_HOOKS_VIA_PLUGIN: 'false' } : {},
            each: (proj, step): Step =>
            {
                const settings = JSON.parse(fs.readFileSync(path.join(proj, '.claude', 'settings.local.json'), 'utf8')) as { env?: Record<string, string>; hooks?: unknown };
                const hooks = path.join(proj, '.claude', 'hooks');
                const copied = fs.existsSync(path.join(hooks, 'guard-layout-edit.js'));
                // the file dispatcher the route runs: the copy in the project, or the plugin's own
                const dispatcher = path.join(route === 'copy' ? hooks : path.join(ROOT, 'stack', 'hooks'), 'file-guards.js');
                // a session per step: the same edit sent twice in one passes
                const payload = { session_id: `up-${route}-${step}`, hook_event_name: 'PreToolUse', tool_name: 'Edit', cwd: proj,
                    tool_input: { file_path: path.join(proj, 'a.ts'), old_string: 'const a = f(1);', new_string: 'const a =\n  f(1);' } };
                const run = copied || route === 'plugin'
                    ? spawnSync(process.execPath, [dispatcher], { input: JSON.stringify(payload), encoding: 'utf8', env: { ...process.env, CLAUDE_PROJECT_DIR: proj, ALFRED_CODE_HOOKS_OFF: settings.env?.ALFRED_CODE_HOOKS_OFF ?? '' } })
                    : null;
                return { copied, off: settings.env?.ALFRED_CODE_HOOKS_OFF ?? '', wired: JSON.stringify(settings.hooks ?? {}).includes('file-guards.js'),
                    verdict: run ? verdictOf(run) ?? null : null };
            },
        });
        const [before, after] = steps as [Step, Step];
        if (route === 'copy')
        {
            assert.strictEqual(before.copied, false);
            assert.ok(after.copied, outs[1]);
            assert.ok(after.wired, 'the dispatcher row is wired');
        }
        assert.ok(!after.off.split(',').includes('guard-layout-edit'), after.off);
        assert.strictEqual(after.verdict, 'deny', outs[1]);
    });
}
