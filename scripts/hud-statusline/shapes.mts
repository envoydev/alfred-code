// A status line as text: a shape filled in, a shape as a matcher, and the name of a line that is not claude-hud's.
import { CMD, CUSTOM_LABEL, ESCAPED_PLACEHOLDER, PLACEHOLDER, SOURCE_LABELS } from './constants.mts';
import { escapeRegExp } from '../core/values.mts';

/** `template` with each placeholder `vars` names replaced; one it does not name stays. */
export const fill = (template: string, vars: Record<string, string>): string => template.replace(PLACEHOLDER, (hole: string, name: string) => vars[name] ?? hole);

/**
 * A shape as a matcher of a whole line: its paths become captures, everything else is literal.
 * @param template - One of the SHAPES. The cmd.exe one compares without case, as Windows paths do; the bash ones byte for byte.
 * @param source - The file the line starts in a cached version.
 */
export function shapeRe(template: string, source: string): RegExp
{
    const holes: Record<string, string> = { RUNTIME_PATH: '([^"]+)', SOURCE: escapeRegExp(source), CMD_PATH: '([^"]*cmd\\.exe)', WRAPPER_PATH: '([^"]+)' };
    return new RegExp(`^${escapeRegExp(template).replace(ESCAPED_PLACEHOLDER, (hole: string, name: string) => holes[name] ?? hole)}$`, template === CMD ? 'i' : '');
}

/** A word of a POSIX line out of its single quotes, a quote inside written as '\''. */
export const unquote = (word: string): string => word.split("'\\''").join("'");

/** The label a line that is not claude-hud's is reported under. The line itself is never printed: it may carry a token. */
export const sourceLabel = (command: string): string => SOURCE_LABELS.find(([pattern]) => pattern.test(command))?.[1] ?? CUSTOM_LABEL;
