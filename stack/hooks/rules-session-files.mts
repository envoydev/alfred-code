// installer-managed - update overwrites local edits; put project policy in a separate hook file.
//
// rules-session-files.mts - what the rule loader and rules-summary.mts ask the disk: whether a path is a file or a folder, the
// rule files under a folder, and whether a rule has the stack's marked copy for Cursor.
import fs from 'node:fs';
import path from 'node:path';
import { CURSOR_COPY_MAX, CURSOR_RULES_DIR, CURSOR_RULE_EXT, MAX_RULE_FILES, MAX_RULE_FOLDERS } from './rules-session-constants.mts';
import { hasMarker } from './rules-session-read.mts';

export const isDir = (p: string): boolean => { try { return fs.statSync(p).isDirectory(); } catch { return false; } };
export const isFile = (p: string): boolean => { try { return fs.statSync(p).isFile(); } catch { return false; } };
// `to` as a path from `from`, with '/' on every system.
export const posixRelative = (from: string, to: string): string => path.relative(from, to).split(path.sep).join('/');

// True when both paths are one folder by real path; a path that cannot be resolved is no match, so the text is sent.
export function sameFolder(a: string, b: string): boolean
{
    try { return fs.realpathSync.native(path.resolve(a)) === fs.realpathSync.native(path.resolve(b)); } catch { return false; }
}

// The rule files under a folder, subfolders included (code.claude.com/docs/en/memory, 'Set up rules'), named from it with '/'.
// A linked folder is read, as Claude Code reads it: after every folder of the project's own, and each real folder once, so neither a
// circle nor many links to one folder reads a file again. Every Read, Edit and prompt walks here, in the process of the guards, so
// the walk has two ends. Past them a rule is in no count and gives no edit-time line; Claude Code loads it all the same.
export const mdFiles = (dir: string): string[] =>
{
    const out: string[] = [];
    const seen = new Set<string>();
    const own = [{ at: dir, rel: '' }];
    const linked: typeof own = [];
    let left = MAX_RULE_FOLDERS;
    for (const list of [own, linked]) for (const { at, rel } of list) // both grow while they are read
    {
        if (left-- <= 0 || out.length >= MAX_RULE_FILES) break;
        let entries: fs.Dirent[];
        try
        {
            const real = fs.realpathSync(at);
            if (seen.has(real)) continue;
            seen.add(real);
            entries = fs.readdirSync(at, { withFileTypes: true });
        }
        catch { continue; }
        for (const e of entries)
        {
            const next = { at: path.join(at, e.name), rel: `${rel}${e.name}/` };
            if (e.name.endsWith('.md') && isFile(next.at)) out.push(rel + e.name);
            else if (e.isDirectory()) list.push(next);
            else if (e.isSymbolicLink()) linked.push(next);
            if (out.length >= MAX_RULE_FILES) break;
        }
    }
    return out.sort();
};

// Whether `<project>/.cursor/rules/<name>.mdc` is the stack's marked copy: a regular file with no link at any of the three
// levels, at most 65,536 bytes, carrying the marker. Any failure reads as 'no copy', so the rule's text is still sent.
export function cursorCopyHeld(project: string, name: string): boolean
{
    try
    {
        const folders = [path.join(project, CURSOR_RULES_DIR[0]), path.join(project, ...CURSOR_RULES_DIR)];
        for (const folder of folders)
        {
            const stat = fs.lstatSync(folder, { throwIfNoEntry: false });
            if (!stat || !stat.isDirectory()) return false;
        }
        const file = path.join(project, ...CURSOR_RULES_DIR, `${name}${CURSOR_RULE_EXT}`);
        const stat = fs.lstatSync(file, { throwIfNoEntry: false });
        if (!stat || !stat.isFile() || stat.size > CURSOR_COPY_MAX) return false;
        // Open once and judge the open descriptor: a swap after the lstat is seen here. O_NOFOLLOW (absent on Windows) refuses a link;
        // O_NONBLOCK (absent on Windows) keeps a FIFO swapped in after the lstat from blocking the open.
        const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0));
        try
        {
            const opened = fs.fstatSync(fd);
            if (!opened.isFile() || opened.size > CURSOR_COPY_MAX) return false;
            return hasMarker(fs.readFileSync(fd, 'utf8'));
        }
        finally { fs.closeSync(fd); }
    }
    catch { return false; }
}
