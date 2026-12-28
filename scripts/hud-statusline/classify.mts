// The line a platform expects and the verdict on the line on disk.
import path from 'node:path';
import { MOUNT_RE } from '../../stack/hooks/shell-writes.mts';
import { movedRoot } from '../../stack/skills/capture-preferences/scripts/plugins-root.mts';
import { AWK_BUN, AWK_NODE, CMD, CUSTOM_LABEL, HUD, LAUNCHER_FILE, LAUNCHER_GITBASH, LAUNCHER_POSIX_RE, LINE, ROOT_BLIND, SHIM_FILE, SORT_V, SORT_V_ROOT, SOURCE } from './constants.mts';
import { fill, shapeRe, sourceLabel, unquote } from './shapes.mts';
import { cmdPath } from './shell.mts';
import type { Classified, Exists, Expected, ExpectedInput, Platform } from './types.mts';

/**
 * What this platform's line should be: the bash form on POSIX and on Windows with Git Bash, there with forward slashes, which bash
 * does not eat as escapes; else the cmd.exe line and the launcher it runs.
 */
export function expected({ platform, configDir, runtime, env, exists, bash }: ExpectedInput): Expected
{
    const hudDir = path.join(configDir, 'plugins', HUD);
    const rootMoved = Boolean(movedRoot(env));
    if (platform !== 'win32' || bash)
    {
        const node = platform === 'win32' ? runtime.replace(/\\/g, '/') : runtime;
        return { shell: 'bash', command: fill(SORT_V_ROOT, { RUNTIME_PATH: node, SOURCE: SOURCE.node }), launcher: null, hudDir, rootMoved };
    }
    const wrapper = path.win32.join(configDir, 'plugins', HUD, LAUNCHER_FILE);
    const command = fill(CMD, { CMD_PATH: cmdPath(env, exists), RUNTIME_PATH: runtime, WRAPPER_PATH: wrapper });
    return { shell: 'cmd', command, launcher: { file: path.join(hudDir, LAUNCHER_FILE), wrapper }, hudDir, rootMoved };
}

// Git Bash spells a Windows path in mount form (`/c/...`, `/cygdrive/c/...`), and its `command -v node` drops the .exe.
function winRuntimeExists(runtime: string, exists: Exists): boolean
{
    const native = runtime.replace(MOUNT_RE, (_mount: string, drive: string) => `${drive.toUpperCase()}:`);
    return exists(native) || exists(`${native}.exe`);
}

// The shapes of the shell that will run the line, each with the file it starts. Windows takes node alone (setup.md:128, :153) and
// never the awk form (setup.md:194): a bash line cannot run without Git Bash, nor a cmd line under it.
function shapesFor(platform: Platform, want: Expected): (readonly [string, string])[]
{
    const sorted: (readonly [string, string])[] = [[SORT_V_ROOT, SOURCE.node], [SORT_V, SOURCE.node]];
    if (platform !== 'win32') return [...sorted, [AWK_NODE, SOURCE.node], [AWK_BUN, SOURCE.bun]];
    return want.shell === 'bash' ? sorted : [[CMD, '']];
}

// claude-hud's launcher lines from 0.11 on: this account's own launcher on disk, and on POSIX a runtime that is.
function runsOwnLauncher(command: string, platform: Platform, want: Expected, exists: Exists): boolean
{
    const launcher = path.join(want.hudDir, LAUNCHER_FILE);
    if (platform === 'win32')
        return want.shell === 'bash' && command === LAUNCHER_GITBASH && exists(path.join(want.hudDir, SHIM_FILE)) && exists(launcher);
    const [, runtime, , named] = LAUNCHER_POSIX_RE.exec(command) ?? [];
    return runtime !== undefined && named !== undefined && exists(unquote(runtime)) && unquote(named) === launcher && exists(launcher);
}

function runsShape(match: RegExpExecArray, shape: string, platform: Platform, want: Expected, exists: Exists): boolean
{
    if (shape === CMD)
    {
        const [, , runtime = '', wrapper = ''] = match;
        return want.launcher !== null && exists(runtime) && wrapper.toLowerCase() === want.launcher.wrapper.toLowerCase() && exists(want.launcher.file);
    }
    const [, runtime = ''] = match;
    return platform === 'win32' ? winRuntimeExists(runtime, exists) : exists(runtime);
}

/**
 * The verdict on a settings file's `statusLine`.
 * @param statusLine - The value as read; one that is not an object is the user's own.
 * @param want - The platform's expected line.
 * @returns `current` for a shape claude-hud writes on this platform whose runtime, and launcher where it runs one, is on disk;
 *   `stale` for any other line that names claude-hud.
 */
export function classify(statusLine: unknown, { platform, want, exists }: { platform: Platform; want: Expected; exists: Exists }): Classified
{
    if (statusLine === undefined) return { state: LINE.absent };
    if (statusLine === null || typeof statusLine !== 'object' || Array.isArray(statusLine)) return { state: LINE.foreign, label: CUSTOM_LABEL };
    const command = 'command' in statusLine && typeof statusLine.command === 'string' ? statusLine.command : '';
    if (!command.trim()) return { state: LINE.absent };
    if (!command.includes(HUD)) return { state: LINE.foreign, label: sourceLabel(command) };
    if (runsOwnLauncher(command, platform, want, exists)) return { state: LINE.current };
    for (const [shape, source] of shapesFor(platform, want))
    {
        // A root-blind glob finds no claude-hud while the plugins root is moved: stale then, like a runtime that is gone.
        if (want.rootMoved && ROOT_BLIND.includes(shape)) continue;
        const match = shapeRe(shape, source).exec(command);
        if (match && runsShape(match, shape, platform, want, exists)) return { state: LINE.current };
    }
    return { state: LINE.stale };
}
