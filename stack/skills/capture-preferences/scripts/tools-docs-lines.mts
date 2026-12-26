// tools-docs-lines.mts - docs memory said in words: the memory line, the validate row and the leak rows of a state already read. Nothing here touches the file system.
import type { DocsState, Refusal, Share } from './tools-types.mts';
import { LEAK_ROWS, LOCAL_PATH } from './tools-constants.mts';

export const keptBy = (state: DocsState): string => (state.versioning === 'local' ? 'kept out of git' : 'committed with the docs');

// `standing` is docsStanding's word for the state, `show` a folder as the memory lines show it.
export function docsLine(state: DocsState, standing: string, show: (dir: string) => string): string
{
    switch (standing)
    {
        case 'share': return `memory: docs - shares ${(state.share as Share).member}'s docs memory, in ${show((state.share as Share).dir)}/`;
        case 'refused': return `memory: docs, but ${(state.refusal as Refusal).text} - Claude's own memory stays at its default place`;
        case 'unset': return 'memory: docs, but no autoMemoryDirectory is set here - /alfred-code:update writes it';
        case 'stale': return `memory: docs, but autoMemoryDirectory points at ${show(state.setting as string)}, not ${state.shown}/ - /alfred-code:update re-points it`;
        default: return `memory: docs - Claude Code's own memory, in ${state.shown}/ (${keptBy(state)})`;
    }
}
// The row validate prints for the same state: none while docs mode is in place or shared.
export function standingRows(state: DocsState, standing: string, show: (dir: string) => string): string[]
{
    switch (standing)
    {
        case 'refused': return [`!! memory: ALFRED_CODE_MEMORY is docs, but ${(state.refusal as Refusal).text} - Claude's own memory stays at its default place`];
        case 'unset': return ['!! memory: ALFRED_CODE_MEMORY is docs, but no autoMemoryDirectory is set here - run /alfred-code:update to write it'];
        case 'stale': return [`!! memory: ALFRED_CODE_MEMORY is docs, but autoMemoryDirectory points at ${show(state.setting as string)}, not ${state.shown}/ - run /alfred-code:update to re-point it`];
        default: return [];
    }
}

// R7 (D7): a docs memory committed with the docs is read for what must not be committed - an absolute local path (the
// project root, the home folder, or a /Users/ /home/ C:\Users\ path) and a long enough secrets-store value, named by
// file:line and key, never the value. The first rows, then a count.
export function leakRows(pages: { name: string; text: string }[], { shown, roots, values }: { shown: string; roots: string[]; values: [string, string][] }): string[]
{
    const found = pages.flatMap(({ name, text }) => text.split(/\r?\n/).flatMap((line, i) =>
    {
        const at = `${shown}/${name}:${i + 1}`;
        return [
            ...(roots.some((r) => line.includes(r)) || LOCAL_PATH.test(line) ? [`!! memory: ${at} holds an absolute local path - it is committed with the docs; make it project-relative`] : []),
            ...values.filter(([, value]) => line.includes(value)).map(([key]) => `!! memory: ${at} holds the value of ${key} from the secrets store - it is committed with the docs; remove it`),
        ];
    }));
    if (found.length <= LEAK_ROWS) return found;
    return [...found.slice(0, LEAK_ROWS), `!! memory: ${found.length - LEAK_ROWS} more in ${shown}/ - fix the ten above, then run /alfred-code:validate again`];
}
