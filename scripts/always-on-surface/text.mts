// What each file adds to the text the model is sent on every message (scripts/always-on-surface/). Pure.
import { render } from '../../stack/hooks/rules-session-read.mts';
import { frontmatterValue, unquoted } from '../core/frontmatter.mts';
import { ALL_TOOLS, BLOCK_END, BLOCK_START, COPY_TARGET, IMPORT_SLOT, LINE_END, LIST_MARK, MAP_SLOT, POLICY_END, POLICY_HEADING, TOOLS_LIST } from './constants.mts';
import type { Surface } from './types.mts';

// What a rule sends lives in the rule loader, so the loader and this count can never drift.
export const injectedRuleText = render;

const linesOf = (text: unknown): string[] => String(text || '').split(LINE_END);

// The fixed text every generated capabilities rule carries: the usage-policy section of the skill's copy target (its
// policy-rev stamp is a comment, stripped).
export function capabilitiesFixedText(skillText?: unknown): string
{
    const lines = linesOf(skillText);
    const start = lines.findIndex((line) => line.startsWith(POLICY_HEADING));
    if (start === -1) return '';
    const end = lines.findIndex((line, at) => at > start && POLICY_END.test(line));
    return render(lines.slice(start, end === -1 ? lines.length : end).join('\n'));
}

// The generated awareness rule's own text: SKILL.md's copy target as injected, its import slot left out - the docs it
// imports are the project's own run book and siblings, never the stack's fixed text - and its map slot counted as the
// line the script writes there (the worst case, a project with a map).
export function awarenessText(skillText: unknown, mapLine: string): string
{
    const lines = linesOf(skillText);
    const indexAfter = (from: number, pattern: RegExp): number => (from === -1 ? -1 : lines.findIndex((line, at) => at > from && pattern.test(line)));
    const open = indexAfter(lines.findIndex((line) => COPY_TARGET.test(line)), BLOCK_START);
    const close = indexAfter(open, BLOCK_END);
    if (close === -1) return '';
    return render(lines.slice(open + 1, close).filter((line) => !IMPORT_SLOT.test(line)).map((line) => (MAP_SLOT.test(line) ? mapLine : line)).join('\n'));
}

// The dispatcher lists each seat as `- <plugin>:<name>: <description> (Tools: <tools>)` - the `tools:` value
// verbatim (a YAML list joined with ', '), `*` when the seat names none. That suffix is sent beside every
// description on every message, so it is part of `total` (the user's ruling: 'Count them, cap 80k').
export function listedTools(frontmatter: string): string
{
    const listed = TOOLS_LIST.exec(frontmatter)?.[1]?.split(LINE_END).map((line) => unquoted(line.replace(LIST_MARK, ''))).filter(Boolean).join(', ');
    return ` (Tools: ${frontmatterValue(frontmatter, 'tools') || (listed ?? ALL_TOOLS)})`;
}

export const alwaysOnParts = (surface: Surface): string => `pathless rules ${surface.rules} (as injected), agent descriptions ${surface.agents}, skill descriptions ${surface.skills}`
    + ` (${surface.manualOnly} manual-only not in context), generated capabilities fixed text ${surface.generated}`
    + `, agent tools lists ${surface.agentTools} (listed beside each description)`;
