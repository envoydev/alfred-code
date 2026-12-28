// The command profile-fixture.mts runs: one fixture, or `--clean`.
import { CLEAN_USAGE, EXIT, FIXTURE_USAGE, FLAG, VALUE_FLAGS } from './constants.mts';
import { clean, fixture } from './effects.mts';
import { MARKERS } from './markers.mts';

// A failure is one line on stderr and exit 1, never a stack trace.
function exitOf(work: () => void): number
{
    try { work(); return EXIT.ok; }
    catch (err) { console.error(err instanceof Error ? err.message : String(err)); return EXIT.failed; }
}

/** Runs one call and returns its exit code: 0 done, 1 failed, 2 on a bad call. */
export function main(argv: string[]): number
{
    const [first, target] = argv;
    if (first === FLAG.clean)
    {
        if (argv.length !== 2 || target === undefined) { console.error(CLEAN_USAGE); return EXIT.usage; }
        return exitOf(() => clean(target));
    }
    const valueOf = (flag: string): string | undefined => (argv.includes(flag) ? argv[argv.indexOf(flag) + 1] : undefined);
    const positional = argv.filter((word, at) => !word.startsWith('--') && !VALUE_FLAGS.includes(argv[at - 1] ?? ''));
    const [profile, workdir] = positional;
    if (positional.length !== 2 || profile === undefined || workdir === undefined)
    {
        console.error(`${FIXTURE_USAGE}\n  profiles: ${Object.keys(MARKERS).join(', ')}`);
        return EXIT.usage;
    }
    return exitOf(() => fixture(profile, workdir, { exportDir: valueOf(FLAG.export), scope: valueOf(FLAG.scope), dryRun: argv.includes(FLAG.dryRun) }));
}
