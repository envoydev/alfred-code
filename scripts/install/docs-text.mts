// The docs layer's path and text readers: pure, nothing read or written.
import path from 'node:path';
import { DOCS_IGNORE, DOCS_IGNORE_FORMER } from './docs-constants.mts';

// A docs path as posix text with no slash at its end, as a rule or an ignore line spells it.
export const slashed = (p: unknown): string => String(p || '').replace(/\\/g, '/').replace(/\/+$/, '');
// The same with no `./` in front: a root as a settings key may spell it.
export const normRoot = (v: unknown): string => slashed(String(v || '').replace(/\\/g, '/').replace(/^\.\//, ''));

// resolve, not join: a docs root the user set may be absolute.
export const docsBaseOf = (projectRoot: string, docsPath: string | null | undefined): string => path.resolve(projectRoot, String(docsPath || ''));

// CRLF read as LF: a checkout with autocrlf turns the stack's own file into different bytes.
export const asLf = (text: string): string => text.replace(/\r\n/g, '\n');

// The stack's own text of a docs root's .gitignore, this release's or an earlier one's.
export const isStackDocsIgnore = (text: string): boolean => [...Object.values(DOCS_IGNORE), ...DOCS_IGNORE_FORMER].includes(asLf(text));

// The `{}` a switch-on writes: it carries no entry.
export const isBareObject = (text: string): boolean => /^\s*\{\s*\}\s*$/.test(text);

export const rawHeld = (from: string, to: string): string => `holds raw session copies and git would not ignore them at ${to}/ - left in place; keep ${to}/ out of git `
    + `(the data root's .gitignore), then re-run /alfred-code:update`;
