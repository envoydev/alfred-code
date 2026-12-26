// Lint check 48's one touch of the outside world: it reads the plugin manifest, the hook files and the installer's copy lists.
import fs from 'node:fs';
import path from 'node:path';
import * as fileGuards from '../../stack/hooks/file-guards-command.mts';
import { RIDERS } from '../../stack/hooks/history-session-command.mts';
import * as shellGuards from '../../stack/hooks/shell-guards-command.mts';
import * as buildMod from '../build-marketplace.mts';
import { HOOK_ENGINES, HOOK_MODULES } from '../install/alfred-code-lists.mts';
import { errorMessage } from '../lint-skills/values.mts';
import { ROOT } from '../lint-skills/constants.mts';
import { COMMAND_SUFFIX, ENTRY_SUFFIX, HOOKS_DIR, PLUGIN_MANIFEST, RIDER_HOST } from './constants.mts';
import { gateFinding, launchedHooks, unwiredFindings, wiredHooks } from './judge.mts';
import type { Riders } from './types.mts';

const asEntry = (name: string): string => `${name}${ENTRY_SUFFIX}`;
const DISPATCHERS: ReadonlySet<string> = new Set([asEntry(shellGuards.SELF), asEntry(fileGuards.SELF)]);
const RIDERS_OF: Riders = {
    [asEntry(shellGuards.SELF)]: shellGuards.GUARDS.map(asEntry),
    [asEntry(fileGuards.SELF)]: fileGuards.NAMES.map(asEntry),
    [RIDER_HOST]: RIDERS.map(asEntry),
};

/**
 * The hook files an install copies as an engine or a module, so no manifest row wires them: the installer's own lists. A
 * dispatcher is on them too and still needs its row, so it is left out.
 */
export const copiedHookFiles = (): Set<string> => new Set([...HOOK_ENGINES, ...HOOK_MODULES].filter((file) => !DISPATCHERS.has(file)));

// A thin entry's code sits in its command file, so the two are read as one text.
function hookText(file: string): string
{
    const entry = path.join(ROOT, HOOKS_DIR, file);
    const command = `${entry.slice(0, -ENTRY_SUFFIX.length)}${COMMAND_SUFFIX}`;
    return [entry, command].filter((name) => fs.existsSync(name)).map((name) => fs.readFileSync(name, 'utf8')).join('\n');
}

/**
 * Check 48: the stack hooks ride the core entry, GENERATED from the manifest's own hooks[] wiring table, so the plugin route
 * and the settings.json route cannot drift. A matcher edited in one place and not the other is the bug this catches: the copied
 * hook would still gate a tool the plugin hook no longer sees, or the reverse.
 * @param liveIn - a parsed plugin manifest for a test; the lint reads the committed file.
 */
export function lintHooksEntry(liveIn?: Record<string, unknown>): string[]
{
    let wanted: ReturnType<typeof buildMod.coreEntry>;
    let events: ReturnType<typeof buildMod.hooksBlock>;
    try { wanted = buildMod.coreEntry(); events = buildMod.hooksBlock(buildMod.parseHookWirings()); }
    catch (err) { return [`the core's hooks could not be generated: ${errorMessage(err)}`]; }

    let live = liveIn;
    if (!live)
    {
        try { live = JSON.parse(fs.readFileSync(path.join(ROOT, PLUGIN_MANIFEST), 'utf8')); }
        catch (err) { return [`${PLUGIN_MANIFEST} could not be read: ${errorMessage(err)}`]; }
    }
    if (!live || live.name !== wanted.name) return [`${PLUGIN_MANIFEST} is not the \`${wanted.name}\` manifest - run \`npm run plugin-manifest\`.`];

    const stale = JSON.stringify(live.hooks) === JSON.stringify(wanted.hooks) ? []
        : [`the \`${wanted.name}\` plugin manifest's hooks are STALE against the manifest's hooks table - run \`npm run plugin-manifest\` (\`node scripts/build-marketplace.mts --hooks-entry\` prints the wanted block).`];
    const onDisk = new Set(fs.readdirSync(path.join(ROOT, HOOKS_DIR)));
    const launched = launchedHooks(events, onDisk);
    const wired = wiredHooks(launched.files, RIDERS_OF);
    const gates = [...wired].filter((file) => onDisk.has(file)).map((file) => gateFinding(file, hookText(file), DISPATCHERS.has(file)));
    return [...stale, ...launched.findings, ...unwiredFindings(onDisk, wired, copiedHookFiles()), ...gates.filter((finding) => finding !== null)];
}
