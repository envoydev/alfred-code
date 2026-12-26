// The sentences the variables writer and its callers say: pure, a key and a file named and never a refused value.
import { FILE } from './variables-constants.mts';
import type { IgnoreVerdict, WriteWhy } from './variables-types.mts';

// A refused write in words: an unreadable file says it cannot be read, as `set` does, never 'could not be written (unreadable)'.
export const whyWords = (why: WriteWhy): string => (why === 'unreadable' ? 'cannot be read' : why);
export const writeFailure = (rel: string, why: WriteWhy): string => (why === 'unreadable' ? `${rel} cannot be read` : `${rel} could not be written (${why})`);

// The line D6 prints for an ignored file.
export const ignoredLine = (dataRoot: string, verdict: IgnoreVerdict, name: string = FILE): string =>
{
    const src = String(verdict.source || '');
    const inRoot = src === `${dataRoot}/.gitignore` || src.endsWith(`/${dataRoot}/.gitignore`);
    return `!! variables: ${dataRoot}/${name} is ignored by ${src ? `${src}:${verdict.line}` : 'a git rule'} - the keys are kept in settings.local.json; `
        + (inRoot ? `add !/${name} to ${dataRoot}/.gitignore, then update` : `ignore /${dataRoot}/* and re-include !/${dataRoot}/${name}, then update`);
};

/** The line for a developer's agents value that is none of the three literals: the stack wrote none such, so it stays. */
export const keptMineLine = (where: string, held: unknown): string =>
    `  !! ${where} kept - (${String(held).length} chars) is not one of claude, cursor, claude,cursor, so it is yours`;
