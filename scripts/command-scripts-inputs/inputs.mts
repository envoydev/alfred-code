// What the fixture inputs are made of: the installer's log without this machine, the selection a walk picked and the delta as installer flags. Pure.
import type { FixtureName } from '../../tests/command-scripts-fixture.mts';

/**
 * The log without what it says about this machine and this checkout: the warning about where `node` comes from, which only some machines print, the
 * branch and hash of the source it was given, and the run's own temp folder, which an exclude spells as a letter-by-letter glob no path replacement meets.
 */
export function cleanLog(text: string): string
{
    return text
        .replace(/(claudeMdExcludes )[^,\r\n]*?\/\[rR\]\[eE\]\[pP\]\[oO\]\//g, '$1<root-glob>/')
        .replace(/^.*node comes from (?:nvm's current link|one nvm version folder).*\r?\n/gm, '')
        .replace(/(\(provided\) @ )[^\r\n]+ [0-9a-f]{12}/g, '$1<branch> <hash>')
        .replace(/(alfred-code\.stamp @ )[0-9a-f]{12}/g, '$1<hash>');
}

/** The selection a walk picked: the installed set plus one add (a skill) and one drop (a plugin on the plugin-route fixtures, else a skill). */
export function picked(name: FixtureName, installed: Record<string, unknown>): Record<string, unknown>
{
    const out = structuredClone(installed);
    const plugins = out.plugins as { name: string; scope: string }[];
    const dropPlugin = plugins.some((p) => p.name === 'claude-hud') && name !== 'workspace-child';
    out.skills = [...(out.skills as string[]).filter((n) => dropPlugin || n !== 'npm'), 'dotnet-realtime'];
    if (dropPlugin) out.plugins = plugins.filter((p) => p.name !== 'claude-hud');
    return out;
}

/** The lines of a raw delta as the installer's own flags. */
export function installerItems(delta: string): { adds: string[]; drops: string[] }
{
    const lines = delta.split('\n');
    return {
        adds: lines.filter((line) => line.startsWith('add ')).flatMap((line) => ['--add', line.slice('add '.length)]),
        drops: lines.filter((line) => line.startsWith('drop ') || line.startsWith('keep-parked ')).flatMap((line) => ['--drop', line.replace(/^drop /, '')]),
    };
}
