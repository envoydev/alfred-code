// Time bounds count CPU, not the clock: a loaded machine stretches the clock and not the work.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const used = (from?: NodeJS.CpuUsage): number => { const u = process.cpuUsage(from); return (u.user + u.system) / 1000; };

// The CPU of code run in this process, in ms.
export function cpuMs(run: () => unknown): number
{
    const from = process.cpuUsage();
    run();
    return used(from);
}

// The CPU a node hook uses in its own process, in ms, its start included. `run` spawns it synchronously with an env built from
// `process.env` at the call, or adds the two variables it is handed where its env is scrubbed. The hook writes its count at
// exit; a node child of its own exits first and is written over.
export function hookCpuMs(run: (env: Record<string, string>) => unknown): number
{
    const out = path.join(os.tmpdir(), `alfred-cpu-${process.pid}`);
    const report = 'import fs from "node:fs"; process.on("exit", () => { const u = process.cpuUsage(); fs.writeFileSync(process.env.ALFRED_TEST_CPU, String((u.user + u.system) / 1000)); });';
    const before = process.env.NODE_OPTIONS;
    const env = { NODE_OPTIONS: `${before ?? ''} --import=data:text/javascript,${encodeURIComponent(report)}`.trim(), ALFRED_TEST_CPU: out };
    Object.assign(process.env, env);
    fs.rmSync(out, { force: true });
    try
    {
        run(env);
        assert.ok(fs.existsSync(out), 'no CPU report: the hook was killed at its time limit, or ran with no env of this call');
        return Number(fs.readFileSync(out, 'utf8'));
    }
    finally
    {
        if (before === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = before;
        delete process.env.ALFRED_TEST_CPU;
        fs.rmSync(out, { force: true });
    }
}
