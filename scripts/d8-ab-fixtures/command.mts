// The three acts: list the tasks, check one, build one.
import path from 'node:path';
import { EXIT, USAGE } from './constants.mts';
import { buildFixture, checkFixture, complain, defaultCache, list, say } from './effects.mts';

// `argv` is what follows the script's name; the answer is the exit code.
export function fixturesCommand(argv: readonly string[]): number
{
    const arg = (name: string): string | undefined => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
    const cacheDir = path.resolve(arg('--cache') || defaultCache());
    const [act, id, workdir] = argv.filter((a, i) => !a.startsWith('--') && !['--cache', '--export'].includes(argv[i - 1] ?? ''));
    try
    {
        if (act === 'list') { for (const task of list()) say(task); return EXIT.clean; }
        if (act === 'check' && id)
        {
            const { ok, lines } = checkFixture(id, { cacheDir, keep: argv.includes('--keep') });
            for (const line of lines) say(line);
            return ok ? EXIT.clean : EXIT.failed;
        }
        const exportDir = arg('--export');
        if (act === 'build' && id && workdir && exportDir)
        {
            const built = buildFixture(id, workdir, { exportDir, cacheDir });
            say(`built ${id}: project=${built.project} base=${built.base}`);
            return EXIT.clean;
        }
    }
    catch (err)
    {
        complain(err instanceof Error ? err.message : String(err));
        return EXIT.failed;
    }
    complain(USAGE);
    return EXIT.usage;
}
