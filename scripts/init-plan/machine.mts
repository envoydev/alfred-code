// The machine rows: what each kept plugin needs before it can start.
import path from 'node:path';
import { CSHARP, HUD_ITEM, MACHINE, TYPESCRIPT } from './constants.mts';
import type { Inventory, MachineRow, Probes } from './types.mts';

const keeps = (inv: Inventory, plugin: string): boolean => (inv.plugins || []).some((p) => p?.name === plugin);

function csharpRow(home: string, isWindows: boolean, env: NodeJS.ProcessEnv, probe: Probes): MachineRow
{
    const what = CSHARP.server;
    const tool = path.join(home, '.dotnet', 'tools', isWindows ? `${what}.exe` : what);
    if (probe.has(what, env) || probe.file(tool)) return { what, state: MACHINE.present, detail: '' };
    if (probe.has('dotnet', env)) return { what, state: MACHINE.missing, detail: 'dotnet tool install --global csharp-ls' };
    return { what, state: MACHINE.blocked, detail: 'needs the .NET SDK csharp-ls names (dotnet) first - https://github.com/razzmatazz/csharp-language-server#quick-start, then dotnet tool install --global csharp-ls' };
}

// The plugin names its server and never installs it. npm comes with the node the stack already needs, so the row is never blocked.
// `typescript@6`: TypeScript 7 ships no tsserver.js, which the server reads from the workspace or from the TypeScript beside it. A
// server whose TypeScript has none cannot start, so it counts as missing; an install the probe cannot follow counts as present.
function typescriptRow(env: NodeJS.ProcessEnv, probe: Probes): MachineRow
{
    const what = TYPESCRIPT.server;
    if (!probe.has(what, env)) return { what, state: MACHINE.missing, detail: 'npm install -g typescript-language-server typescript@6' };
    if (probe.tsServer(env) === 'missing')
        return { what, state: MACHINE.missing, detail: 'npm install -g typescript@6 # the TypeScript beside the server has no tsserver.js (TypeScript 7 ships none)' };
    return { what, state: MACHINE.present, detail: '' };
}

/** The language servers the kept plugins start, in install order. */
export const serverRows = ({ inv, home, isWindows, env, probe }: { inv: Inventory; home: string; isWindows: boolean; env: NodeJS.ProcessEnv; probe: Probes }): MachineRow[] => [
    ...(keeps(inv, CSHARP.plugin) ? [csharpRow(home, isWindows, env, probe)] : []),
    ...(keeps(inv, TYPESCRIPT.plugin) ? [typescriptRow(env, probe)] : []),
];

/**
 * The claude-hud row.
 * @param item - The state hud-statusline's plan gives, its note printed after the command as a shell comment.
 * @param command - What puts a missing or a stale one right.
 */
export function hudRow(item: { state: MachineRow['state']; detail: string | null; note?: string }, command: string): MachineRow
{
    const runs = item.state === MACHINE.missing || item.state === MACHINE.refresh;
    return { what: HUD_ITEM, state: item.state, detail: runs ? `${command}${item.note ? ` # ${item.note}` : ''}` : item.detail };
}
