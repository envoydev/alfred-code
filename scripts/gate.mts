#!/usr/bin/env node
// The local CI gate: the lint and test workflows run here, on all three operating systems, before a
// push spends a CI run on them.
//
// Why it exists: CI is the only place the Windows leg ran, so a Windows-only failure surfaced 10-30
// minutes after a push and cost a fix-push-wait cycle each time. Here the legs run on one machine against the
// COMMITTED tree, checked out the way ci.yml checks it out. The mac and linux legs run in parallel; the win leg
// wakes and stages the VM beside them, and its run waits for both, so it has the host's cores to itself:
//   mac    native, on the Node major ci.yml pins (found under nvm or Homebrew; else the current node, flagged)
//   linux  a `node:<major>` container, as its unprivileged `node` user (a runner is not root)
//   win    a Parallels VM through `prlctl exec` as SYSTEM - elevated like a runner, which may create
//          symlinks, and reachable before anyone logs on - the bundle passed over a host shared folder;
//          the VM is started or resumed for the run and put back the way it was found
// Each leg runs `scripts/gate-leg.mts` (checkout, npm install, lint, test) and passes only when tests
// actually ran and none failed - see that file for the verdict.
//
// A pass is stamped per commit (`<git dir>/alfred-gate/pass/<sha>.json`), so a push right after a
// manual gate does not run it twice. Logs: `<git dir>/alfred-gate/logs/`.
//
//   npm run gate [-- --legs mac,linux,win] [--ref <rev>] [--force] [--keep] [--tests <file,...>]
// --tests runs only those test files on each leg (a VM-only failure read in minutes, not a 40-minute run); such a
// partial run never skips on a commit's pass stamp and never writes one.
//   node scripts/gate.mts --pre-push <remote> <url>     (the pre-push hook; reads the ref lines on stdin)
//   node scripts/gate.mts --install-hook | --uninstall-hook
// Local config (never tracked): `git config gate.windowsVm '<Parallels VM name>'`, `git config gate.legs mac,linux`;
// GATE_LEGS and GATE_WINDOWS_VM override them for one run.
import fs, { existsSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { unknownTestFiles } from './gate/tests-arg.mts';
import { hostShares } from './gate/workers.mts';
import type { LegRunner, Verdict, Context, LegRun, Options, Env } from './gate/run-types.mts';
import { legMac, legLinux, copyLeg } from './gate/legs.mts';
import { legWin } from './gate/leg-win.mts';
import { git, passedLegs, tryGit, stamp, readFile, fmtMs, prune } from './gate/util.mts';
import { skipsOnStamp, cleanEnv, legVerdict, nodeSkew, summaryLine, tail, stampsPass } from './gate/verdict.mts';
import { takeLock } from './gate/lock.mts';
import { ciNodeMajor, safeList } from './gate/host.mts';
import { runProcess } from './gate/leg-process.mts';
import { KEEP_PASS_STAMPS, KEEP_LOG_RUNS, LEGS, HOOKS_PATH } from './gate/run-constants.mts';
import { parseLegs, parseArgs, readPrePush } from './gate/args.mts';
export { LEGS, VM_GATE_DIR, WAKE, RESTORE } from './gate/run-constants.mts';
export { parseArgs, parseLegs, readPrePush } from './gate/args.mts';
export { ciNodeMajor, findNode, vmShare, winPaths } from './gate/host.mts';
export { takeLock } from './gate/lock.mts';
export { runProcess } from './gate/leg-process.mts';
export { isolated, restoreVm, downReason } from './gate/vm.mts';
export { cleanEnv, legVerdict, nodeSkew, stampsPass, skipsOnStamp } from './gate/verdict.mts';

const require = createRequire(import.meta.url);

const LEG_RUNNERS: Record<string, LegRunner> = { mac: legMac, linux: legLinux, win: legWin };

// `branch` is what the clone checks out (a tag push gets a placeholder); `label` is what the run prints.
async function runGate({ root, sha, branch, label = branch, legs, force, keep, tests = null }: { root: string; sha: string; branch: string; label?: string; legs: string[]; force: boolean; keep: boolean; tests?: string[] | null }): Promise<boolean>
{
    const commonDir = path.resolve(root, git(root, ['rev-parse', '--git-common-dir']));
    const gateDir = path.join(commonDir, 'alfred-gate');
    const short = sha.slice(0, 10);
    if (skipsOnStamp({ force, tests }))
    {
        const passed = passedLegs(gateDir, sha);
        if (legs.every(l => passed.has(l)))
        {
            console.log(`alfred-gate: ${label} @ ${short} already passed on ${legs.join(', ')} - skipped (--force reruns it)`);
            return true;
        }
    }
    const mainRef = branch === 'main' ? null
        : ['refs/remotes/origin/main', 'refs/heads/main'].find(r => tryGit(root, ['rev-parse', '--verify', '--quiet', r]));
    if (branch !== 'main' && !mainRef) throw new Error('no main branch here (refs/remotes/origin/main or refs/heads/main) - ci.yml needs one');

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
        nodeMajor: ciNodeMajor(readFile(path.join(root, '.github', 'workflows', 'ci.yml'))),
        legScript: path.join(runDir, 'gate-leg.mts'),
        bundle: path.join(runDir, 'repo.bundle'),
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
    const onSignal = (sig: string) => { console.log(`\nalfred-gate: ${sig} - stopping the legs and putting things back`); cleanup(); process.exit(130); };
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
            let r: LegRun;
            try
            {
                const runner = LEG_RUNNERS[leg];
                if (!runner) throw new Error(`no runner for the leg '${leg}'`);
                r = await runner(ctx);
            }
            catch (err) { r = { reasons: [(err instanceof Error && err.message) || String(err)] }; }
            const v = legVerdict(leg, r);
            console.log(`  [${leg}] ${v.ok ? 'PASS' : 'FAIL'}`);
            return v;
        });
        const verdicts = await Promise.all(runs);
        nodeSkew(verdicts, ctx.nodeMajor);
        console.log(`\nalfred-gate: ${label} @ ${short} - ${fmtMs(Date.now() - started)}`);
        for (const v of verdicts)
        {
            console.log(summaryLine(v));
            if (v.note) console.log(`         note: ${v.note}`);
            if (v.result?.missing?.length) console.log(`         note: no ${v.result.missing.join(', ')} here - the tests that need it skip or fail where CI runs them`);
            if (v.ok) continue;
            if (v.result) for (const r of v.reasons) console.log(`         ${r}`);
            for (const name of v.result?.failed || []) console.log(`         not ok - ${name}`);
            const testFailed = v.result?.failed?.length;
            if (fs.existsSync(ctx.log(v.leg)))
            {
                if (!testFailed) console.log(tail(ctx.log(v.leg)).replace(/^/gm, '         | '));
                console.log(`         log: ${ctx.log(v.leg)}`);
            }
        }
        const ok = verdicts.every(v => v.ok);
        if (stampsPass({ ok, tests }))
        {
            const passDir = path.join(gateDir, 'pass');
            fs.mkdirSync(passDir, { recursive: true });
            const legsPassed = [...new Set([...passedLegs(gateDir, sha), ...legs])];
            fs.writeFileSync(path.join(passDir, `${sha}.json`), JSON.stringify({ legs: legsPassed, branch, at: new Date().toISOString() }) + '\n');
            pruneByTime(passDir, KEEP_PASS_STAMPS);
        }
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

function pruneByTime(dir: string, keep: number): void
{
    const entries = safeList(dir).map(e => ({ e, t: fs.statSync(path.join(dir, e)).mtimeMs })).sort((a, b) => a.t - b.t);
    for (const { e } of entries.slice(0, Math.max(0, entries.length - keep))) fs.rmSync(path.join(dir, e), { force: true });
}

export function configuredLegs(root: string, opts: Pick<Options, 'legs'>, env: Env = process.env): string[]
{
    if (opts.legs) return opts.legs;
    if (env.GATE_LEGS) return parseLegs(env.GATE_LEGS);
    const cfg = tryGit(root, ['config', '--get', 'gate.legs']);
    return cfg ? parseLegs(cfg) : LEGS;
}

// core.hooksPath may name the hooks folder relatively (what --install-hook writes) or by its absolute path (a hand-set
// or older spelling); both are the gate's own hook, so install keeps it and uninstall unsets it.
function ownsHooksPath(root: string, current: string): boolean
{
    return !!current && path.resolve(root, current) === path.resolve(root, HOOKS_PATH);
}

export function installHook(root: string): void
{
    const commonDir = path.resolve(root, git(root, ['rev-parse', '--git-common-dir']));
    const current = tryGit(root, ['config', '--get', 'core.hooksPath']);
    if (current && !ownsHooksPath(root, current)) throw new Error(`core.hooksPath is already '${current}' - not replacing it; call scripts/git-hooks/pre-push from there instead`);
    const own = safeList(path.join(commonDir, 'hooks')).filter(f => !f.endsWith('.sample'));
    git(root, ['config', 'core.hooksPath', HOOKS_PATH]);
    console.log(`alfred-gate: pre-push hook on (core.hooksPath = ${HOOKS_PATH}) - every push runs the gate first; skip one with git push --no-verify`);
    if (own.length) console.log(`  note: ${own.join(', ')} in .git/hooks no longer run`);
    if (!tryGit(root, ['config', '--get', 'gate.windowsVm'])) console.log(`  the win leg needs: git config gate.windowsVm '<Parallels VM name>'`);
}

export function uninstallHook(root: string): void
{
    if (!ownsHooksPath(root, tryGit(root, ['config', '--get', 'core.hooksPath']))) { console.log('alfred-gate: the pre-push hook is not on'); return; }
    git(root, ['config', '--unset', 'core.hooksPath']);
    console.log('alfred-gate: pre-push hook off');
}

async function main(argv: string[]): Promise<number>
{
    const opts = parseArgs(argv);
    const root = git(process.cwd(), ['rev-parse', '--show-toplevel']);
    if (opts.installHook) { installHook(root); return 0; }
    if (opts.uninstallHook) { uninstallHook(root); return 0; }
    const legs = configuredLegs(root, opts);
    if (opts.prePush)
    {
        // A tag push names the tag object; the gate runs the commit under it, once per commit.
        const targets = new Map();
        for (const t of readPrePush(fs.readFileSync(0, 'utf8')))
        {
            const sha = tryGit(root, ['rev-parse', '--verify', '--quiet', `${t.sha}^{commit}`]);
            if (sha && !targets.has(sha)) targets.set(sha, { ...t, sha });
        }
        for (const t of targets.values())
        {
            if (await runGate({ root, sha: t.sha, branch: t.branch, label: t.label, legs, force: opts.force, keep: opts.keep })) continue;
            console.log('\nalfred-gate: push stopped - fix the failure, or push once without the gate: git push --no-verify');
            return 1;
        }
        return 0;
    }
    const sha = git(root, ['rev-parse', '--verify', `${opts.ref}^{commit}`]);
    if (opts.tests)
    {
        const unknown = unknownTestFiles(opts.tests, new Set(git(root, ['ls-tree', '-r', '--name-only', sha]).split('\n')));
        if (unknown.length) throw new Error(`--tests takes test files of the commit, as repo paths (scripts/<name>.test.mts); not one: ${unknown.join(', ')}`);
    }
    const branch =/^refs\/heads\/(.+)$/.exec(tryGit(root, ['rev-parse', '--symbolic-full-name', opts.ref]))?.[1] || 'alfred-gate';
    if (opts.ref === 'HEAD')
    {
        const dirty = tryGit(root, ['status', '--porcelain']).split('\n').filter(Boolean).length;
        if (dirty) console.log(`alfred-gate: ${dirty} uncommitted change(s), new files included, are NOT in the run - the gate tests the commit, as CI does`);
    }
    return (await runGate({ root, sha, branch, legs, force: opts.force, keep: opts.keep, tests: opts.tests })) ? 0 : 1;
}

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    main(process.argv.slice(2)).then(code => process.exit(code), err => { console.error(`alfred-gate: ${err.message || err}`); process.exit(2); });
}
