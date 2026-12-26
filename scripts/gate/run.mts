// One run of the gate over a commit: the bundle, the legs beside each other, the verdicts and the pass stamp.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fmtMs, stamp } from './clock-text.mts';
import { EXIT, KEEP_LOG_RUNS, LEG_FILES } from './constants.mts';
import { git, passedLegs, prune, tail, takeLock, tryGit, writeStamp } from './effects.mts';
import { ciNodeMajor } from './host.mts';
import { copyLeg, legLinux, legMac, legWin, runProcess } from './leg-effects.mts';
import type { Context, LegRun, LegRunner, RunOptions, Verdict } from './types.mts';
import { cleanEnv, legVerdict, nodeSkew, skipsOnStamp, stampsPass, summaryLine } from './verdict.mts';
import { hostShares } from './workers.mts';
import { readTextOrEmpty } from '../core/disk-reads.mts';

const LEG_RUNNERS: Record<string, LegRunner> = { mac: legMac, linux: legLinux, win: legWin };

function hasPassed(gateDir: string, sha: string, legs: string[]): boolean
{
    const passed = passedLegs(gateDir, sha);
    return legs.every((leg) => passed.has(leg));
}

// The ref a leg makes its local `main` from; null when the branch is main itself.
function mainRefOf(root: string, branch: string): string | null
{
    if (branch === 'main') return null;
    const found = ['refs/remotes/origin/main', 'refs/heads/main'].find((ref) => tryGit(root, ['rev-parse', '--verify', '--quiet', ref]));
    if (!found) throw new Error('no main branch here (refs/remotes/origin/main or refs/heads/main) - ci.yml needs one');
    return found;
}

async function runLeg(leg: string, ctx: Context): Promise<LegRun>
{
    try
    {
        const runner = LEG_RUNNERS[leg];
        if (!runner) throw new Error(`no runner for the leg '${leg}'`);
        return await runner(ctx);
    }
    catch (err) { return { reasons: [(err instanceof Error && err.message) || String(err)] }; }
}

// What the run prints of one leg: its summary, its notes and - for a red one - why, with the end of its log where no
// failed test names the cause.
function verdictLines(v: Verdict, log: string): string[]
{
    const missing = v.result?.missing ?? [];
    const failed = v.result?.failed ?? [];
    const lines = [summaryLine(v)];
    if (v.note) lines.push(`         note: ${v.note}`);
    if (missing.length) lines.push(`         note: no ${missing.join(', ')} here - the tests that need it skip or fail where CI runs them`);
    if (v.ok) return lines;
    if (v.result) for (const reason of v.reasons) lines.push(`         ${reason}`);
    for (const name of failed) lines.push(`         not ok - ${name}`);
    if (!fs.existsSync(log)) return lines;
    if (!failed.length) lines.push(tail(log).replace(/^/gm, '         | '));
    return [...lines, `         log: ${log}`];
}

// A signal ends the run inside this file, so it makes stdio blocking itself. The prelude puts a project's variables into process.env as
// it loads, so it is loaded in the call and never with this module, which the tests import through scripts/gate.mts.
export async function runGate({ root, sha, branch, label = branch, legs, force, keep, tests = null }: RunOptions): Promise<boolean>
{
    const { blockingStdio } = await import('../../stack/hooks/hook-prelude.mts');
    blockingStdio();
    const commonDir = path.resolve(root, git(root, ['rev-parse', '--git-common-dir']));
    const gateDir = path.join(commonDir, 'alfred-gate');
    const short = sha.slice(0, 10);
    if (skipsOnStamp({ force, tests }) && hasPassed(gateDir, sha, legs))
    {
        console.log(`alfred-gate: ${label} @ ${short} already passed on ${legs.join(', ')} - skipped (--force reruns it)`);
        return true;
    }
    const mainRef = mainRefOf(root, branch);
    const release = takeLock(root);
    const id = `${stamp()}-${short.slice(0, 8)}`;
    const logDir = path.join(gateDir, 'logs', id);
    fs.mkdirSync(logDir, { recursive: true });
    const runDir = fs.mkdtempSync(path.join(os.tmpdir(), 'alfred-gate-'));
    fs.chmodSync(runDir, 0o755);
    const gateRef = `refs/alfred-gate/${id}`;
    const shares = hostShares(os.availableParallelism(), legs);
    // the legs' verdicts, so the win leg can wait for the others; read only after a leg's first await, so `runs` is set
    let runs: Promise<Verdict>[] = [];
    const othersDone = (leg: string) => Promise.all(runs.filter((_, i) => legs[i] !== leg));
    const ctx: Context = {
        id, root, runDir, cleanups: [], cleanEnv, legs, othersDone, winWorkers: shares.win,
        nodeMajor: ciNodeMajor(readTextOrEmpty(path.join(root, '.github', 'workflows', 'ci.yml'))),
        legScript: path.join(runDir, LEG_FILES.legScript),
        bundle: path.join(runDir, LEG_FILES.bundle),
        log: (leg: string) => path.join(logDir, `${leg}.log`),
        // the mac and linux legs run together and split this machine's cores; the win leg's run waits for them and takes
        // the host's whole share (scripts/gate/workers.mts)
        legCfg: { gateRef, mainRef, branch, name: path.basename(root), keep, tests, concurrency: shares.others },
    };
    let cleaned = false;
    const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        for (const kill of runProcess.active) kill();
        for (const fn of ctx.cleanups.reverse()) { try { fn(); } catch { /* best effort */ } }
        tryGit(root, ['update-ref', '-d', gateRef]);
        fs.rmSync(runDir, { recursive: true, force: true });
        release();
    };
    const onSignal = (sig: string) => { console.log(`\nalfred-gate: ${sig} - stopping the legs and putting things back`); cleanup(); process.exit(EXIT.interrupted); };
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    try
    {
        git(root, ['update-ref', gateRef, sha]);
        git(root, ['bundle', 'create', '-q', ctx.bundle, gateRef, ...(mainRef ? [mainRef] : [])]);
        copyLeg(runDir);
        fs.chmodSync(ctx.bundle, 0o644);
        const started = Date.now();
        console.log(`alfred-gate: ${label} @ ${short} on ${legs.join(', ')} (Node ${ctx.nodeMajor || '?'} as ci.yml pins)${tests ? ` - PARTIAL: ${tests.join(', ')} only, no pass stamp` : ''}`);
        runs = legs.map(async (leg): Promise<Verdict> => {
            const v = legVerdict(leg, await runLeg(leg, ctx));
            console.log(`  [${leg}] ${v.ok ? 'PASS' : 'FAIL'}`);
            return v;
        });
        const verdicts = await Promise.all(runs);
        nodeSkew(verdicts, ctx.nodeMajor);
        console.log(`\nalfred-gate: ${label} @ ${short} - ${fmtMs(Date.now() - started)}`);
        for (const line of verdicts.flatMap((v) => verdictLines(v, ctx.log(v.leg)))) console.log(line);
        const ok = verdicts.every(v => v.ok);
        if (stampsPass({ ok, tests })) writeStamp(gateDir, sha, branch, legs);
        return ok;
    }
    finally
    {
        cleanup();
        process.removeListener('SIGINT', onSignal);
        process.removeListener('SIGTERM', onSignal);
        prune(path.join(gateDir, 'logs'), KEEP_LOG_RUNS);
    }
}
