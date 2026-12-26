// The programs a status line runs through, looked for in an env and on a disk the caller hands in.
import path from 'node:path';
import { BASH_NAME, BASH_OSTYPE, CMD_EXE, GIT_BASH_FILES, PROJECT_TOOL_FOLDERS, WIN_ROOT } from './constants.mts';
import type { Env, Exists, Platform } from './types.mts';

/** The absolute cmd.exe (setup.md:375-376): SystemRoot's System32, else the bare name. */
export function cmdPath(env: Env, exists: Exists): string
{
    const root = env.SystemRoot || env.SYSTEMROOT || env.windir || WIN_ROOT;
    const abs = path.win32.join(root, 'System32', CMD_EXE);
    return exists(abs) ? abs : CMD_EXE;
}

// PATH's absolute entries, whatever the key's case (Windows spells it Path).
function pathDirs(env: Env, platform: Platform): string[]
{
    const key = Object.keys(env).find((k) => k.toUpperCase() === 'PATH');
    const pathApi = platform === 'win32' ? path.win32 : path.posix;
    return String((key && env[key]) || '').split(platform === 'win32' ? ';' : ':').filter((d) => d && pathApi.isAbsolute(d));
}

/** Where a node can stand on PATH, in PATH's order. */
export const nodeCandidates = (env: Env, platform: Platform): string[] =>
    pathDirs(env, platform).map((dir) => (platform === 'win32' ? path.win32.join(dir, 'node.exe') : path.posix.join(dir, 'node')));

// A project's own git, which Claude Code will not run (code.claude.com/docs/en/troubleshoot-install): its folder is the launch
// folder, or lies below it with one of PROJECT_TOOL_FOLDERS among the path's folders.
function isProjectGit(git: string, cwd: string): boolean
{
    const norm = (p: string): string => path.win32.normalize(p).replace(/\\+$/, '').toLowerCase();
    const dir = norm(path.win32.dirname(git));
    const launch = norm(cwd);
    if (dir === launch) return true;
    return dir.startsWith(`${launch}\\`) && dir.split('\\').some((segment) => PROJECT_TOOL_FOLDERS.includes(segment));
}

/**
 * Whether Claude Code runs a Windows status line through Git Bash. claude-hud decides by the session's shell (setup.md:98-111): a
 * child sees MSYSTEM, which Git for Windows exports. Else Claude Code's own lookup (code.claude.com/docs/en/troubleshoot-install and
 * env-vars): CLAUDE_CODE_GIT_BASH_PATH where it names a bash or sh on disk, the two Program Files installs, then the bash.exe of the
 * git on PATH, a project's own git skipped.
 * @param cwd - The folder Claude Code was launched from.
 */
export function gitBash(env: Env, exists: Exists, cwd: string): boolean
{
    if (env.MSYSTEM || BASH_OSTYPE.test(env.OSTYPE || '')) return true;
    const pinned = env.CLAUDE_CODE_GIT_BASH_PATH;
    if (pinned && BASH_NAME.test(path.win32.basename(pinned)) && exists(pinned)) return true;
    if (GIT_BASH_FILES.some(exists)) return true;
    const git = pathDirs(env, 'win32').map((dir) => path.win32.join(dir, 'git.exe')).find((file) => exists(file) && !isProjectGit(file, cwd));
    if (!git) return false;
    // cmd\git.exe and bin\git.exe sit one level under the install, mingw64\bin\git.exe two.
    const up = path.win32.dirname(path.win32.dirname(git));
    return [up, path.win32.dirname(up)].some((root) => exists(path.win32.join(root, 'bin', 'bash.exe')));
}
