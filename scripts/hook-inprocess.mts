// A hook run in THIS process (`inProcess`) or in a spawned node (`spawned`, which `runHook` is). The suites that drive one hook
// hundreds of times - guard-stop-fresh, guard-stop-closes, the audit-2026-11-03-guard-asks-* suites and
// guard-config-plugin-scopes - call `runHook`, and `runHook` SPAWNS every call: it is sync, as these suites call it, and
// an ES module cannot be evaluated
// afresh in this process. A hook module that is ES evaluates once whatever `require.cache` holds, so the reload below stops
// refreshing it, and `inProcess` is async (it awaits the fresh `import()` that `runGuard` does). Spawned against in-process,
// measured 2026-12-06: guard-stop-fresh 139 s against 35 s, guard-stop-closes 49 s against 15 s, audit-2026-11-03-guard-asks
// 20 s against 3 s, guard-config-plugin-scopes 3 s against 0 s. Earlier, with every hook CommonJS (measured 2026-11-03), a
// spawned node cost about 50ms on macOS (22ms of it node's own boot) and about six times that on the Windows runner;
// guard-stop-fresh.test.mts ran in 65.7s spawned and 14.6s in-process, guard-stop-closes.test.mts 13.8s and 6.2s. Not for a
// hook whose time is its own git calls: the commit gate's phrase matrix took 13.9s spawned and 13.4s in-process, so it
// stays spawned. guard-hooks.test.mts stays spawned too: its 23 stop-contract runs in-process saved 5.6s of 112.5s, and
// its other hooks run in-process stalled the suite past ten minutes.
//
// `inProcess` goes through shell-guards-command.mts `runGuard` - the runner production already uses for the ten shell guards:
// the hook's source compiled as the main module, the payload on fd 0, process.exit ending it where it stands, stdout and
// stderr captured, argv and env put back. Here each call also gets the cwd and env a spawn would have had and a fresh copy of
// every stack hook module, so no module-level state (a memo, a cache) carries from one call to the next. A hook that
// ran on past an exit, or threw, fails the call - a process could do neither unseen.
//
// HOOK_TEST_SPAWN is no longer read: every `runHook` call spawns. hook-inprocess.test.mts holds `inProcess` and the spawned
// answer equal on a sample of payloads, and each suite keeps spawned cases of its own, so the process boundary stays tested.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

export const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');

interface HookRunOptions { env?: NodeJS.ProcessEnv; cwd?: string }
interface HookAnswer<Status> { status: Status; stdout: string; stderr: string }

export async function inProcess(hook: string, payload: unknown, { env = process.env, cwd = process.cwd() }: HookRunOptions = {}): Promise<HookAnswer<number>>
{
    for (const key of Object.keys(require.cache)) if (key.startsWith(HOOKS + path.sep)) delete require.cache[key];
    const { runGuard } = require(path.join(HOOKS, 'shell-guards-command.mts')) as typeof import('../stack/hooks/shell-guards-command.mts');
    const savedEnv = { ...process.env };
    const savedCwd = process.cwd();
    // A copy first: `to` can be process.env itself (the default), which the deletes would empty.
    const setEnv = (to: NodeJS.ProcessEnv): void => { const values = { ...to }; for (const key of Object.keys(process.env)) delete process.env[key]; Object.assign(process.env, values); };
    setEnv(env);
    process.chdir(cwd);
    let r;
    try { r = await runGuard(path.resolve(HOOKS, hook), Buffer.from(typeof payload === 'string' ? payload : JSON.stringify(payload))); }
    finally
    {
        process.chdir(savedCwd);
        setEnv(savedEnv);
        for (const key of Object.keys(require.cache)) if (key.startsWith(HOOKS + path.sep)) delete require.cache[key];
    }
    if (r.error)
    {
        const stack = typeof r.error === 'object' && r.error !== null && 'stack' in r.error ? r.error.stack : undefined;
        throw new Error(`${hook} threw in-process: ${stack || r.error}`);
    }
    if (r.swallowed) throw new Error(`${hook} ran on past its exit in-process - a catch around process.exit (stderr: ${r.stderr.slice(0, 300)})`);
    return { status: r.code, stdout: r.stdout, stderr: r.stderr };
}

export function spawned(hook: string, payload: unknown, { env = process.env, cwd = process.cwd() }: HookRunOptions = {}): HookAnswer<number | null>
{
    const r = spawnSync(process.execPath, [path.resolve(HOOKS, hook)], { input: typeof payload === 'string' ? payload : JSON.stringify(payload), encoding: 'utf8', env, cwd });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

export const runHook = spawned;
