// TEST HELPER (not shipped): a root project and a git child below it, each run by the installer in one sandbox, so a suite
// states the steps - which project, which action, which picks - and reads what each left behind.
import fs from 'node:fs';
import path from 'node:path';
import { seedRun } from '../scripts/seed-sandbox.mts';
import * as wsLib from '../scripts/install/workspace.mts';
import * as rt from '../scripts/install/runtime.mts';

// One step of `runSteps`.
interface WorldStep
{
    at: string;
    act: 'install' | 'update';
    sel: string;
    before?: (work: string) => void;
    after?: (work: string) => unknown;
}

export const SOURCE = path.join(import.meta.dirname, '..');
export const CHILD = 'api';
export const TOP = '.';
const PLUGINS = JSON.stringify([{ id: 'alfred-code@envoydev', enabled: true, scope: 'user' }]);

export const at = (work: string, rel = TOP): string => path.join(work, 'ws', ...(rel === TOP ? [] : [rel]));
const acct = (work: string) => ({ CLAUDE_CONFIG_DIR: path.join(work, 'acct'), ALFRED_CODE_WORKSPACE: '1' });
// The two projects record each other: the child names the parent, the parent lists the child.
export const join = (work: string): void =>
{
    // @ts-expect-error - writeWorkspace takes no `env` option (it is ignored); dropping the argument would remove this
    if (!wsLib.writeWorkspace(at(work, CHILD), (m: unknown) => wsLib.setParent(m, '..'), { env: acct(work) }).ok) throw new Error('child record not written');
    // @ts-expect-error - writeWorkspace takes no `env` option (it is ignored); dropping the argument would remove this
    if (!wsLib.writeWorkspace(at(work), (m: unknown) => wsLib.addChild(m, CHILD), { env: acct(work) }).ok) throw new Error('root record not written');
};
// The root forgets the child: the child's own record still names the root, which no longer lists it back.
export const demote = (work: string): void => fs.rmSync(path.join(at(work), '.alfred', 'workspace.json'), { force: true });

// `steps`: { at, act ('install' | 'update'), sel (the selection file's text), before(work), after(work) -> read back }.
export function runSteps(steps: WorldStep[])
{
    return seedRun(steps.map((s) => s.act), '', {
        plugins: PLUGINS, source: steps.map(() => SOURCE),
        cwds: steps.map((s) => path.join('ws', ...(s.at === TOP ? [] : [s.at]))),
        env: steps.map(() => ({ ALFRED_CODE_WORKSPACE: '1' })),
        args: steps.map((s, i) => (repo: string, work: string) =>
        {
            if (s.before) s.before(work);
            const sel = path.join(work, `sel-${i}.txt`);
            fs.writeFileSync(sel, s.sel);
            return ['--selection', sel, ...(s.act === 'update' ? ['--installed-only'] : [])];
        }),
        prepare: (repo: string, work: string) =>
        {
            fs.mkdirSync(at(work, CHILD), { recursive: true });
            rt.execCommand('git', ['init', '-q', at(work, CHILD)]);
            fs.writeFileSync(path.join(at(work, CHILD), '.gitignore'), '.claude/\n.alfred/\n');   // git ignores the folders, so each kind is linked from a store
        },
        each: (repo: string, i: number) => { const step = steps[i]; return step?.after ? step.after(path.dirname(repo)) : null; },
    });
}
