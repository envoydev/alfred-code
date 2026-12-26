#!/usr/bin/env node
// The shared apply chain of `/alfred-code:configure` (steps 10 and 11) and `/alfred-code:validate` (steps 10 and 11), as script calls.
//
//   node scripts/apply-plan.js check --repo <snapshot> --selection <raw.json|final.json> [--hooks-answered] [--graph <file>] [--grouped]
//   node scripts/apply-plan.js plan  --repo <snapshot> --installed <installed.json> --selection <selection.txt> --picked <final.json>
//        --scope <scope> --delta-out <file> [--root <project>] [answer flags]
//   node scripts/apply-plan.js report --for configure|validate --log <install.log> --delta <delta.out>
//   node scripts/apply-plan.js final --installed <installed.json> --accepted <accepted.txt> --out <final.json>
//
// `check` closes the selection as `stack-select --emit --check` does, writes `selection.txt` beside its input (nothing else) and prints the
// prerequisite report, then a `blocker:` line per unmet blocker; `--grouped` adds, after those, the closed selection by category with each
// closure add marked `(added: <reason>)`. `plan` runs the `derive-state --delta` derivation, writes the raw delta lines to `--delta-out`
// (nothing else) and prints `nothing to apply`, or `run:` with the one installer argv quoted for Bash, then the `kept-off` and `keep-parked`
// lines. The argv keeps its `$TMP` unexpanded, in the one literal form the run-dir gate matches.
// The answers the argv rests on are flags of the one `plan` call; `--keep-pins`, `--memory-copy` alone and `--kept-for-child` never make the run.
// `report` prints the post-check lines of the installer's log each body shows, each with its own pattern set.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseArgs } from './apply-plan/arguments.mts';
import { EXIT, MODE } from './apply-plan/constants.mts';
import { check, final, plan, report } from './apply-plan/effects.mts';
import { AcceptedLineError } from './apply-plan/final.mts';
import type { Parsed } from './apply-plan/types.mts';

export { parseArgs } from './apply-plan/arguments.mts';
export { check, final, plan, report } from './apply-plan/effects.mts';
export { quoteForBash } from './apply-plan/run-line.mts';
export type { Answers } from './apply-plan/types.mts';

const require = createRequire(import.meta.url);
const ENTRY_FILE = fileURLToPath(new URL('./apply-plan.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && fs.existsSync(process.argv[1]) && fs.realpathSync(process.argv[1]) === fs.realpathSync(ENTRY_FILE);

function run(parsed: Parsed): number
{
    if (parsed.mode === MODE.check)
    {
        const checked = check(parsed);
        console.log(checked.report);
        return checked.blockers.length > 0 ? EXIT.failed : EXIT.ok;
    }
    if (parsed.mode === MODE.final)
    {
        const made = final(parsed);
        for (const note of made.notes) console.log(note);
        console.log(`final: +${made.added} -${made.removed} -> ${parsed.out}`);
        return EXIT.ok;
    }
    for (const line of parsed.mode === MODE.report ? report(parsed) : plan(parsed).lines) console.log(line);
    return EXIT.ok;
}

function main(argv: readonly string[]): number
{
    const parsed = parseArgs(argv);
    if (typeof parsed === 'string') { console.error(parsed); return EXIT.usage; }
    try { return run(parsed); }
    catch (err)
    {
        console.error(`apply-plan: ${err instanceof Error ? err.message : String(err)}`);
        return err instanceof AcceptedLineError ? EXIT.usage : EXIT.failed;
    }
}

if (IS_MAIN)
{
    // A pipe's write is async on POSIX: blocking first, so process.exit never cuts the output short.
    (require('../stack/hooks/hook-prelude.mts') as typeof import('../stack/hooks/hook-prelude.mts')).blockingStdio();
    process.exit(main(process.argv.slice(2)));
}
