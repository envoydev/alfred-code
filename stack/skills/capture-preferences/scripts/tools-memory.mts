// tools-memory.mts - the memory mode and where it is switched off.
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import type { Env, MemorySetting, Variables } from './tools-types.mts';
import { loader, readText } from './tools-base.mts';
import { readJsonFile } from './tools-registrations.mts';

// The memory mode (ALFRED_CODE_MEMORY), one of the stack's variables: the loader's winner (settings.local.json, the
// project's variables.json, settings.json, the account file, the process env, a linked member - spec D4). Anything but
// exactly `custom` or `docs` is the default, so a typo never leaves a project without Claude's own memory.
// `layers` as the loader takes it: 'team' is the value under a developer's own settings.local.json. The choice is
// { name, value } - `name` the layer it came from ('settings.local.json', 'own', 'env' or a member) - or null.
export function memoryChoice(projectRoot: string, env: Env = process.env, layers = 'all'): { name: string; value: string } | null
{
    const got: Variables = loader ? loader.variablesOf(projectRoot, { env, layers }) : { values: { ...env }, from: {} };
    const value = got.values.ALFRED_CODE_MEMORY;
    return value === undefined || value === '' ? null : { name: got.from.ALFRED_CODE_MEMORY || 'env', value };
}
export function memoryMode({ projectRoot, env = process.env }: { projectRoot: string; env?: Env }): string
{
    const choice = memoryChoice(projectRoot, env);
    return choice && (choice.value === 'custom' || choice.value === 'docs') ? choice.value : 'default';
}

// The `autoMemoryEnabled` in effect here: the narrowest file that sets the key (settings.local.json, settings.json, then the
// account's), Claude Code's precedence - a broader value a narrower one outranks decides nothing. `file` is shown
// project-relative, `~/`-relative, or in full; `project` says it is one of the project's own two files.
export function memorySetting({ projectRoot, env = process.env, home = os.homedir() }: { projectRoot: string; env?: Env; home?: string }): MemorySetting | null
{
    const account = path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json');
    for (const abs of [path.join(projectRoot, '.claude', 'settings.local.json'), path.join(projectRoot, '.claude', 'settings.json'), account])
    {
        const data = readJsonFile<{ autoMemoryEnabled?: unknown }>(abs);
        if (!data || typeof data !== 'object' || !Object.hasOwn(data, 'autoMemoryEnabled')) continue;
        const under = (dir: string): string | false => abs.startsWith(dir + path.sep) && path.relative(dir, abs).split(path.sep).join('/');
        return { file: under(projectRoot) || (under(home) ? `~/${under(home)}` : abs), abs, value: data.autoMemoryEnabled, project: abs !== account };
    }
    return null;
}
// The file whose `autoMemoryEnabled: false` is in effect here, as a list of none or one.
export function memoryOffIn(opts: { projectRoot: string; env?: Env; home?: string }): string[]
{
    const s = memorySetting(opts);
    return s && s.value === false ? [s.file] : [];
}
// The team's custom switch-off kept for a developer whose settings.local.json answers default: the team's files (the
// project's variables.json, settings.json beneath it) still say custom, so every update keeps its false (settings.mts, fix-pass
// review I1) and only this developer's file can turn Claude's own memory back on.
export function teamSwitchOff(projectRoot: string, setting: MemorySetting | null, env: Env = process.env): boolean
{
    if (!setting || setting.value !== false || setting.abs !== path.join(projectRoot, '.claude', 'settings.json')) return false;
    const choice = memoryChoice(projectRoot, env, 'files');
    const team = memoryChoice(projectRoot, env, 'team');
    return choice !== null && choice.name === 'settings.local.json' && choice.value !== 'custom' && team !== null && team.value === 'custom';
}

// Whose switch-off that false is when the stack wrote it, else null. Custom memory's: the stamp's ledger records it in that
// file at its value - after a hand-edit back to default it is the stack's until the next update removes it, never 'yours'
// (final review M6). The old memory server's: an install from before its retirement never ledgered it, and the first update
// past it lifts the false from the run's own file (alfred-code.js liftMemorySwitchOff, fix-pass review m5).
const MEMORY_SERVER_RETIRED_IN = '2.10.1';
export function stackSwitchOff(projectRoot: string, setting: MemorySetting | null): string | null
{
    if (!setting || !setting.project || setting.value !== false) return null;
    const text = readText(path.join(projectRoot, '.claude', 'alfred-code.stamp')) || '';
    const field = (key: string): string => ((text.match(new RegExp(`^${key}: *(.*)$`, 'm')) || [])[1] || '').trim();
    const hash = crypto.createHash('sha256').update('false').digest('hex');
    const name = path.basename(setting.abs);
    if (field('managed-settings').split(',').map((s) => s.trim()).includes(`${name}:autoMemoryEnabled=${hash}`)) return "custom memory's switch-off";
    const version = field('version').split('.').map(Number);
    const floor = MEMORY_SERVER_RETIRED_IN.split('.').map(Number);
    const at = version.findIndex((n, i) => n !== floor[i]);
    const older = version.length === 3 && version.every(Number.isInteger) && at !== -1 && (version[at] as number) < (floor[at] as number);
    return older && name === (field('scope') === 'local' ? 'settings.local.json' : 'settings.json') ? "the old memory server's switch-off" : null;
}
