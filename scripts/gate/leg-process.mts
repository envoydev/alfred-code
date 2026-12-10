// One leg's process: spawn, log, time limit.
import fs from 'node:fs';
import { RESULT, STEP } from '../gate-leg.mts';
import { LEG_TIMEOUT_MS } from './constants.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import type { LegName, Env, LegResult } from './run-types.mts';
import { fmtMs } from './util.mts';

// Spawns one leg's process, writes everything it prints to the leg's log, reports each step as it
// starts, and resolves with the leg's own RESULT line (null when it never printed one) and whether its own
// timer killed it.
export function runProcess(leg: LegName, cmd: string, args: string[], { env, log, onKill, timeoutMs = LEG_TIMEOUT_MS[leg] }: { env?: Env; log: string; onKill?: () => void; timeoutMs?: number }): Promise<{ code: number | null; result: LegResult | null; timedOut: boolean; limitMs: number }>
{
    return new Promise(resolve => {
        const out = fs.createWriteStream(log);
        const child = rt.spawnCommandAsync(cmd, args, { env, stdio: ['ignore', 'pipe', 'pipe'] });
        let result: LegResult | null = null;
        let buf = '';
        let timedOut = false;
        const timer = setTimeout(() => { timedOut = true; out.write(`\n[gate] ${leg} timed out after ${fmtMs(timeoutMs)}\n`); kill(); }, timeoutMs);
        const kill = () => { if (onKill) onKill(); child.kill('SIGTERM'); };
        child.stdout.on('data', d => {
            out.write(d);
            buf += d;
            let nl: number;
            while ((nl = buf.indexOf('\n')) >= 0)
            {
                const line = buf.slice(0, nl).replace(/\r$/, '');
                buf = buf.slice(nl + 1);
                if (line.startsWith(STEP)) console.log(`  [${leg}] ${line.slice(STEP.length)}`);
                else if (line.startsWith(RESULT)) { try { result = JSON.parse(line.slice(RESULT.length)); } catch { /* reported as no result */ } }
            }
        });
        child.stderr.on('data', d => out.write(d));
        child.on('error', err => out.write(`\n[gate] ${cmd}: ${err.message}\n`));
        child.on('close', code => { clearTimeout(timer); out.end(() => resolve({ code, result, timedOut, limitMs: timeoutMs })); });
        runProcess.active.add(kill);
        child.on('close', () => runProcess.active.delete(kill));
    });
}
runProcess.active = new Set<() => void>();
