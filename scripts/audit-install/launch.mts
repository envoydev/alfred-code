// Which package a stdio server launches, and whether the launch names its version (scripts/audit-install/).
import path from 'node:path';
import { CMD_RUN, CMD_SHELL, HAS_DIGIT, LAUNCHERS, OPTION_MARK, PACKAGE_FLAGS, PEP508_PIN, PNPM, PNPM_LAUNCH, SCOPE_MARK, VALUE_FLAGS, VERSION_MARK, WINDOWS_LAUNCHER_SUFFIX } from './constants.mts';
import type { JsonObject } from './types.mts';

// The package a server entry launches, as written, or null when its command is no package launcher.
export function launchedPackage(server: JsonObject): string | null
{
    let command = String(server.command || '');
    let args = Array.isArray(server.args) ? server.args.map(String) : [];
    if (CMD_SHELL.test(command) && CMD_RUN.test(args[0] || '')) { command = args[1] || ''; args = args.slice(2); }
    const tool = path.basename(command).replace(WINDOWS_LAUNCHER_SUFFIX, '');
    if (!LAUNCHERS.has(tool)) return null;
    if (tool === PNPM)
    {
        if (args[0] !== PNPM_LAUNCH) return null;
        args = args.slice(1);
    }
    for (const flag of PACKAGE_FLAGS[tool] ?? [])
    {
        const at = args.indexOf(flag);
        const value = args[at + 1];
        if (at >= 0 && value) return value;
        const joined = args.find((arg) => arg.startsWith(`${flag}=`));
        if (joined) return joined.slice(flag.length + 1);
    }
    let valueNext = false;
    for (const arg of args)
    {
        if (valueNext) { valueNext = false; continue; }
        if (VALUE_FLAGS.has(arg)) { valueNext = true; continue; }
        if (!arg.startsWith(OPTION_MARK)) return arg;
    }
    return null;
}

export function isPinned(spec: string): boolean
{
    const bare = spec.replace(SCOPE_MARK, '');
    const at = bare.lastIndexOf(VERSION_MARK);
    if (at > 0 && HAS_DIGIT.test(bare.slice(at + 1))) return true;
    return PEP508_PIN.test(bare);
}
