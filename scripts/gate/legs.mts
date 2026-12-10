// The mac and linux legs and the files a leg travels with.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import type { Context, LegRun } from './run-types.mts';
import { findNode } from './host.mts';
import { runProcess } from './leg-process.mts';

// The leg travels as two files: gate-leg.mts and the one spawn helper it starts commands through.
export function copyLeg(dir: string): void
{
    fs.mkdirSync(path.join(dir, 'install'), { recursive: true, mode: 0o755 });
    for (const rel of ['gate-leg.mts', path.join('install', 'runtime.mts')])
    {
        fs.copyFileSync(path.join(import.meta.dirname, '..', rel), path.join(dir, rel));
        fs.chmodSync(path.join(dir, rel), 0o644);
    }
}

export function writeLegFiles(dir: string, leg: string, cfg: object): string
{
    const cfgPath = path.join(dir, `${leg}.json`);
    fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2));
    fs.chmodSync(cfgPath, 0o644);
    return cfgPath;
}

export async function legMac(ctx: Context): Promise<LegRun>
{
    if (process.platform !== 'darwin') return { reasons: [`the mac leg runs natively and this host is ${process.platform}`] };
    const node = findNode(ctx.nodeMajor);
    // outside the temp tree, as a runner's checkout is; one gate per machine, so any clone already
    // there is a dead run's
    const work = path.join(os.homedir(), 'Library', 'Caches', 'alfred-gate', ctx.id);
    fs.rmSync(path.dirname(work), { recursive: true, force: true });
    if (!ctx.legCfg.keep) ctx.cleanups.push(() => fs.rmSync(work, { recursive: true, force: true }));
    const cfg = writeLegFiles(ctx.runDir, 'mac', { ...ctx.legCfg, bundle: ctx.bundle, work });
    const env = { ...process.env, PATH: `${path.dirname(node.bin)}${path.delimiter}${process.env.PATH || ''}` };
    const note = node.matches ? '' : `node ${process.version}, not the v${ctx.nodeMajor} ci.yml pins (none found under nvm or Homebrew)`;
    return { note, ...(await runProcess('mac', node.bin, [ctx.legScript, cfg], { env: ctx.cleanEnv(env), log: ctx.log('mac') })) };
}

export async function legLinux(ctx: Context): Promise<LegRun>
{
    if (!rt.which('docker')) return { reasons: ['docker is not installed'] };
    try { rt.execCommand('docker', ['info', '--format', '{{.ServerVersion}}'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 20000 }); }
    catch { return { reasons: ['docker is not running - start Docker Desktop, or drop the leg with --legs'] }; }
    writeLegFiles(ctx.runDir, 'linux', { ...ctx.legCfg, bundle: '/gate/repo.bundle', work: `/home/node/alfred-gate-${ctx.id}` });
    const name = `alfred-gate-${ctx.id}-linux`;
    const args = ['run', '--rm', '--init', '--name', name, '--user', 'node', '-v', `${ctx.runDir}:/gate:ro`, '-w', '/home/node',
        `node:${ctx.nodeMajor || 'lts'}`, 'node', '/gate/gate-leg.mts', '/gate/linux.json'];
    const onKill = () => { try { rt.execCommand('docker', ['kill', name], { stdio: 'ignore' }); } catch { /* already gone */ } };
    return runProcess('linux', 'docker', args, { env: ctx.cleanEnv(process.env), log: ctx.log('linux'), onKill });
}
