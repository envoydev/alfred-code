// The gate's acts: a run on a commit, the pre-push run, and the hook on or off.
import fs from 'node:fs';
import { parseArgs, parseLegs, readPrePush } from './args.mts';
import { EXIT, LEGS, NO_BRANCH } from './constants.mts';
import { installHook, uninstallHook } from './hook.mts';
import { runGate } from './run.mts';
import { unknownTestFiles } from './tests-arg.mts';
import type { Env, Options } from './types.mts';
import { git, tryGit } from './effects.mts';

export function configuredLegs(root: string, opts: Pick<Options, 'legs'>, env: Env = process.env): string[]
{
    if (opts.legs) return opts.legs;
    if (env.GATE_LEGS) return parseLegs(env.GATE_LEGS);
    const cfg = tryGit(root, ['config', '--get', 'gate.legs']);
    return cfg ? parseLegs(cfg) : LEGS;
}

async function gatePush(root: string, legs: string[], opts: Options): Promise<number>
{
    // A tag push names the tag object; the gate runs the commit under it, once per commit.
    const targets = new Map<string, { sha: string; branch: string; label: string }>();
    for (const t of readPrePush(fs.readFileSync(0, 'utf8')))
    {
        const sha = tryGit(root, ['rev-parse', '--verify', '--quiet', `${t.sha}^{commit}`]);
        if (sha && !targets.has(sha)) targets.set(sha, { ...t, sha });
    }
    for (const t of targets.values())
    {
        if (await runGate({ root, sha: t.sha, branch: t.branch, label: t.label, legs, force: opts.force, keep: opts.keep })) continue;
        console.log('\nalfred-gate: push stopped - fix the failure, or push once without the gate: git push --no-verify');
        return EXIT.failed;
    }
    return EXIT.clean;
}

// `argv` is what follows the script's name; the answer is the exit code.
export async function gateCommand(argv: string[]): Promise<number>
{
    const opts = parseArgs(argv);
    const root = git(process.cwd(), ['rev-parse', '--show-toplevel']);
    if (opts.installHook) { installHook(root); return EXIT.clean; }
    if (opts.uninstallHook) { uninstallHook(root); return EXIT.clean; }
    const legs = configuredLegs(root, opts);
    if (opts.prePush) return gatePush(root, legs, opts);
    const sha = git(root, ['rev-parse', '--verify', `${opts.ref}^{commit}`]);
    if (opts.tests)
    {
        const unknown = unknownTestFiles(opts.tests, new Set(git(root, ['ls-tree', '-r', '--name-only', sha]).split('\n')));
        if (unknown.length) throw new Error(`--tests takes test files of the commit, as repo paths (tests/<name>.test.mts); not one: ${unknown.join(', ')}`);
    }
    const branch = /^refs\/heads\/(.+)$/.exec(tryGit(root, ['rev-parse', '--symbolic-full-name', opts.ref]))?.[1] || NO_BRANCH;
    if (opts.ref === 'HEAD')
    {
        const dirty = tryGit(root, ['status', '--porcelain']).split('\n').filter(Boolean).length;
        if (dirty) console.log(`alfred-gate: ${dirty} uncommitted change(s), new files included, are NOT in the run - the gate tests the commit, as CI does`);
    }
    return (await runGate({ root, sha, branch, legs, force: opts.force, keep: opts.keep, tests: opts.tests })) ? EXIT.clean : EXIT.failed;
}
