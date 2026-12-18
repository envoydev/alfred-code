// workspace-file-checks.mts - the value checks of the workspace record reader: the category and name tables, the child, ignore, parent,
// role and above predicates, emptyRecord and addIgnore. Part of the workspace-file engine, copied beside workspace-file.mts (HOOK_ENGINES);
// workspace-file.mts re-exports each exported name.
import type { Role, WorkspaceRecord } from './workspace-file-types.mts';

export const CATEGORIES = Object.freeze(['skill', 'agent', 'rule', 'hook', 'plugin', 'env', 'mcp', 'secret', 'doc', 'instructions']);
export const ROOT_ONLY = Object.freeze(['docs', 'memory']);
export const PARENT_RE = /^\.\.(\/\.\.)*$/;
const NAME_RE = /^[A-Za-z0-9._-]+$/;
const PATH_NAME_RE = /^[A-Za-z0-9._\/-]+$/;
const segmentsOk = (value: string): boolean => value.split('/').every((s) => s !== '' && s !== '.' && s !== '..');
export function isChildPath(value: unknown): value is string
{
    return typeof value === 'string' && value !== '' && !value.startsWith('/') && !/[:\\]/.test(value) && segmentsOk(value);
}
export function isIgnoreName(category: string | undefined, name: unknown): boolean
{
    if (!CATEGORIES.includes(category as string) || typeof name !== 'string') return false;
    if (NAME_RE.test(name)) return true;
    return (category === 'doc' || category === 'instructions') && PATH_NAME_RE.test(name) && segmentsOk(name);
}
// An ignore entry the record can hold: a category's name, or the fixed `docs root` / `memory root`.
export function isIgnoreEntry(category: string | undefined, name: unknown): boolean
{
    if (ROOT_ONLY.includes(category as string)) return name === 'root';
    return isIgnoreName(category, name);
}
export const isParent = (v: unknown): v is string => typeof v === 'string' && PARENT_RE.test(v);
export const isRole = (v: unknown): v is Role => v === 'root' || v === 'standalone';
export const isAbove = (v: unknown): v is string => v === 'none' || isParent(v);
export function emptyRecord(): WorkspaceRecord
{
    return { parent: null, role: null, above: null, children: [], ignoredChildren: [], includedChildren: [], includeAsked: [], keptFor: {}, ignore: {}, parentNone: false };
}
export function addIgnore(record: WorkspaceRecord, category: string, name: string): void
{
    const list = record.ignore[category] || (record.ignore[category] = []);
    if (!list.includes(name)) list.push(name);
}
