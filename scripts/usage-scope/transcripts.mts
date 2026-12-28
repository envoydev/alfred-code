// Where Claude Code keeps a project's transcripts.
import path from 'node:path';
import * as layout from '../../stack/hooks/layout.mts';
import { NOT_NAME_CHAR_RE } from './constants.mts';
import { isDirectory } from '../core/disk-reads.mts';

const folderName = (place: unknown): string => String(place).replace(NOT_NAME_CHAR_RE, '-');

// Review finding 10: the project's own transcripts folder, `<config>/projects/<name>`. Claude Code names it from the
// NATIVE path, every non-alphanumeric character a '-' (the documented rule), so on Windows 'C:\\Users\\me\\repo' is
// 'C--Users-me-repo'. Derived from the analyzer's own cwd, never in a command body: a shell's `pwd | sed` gets
// '-c-Users-me-repo' under Git Bash.
export function sessionsDirOf(cwd: unknown, configDir: string): string
{
    return path.join(configDir, 'projects', folderName(cwd));
}

// The transcript folders of one project: the folder its own path names (and, for the start project, the folder the
// path as given names - Claude Code keeps the cwd as typed), then, where the project is its own git top or in no
// repository, the folder Claude Code names past 200 characters (`defaultMemoryDirs`' parent). Existing folders only.
export function dirsOf(root: string, given: string[], { env, configDir, rel, notes }: { env: NodeJS.ProcessEnv; configDir: string; rel: string; notes: string[] }): string[]
{
    const dirs: string[] = [];
    const add = (d: string) => { if (isDirectory(d) && !dirs.some((o) => layout.pathKey(o) === layout.pathKey(d))) dirs.push(d); };
    for (const p of given) add(sessionsDirOf(p, configDir));
    const top = layout.gitTopOf(root);
    if (!top || layout.pathKey(top) === layout.pathKey(root)) for (const m of layout.defaultMemoryDirs(root, { env })) add(path.dirname(m));
    else if (folderName(root).length > layout.MEMORY_NAME_MAX)
        notes.push(`${rel}: a path past 200 characters inside another repository - its transcript folder is not looked up`);
    return dirs;
}
