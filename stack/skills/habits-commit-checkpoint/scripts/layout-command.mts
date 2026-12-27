#!/usr/bin/env node
// layout-command.mts - name, and put back, the hunks of a commit set that change layout alone against HEAD, run through layout.js.
// Usage, from the project (any folder of its repo):
//   node layout.js check [--paths <path>...]      names each such hunk of the index plus the changes under --paths (with neither, every tracked change)
//   node layout.js restore --paths <file>...      puts them back to HEAD's text in the working tree, and in the index where the file is staged
// restore puts back EVERY layout-only hunk of the files named. It saves each file as it was under <data root>/state/layout/ first, writes no
// file that changed on disk since it was read, writes nothing where the project formats or checks whole files at commit or in CI (it names the
// file that says so), and refuses in the middle of a merge, cherry-pick, revert or rebase. There is no --force.
// A file that cannot be read whole is named `not judged`. Copies past 30 days are removed on each run.
// Exit 0 = done, or nothing to name; 1 = check named a hunk; 2 = refused (the reason on stderr), or a file could not be written.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Refusal } from './receipt-args.mts';
import { locate, print, shownPath } from './receipt-effects.mts';
import { applyRestore, findChecks, formatProof, planRestore, sweepSaved } from './layout-effects.mts';

const ENTRY_FILE = fileURLToPath(new URL('./layout.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);
const USAGE = 'usage: layout.js check [--paths <path>...] | layout.js restore --paths <file>...';

function parse(argv: string[]): { verb: string; paths: string[] }
{
    const [verb, flag, ...paths] = argv;
    if ((verb !== 'check' && verb !== 'restore') || (flag !== undefined && flag !== '--paths') || (flag === '--paths' && !paths.length)
        || (verb === 'restore' && !paths.length) || paths.some((p) => p.startsWith('--'))) throw new Refusal(USAGE);
    return { verb, paths };
}

const nameUnjudged = (unjudged: Set<string>): void => { for (const file of unjudged) print(`not judged: ${file}\n`); };

function check(paths: string[]): number
{
    const ctx = locate();
    sweepSaved(ctx);
    const unjudged = new Set<string>();
    const found = findChecks(ctx, paths, unjudged);
    for (const hunk of found) print(`${hunk.file}:${hunk.line} layout only\n${hunk.shown}`);
    nameUnjudged(unjudged);
    if (!found.length) print('no layout-only hunk\n');
    return found.length ? 1 : 0;
}

function restore(paths: string[]): number
{
    const ctx = locate();
    sweepSaved(ctx);
    const unjudged = new Set<string>();
    const plans = planRestore(ctx, paths, unjudged);
    nameUnjudged(unjudged);
    const proof = formatProof(ctx, paths);
    if (proof) { print(`restore writes nothing: ${proof} formats or checks whole files, so its formatter decides the layout\n`); return 0; }
    if (!plans.length) { print('no layout-only hunk - nothing written\n'); return 0; }
    const { written, skipped, failed } = applyRestore(ctx, plans, (saved) => print(`saved: ${shownPath(saved)}\n`));
    for (const { file, sides } of written) print(`restored: ${file} (${sides})\n`);
    for (const file of skipped) print(`changed on disk since it was read, not written: ${file}\n`);
    for (const { file, side, reason } of failed) print(`not written: ${file} (${side}) - ${reason}\n`);
    return failed.length ? 2 : 0;
}

if (IS_MAIN)
{
    try
    {
        const { verb, paths } = parse(process.argv.slice(2));
        process.exitCode = verb === 'check' ? check(paths) : restore(paths);
    }
    catch (e)
    {
        if (!(e instanceof Refusal)) throw e;
        process.stderr.write(`layout: ${e.message}\n`);
        process.exitCode = 2;
    }
}
