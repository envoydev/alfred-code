// preferences-io.mts - the small readers both halves of the skill share: a text or JSON file, a real path and a path as a report names it.
import fs from 'node:fs';
import path from 'node:path';

export const readText = (file: string): string | null => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
export const readJsonFile = <T extends object = Record<string, unknown>>(file: string): T | null => { try { return JSON.parse((readText(file) || 'null').replace(/^\uFEFF/, '')); } catch { return null; } };
export const realOf = (p: string): string => { try { return fs.realpathSync(p); } catch { return path.resolve(p); } };

// A path as the report names it: project-relative where it can be, so a line is pasteable.
export const shown = (projectRoot: string, abs: string): string =>
{
    const rel = path.relative(projectRoot, abs);
    return (rel && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel) ? rel : abs).split(path.sep).join('/');
};
