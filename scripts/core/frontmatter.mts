// A markdown file's frontmatter, read as text (scripts/core/). Pure.
import { FRONTMATTER, QUOTED } from './frontmatter-constants.mts';

// The lines between the two `---` markers, or '' for a file with none.
export const frontmatterOf = (text: unknown): string => FRONTMATTER.exec(String(text))?.[1] ?? '';

export const unquoted = (value: string): string => value.trim().replace(QUOTED, '$2');

// The value on a key's own line, its quotes dropped; '' for a key that is absent or holds a list below it.
export const frontmatterValue = (frontmatter: string, key: string): string => unquoted(new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(frontmatter)?.[1] ?? '');
