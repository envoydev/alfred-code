// Runs one hook for a suite with the env and the folder a case names: `spawned` in a node of its own, `inProcess` in this one.
// `runHook` is the spawned run, since the suites that call it hundreds of times do not await it and an in-process run has to. The
// in-process run is the faster: guard-stop-fresh takes 139 s spawned and 35 s in-process (2026-12-06). It wins nothing on a hook
// whose time is its own git calls.
//
// `inProcess` goes through `runGuard` (stack/hooks/shell-guards-runner.mts), the runner production uses for the shell guards: the
// payload on fd 0, process.exit ending the hook where it stands, stdout and stderr captured, argv and env put back. The hook's own
// command file is evaluated afresh on each run. The modules it imports are not: a process evaluates an ES module once, so what one
// keeps at module level carries over to the next call.
// hook-inprocess.test.mts holds the two answers equal on a sample of payloads.
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);

export const HOOKS = path.join(import.meta.dirname, '..', 'stack', 'hooks');

interface HookRunOptions { env?: NodeJS.ProcessEnv; cwd?: string }
interface HookAnswer<Status> { status: Status; stdout: string; stderr: string }

const stdinOf = (payload: unknown): string => (typeof payload === 'string' ? payload : JSON.stringify(payload));

function dropLoadedHooks(): void
{
    for (const key of Object.keys(require.cache)) if (key.startsWith(HOOKS + path.sep)) delete require.cache[key];
}

function setEnv(to: NodeJS.ProcessEnv): void
{
    // A copy first: `to` can be process.env itself, which the deletes would empty.
    const values = { ...to };
    for (const key of Object.keys(process.env)) delete process.env[key];
    Object.assign(process.env, values);
}

/**
 * Runs a hook in this process.
 * @param hook - The hook's entry, a path from the hooks folder or an absolute one.
 * @param payload - What the hook reads on stdin: a string as it is, anything else as JSON.
 * @returns The answer a spawned run gives.
 * @throws An Error where the hook threw or ran on past its exit: a process could do neither unseen.
 */
export async function inProcess(hook: string, payload: unknown, { env = process.env, cwd = process.cwd() }: HookRunOptions = {}): Promise<HookAnswer<number>>
{
    dropLoadedHooks();
    // Loaded here, not at the top: the hooks' prelude applies a project's variables to process.env as it loads.
    const { runGuard } = await import('../stack/hooks/shell-guards-command.mts');
    const savedEnv = { ...process.env };
    const savedCwd = process.cwd();
    let r;
    try
    {
        setEnv(env);
        process.chdir(cwd);
        r = await runGuard(path.resolve(HOOKS, hook), Buffer.from(stdinOf(payload)));
    }
    finally
    {
        process.chdir(savedCwd);
        setEnv(savedEnv);
        dropLoadedHooks();
    }
    if (r.error)
    {
        const stack = typeof r.error === 'object' && r.error !== null && 'stack' in r.error ? r.error.stack : undefined;
        throw new Error(`${hook} threw in-process: ${stack || r.error}`);
    }
    if (r.swallowed) throw new Error(`${hook} ran on past its exit in-process - a catch around process.exit (stderr: ${r.stderr.slice(0, 300)})`);
    return { status: r.code, stdout: r.stdout, stderr: r.stderr };
}

/** Runs a hook in a node of its own; the arguments are inProcess's. */
export function spawned(hook: string, payload: unknown, { env = process.env, cwd = process.cwd() }: HookRunOptions = {}): HookAnswer<number | null>
{
    const r = spawnSync(process.execPath, [path.resolve(HOOKS, hook)], { input: stdinOf(payload), encoding: 'utf8', env, cwd });
    return { status: r.status, stdout: r.stdout, stderr: r.stderr };
}

export const runHook = spawned;
