// One run: the read-only offer, or the write on the home the user picked.
import path from 'node:path';
import { EXIT, HOMES, USAGE } from './constants.mts';
import { applyIgnore, complain, dataRootOffer, linesStand, say, toolIgnoreOffer } from './effects.mts';
import type { ApplyResult, OfferOptions } from './types.mts';
import { toPosix } from '../core/paths.mts';

function offerLines({ projectRoot, localChild }: OfferOptions & { localChild: boolean }): string[]
{
    const found = dataRootOffer({ projectRoot, localChild });
    // Read-only alone: `--apply` keeps its own `current` and `refused` answers.
    const stands = found.state === 'offer' && linesStand(projectRoot, found, localChild);
    const why = stands ? 'the ignore lines are already there' : found.why;
    const tool = toolIgnoreOffer({ projectRoot, localChild });
    return [
        found.state === 'offer' && !stands ? `git-hygiene: offer ${found.root}/\t${why}` : `git-hygiene: none (${why})`,
        ...(tool.state === 'offer' ? [`git-hygiene: offer ${tool.file}\t${tool.why}`] : []),
    ];
}

function resultLine({ state, file = '', line, why }: ApplyResult, projectRoot: string): string
{
    const shown = toPosix(path.relative(projectRoot, file)) || file;
    if (state === 'applied') return `git-hygiene: applied ${shown}: ${line}`;
    if (state === 'current') return `git-hygiene: current ${shown}`;
    return state === 'refused' ? `git-hygiene: refused ${shown} (${why})` : `git-hygiene: none (${why})`;
}

// `argv` is what follows the script's name; the answer is the exit code.
export function hygieneCommand(argv: readonly string[]): number
{
    const valueOf = (flag: string): string | undefined => { const i = argv.indexOf(flag); return i > -1 ? argv[i + 1] : ''; };
    const projectRoot = path.resolve(valueOf('--root') || '.');
    const home = valueOf('--apply');
    const localChild = argv.includes('--local-child');
    // undefined: `--apply` came last, with no home after it - a usage error, never the read-only offer.
    if (home === undefined || (home && !HOMES.includes(home))) { complain(USAGE); return EXIT.failed; }
    if (!home)
    {
        for (const line of offerLines({ projectRoot, localChild })) say(line);
        return EXIT.clean;
    }
    try
    {
        const result = applyIgnore({ projectRoot, home, localChild });
        say(resultLine(result, projectRoot));
        return result.state === 'refused' ? EXIT.failed : EXIT.clean;
    }
    catch (err)
    {
        complain(`git-hygiene: the line could not be written (${err instanceof Error ? err.message : String(err)})`);
        return EXIT.failed;
    }
}
