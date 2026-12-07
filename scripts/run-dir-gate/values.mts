// The gate's half of the value templates: compiles a table template and tells whether one word of a call fits it. A word is
// { value, quote }. Pure.
import { ARG, VALUE, TEMPLATE, FLAG, WORD, QUOTE } from './constants.mts';
import { isStrictlyUnder, segmentsBelow, resolveWord, isAbsoluteWord, sameFolded } from './paths.mts';
import type { GateState } from './state.mts';

export interface Word
{
    value: string;
    quote?: string;
}
export interface CompiledTemplate
{
    kind: string;
    value?: string;
    segments?: RegExp[];
    repeat?: true;
}

const escapeText = (text: string): string => text.replace(TEMPLATE.regexSpecials, '\\$&');

// A suffix segment as a case-blind test: its text is literal, and a `<name>` in it is one run of plain characters.
function segmentTest(segment: string): RegExp
{
    const pattern = segment.split(TEMPLATE.placeholderParts).map((part, at) => (at % 2 ? TEMPLATE.segmentPlaceholder : escapeText(part))).join('');
    return new RegExp(`^${pattern}$`, 'i');
}

// The template as the gate reads it, or null for one the table spells wrongly - which then matches nothing. A `repeat` one
// stands for one word or more.
export function compileTemplate(template: unknown): CompiledTemplate | null
{
    const compiled = compileKind(template);
    if (compiled && (template as Record<string, unknown>).repeat === true) compiled.repeat = true;
    return compiled;
}

function compileKind(template: unknown): CompiledTemplate | null
{
    if (!template || typeof template !== 'object') return null;
    const { kind, value, suffix } = template as Record<string, unknown>;
    if (typeof kind !== 'string' || !TEMPLATE.kinds.has(kind)) return null;
    if (kind === VALUE.literal) return typeof value === 'string' ? { kind: VALUE.literal, value } : null;
    if (kind !== VALUE.runDir) return { kind };
    if (typeof suffix !== 'string' || suffix === '') return null;
    return { kind: VALUE.runDir, segments: suffix.split(TEMPLATE.segmentSep).map(segmentTest) };
}

const startsWithDash = (text: string): boolean => text.startsWith(FLAG.dash);

function isRunDirValue(template: CompiledTemplate, word: Word, base: string, state: GateState): boolean
{
    const target = resolveWord(word.value, base, state.win);
    if (!target || !isStrictlyUnder(target, state.runDir, state.win)) return false;
    const below = segmentsBelow(target, state.runDir, state.win);
    const segments = template.segments as RegExp[];
    return below.length === segments.length && below.every((segment, at) => ARG.targetSegment.test(segment) && (segments[at] as RegExp).test(segment));
}

// One double-quoted absolute path equal to the account's config dir, as the env spelled it or by its real path.
function isAccountDir(word: Word, state: GateState): boolean
{
    if (word.quote !== QUOTE.double || !isAbsoluteWord(word.value, state.win)) return false;
    const resolved = resolveWord(word.value, state.cwd, state.win);
    return Boolean(resolved) && state.accountDirs.some((dir) => (state.foldAccount ? sameFolded(resolved, dir) : resolved === dir));
}

function isCwdPath(text: string): boolean
{
    if (text === WORD.here) return true;
    if (!text.startsWith(`${WORD.here}${TEMPLATE.segmentSep}`)) return false;
    return text.slice(WORD.here.length + 1).split(TEMPLATE.segmentSep).every((segment) => ARG.targetSegment.test(segment));
}

// Whether `word` fits `template`. After a `--` the words are data, so a leading dash passes there (`afterDashes`).
export function fitsTemplate(template: CompiledTemplate, word: Word, base: string, state: GateState, { afterDashes = false }: { afterDashes?: boolean } = {}): boolean
{
    const { value } = word;
    if (template.kind === VALUE.literal) return value === template.value;
    if (value === '') return false;
    if (template.kind === VALUE.runDir) return isRunDirValue(template, word, base, state);
    if (template.kind === VALUE.cwdPath) return isCwdPath(value);
    if (template.kind === VALUE.accountDir) return isAccountDir(word, state);
    if (startsWithDash(value) && !afterDashes) return false;
    if (value === ARG.passthrough) return false;
    if (template.kind === VALUE.word) return ARG.plainWord.test(value) && !ARG.allDots.test(value) && !ARG.driveWord.test(value);
    return template.kind === VALUE.phrase && ARG.phrase.test(value) && value.split(' ').every((part) => !ARG.driveWord.test(part));
}
