// What lint check 48 decides about the hook files: how each is launched, that each is wired or on the installer's copy list,
// and that each wired one stands down for its copied twin. Pure: effects.mts hands the names and the texts in.
import { CODE_FILE, ENTRY_SUFFIX, GATE_MARK, HOOK_ARGUMENT, HOOKS_DIR, LAUNCHER } from './constants.mts';
import type { Launch, LaunchesByEvent, Riders } from './types.mts';

// The launcher shape is part of the contract: exec form, `node` itself with the script its first argument - no shell, so Windows
// starts one process per hook and never a Git Bash console; a bare script path needs the exec bit, which git carries into the
// plugin cache as committed.
function launchedFile(launch: Launch): string | null
{
    if (launch.command !== LAUNCHER || !Array.isArray(launch.args)) return null;
    return HOOK_ARGUMENT.exec(String(launch.args[0] || ''))?.[1] ?? null;
}

const spelled = (launch: Launch): string => [launch.command, ...(Array.isArray(launch.args) ? launch.args : [])].join(' ');

/**
 * The hook files a hooks block launches, and a finding per launch in another form or of a file that is not there.
 * @param events - the block, as the manifest carries it.
 * @param onDisk - the names in stack/hooks/.
 */
export function launchedHooks(events: LaunchesByEvent, onDisk: ReadonlySet<string>): { files: string[]; findings: string[] }
{
    const files: string[] = [];
    const findings: string[] = [];
    for (const launch of Object.values(events).flat().flatMap((group) => group.hooks))
    {
        const file = launchedFile(launch);
        if (file === null)
        {
            findings.push(`the core's stack hooks run \`${spelled(launch)}\` - every hook launches in exec form: command node, args ["\${CLAUDE_PLUGIN_ROOT}/stack/hooks/<file>"].`);
            continue;
        }
        files.push(file);
        if (!onDisk.has(file)) findings.push(`the core wires ${file}, which is not in stack/hooks/.`);
    }
    return { files, findings };
}

/** The launched files plus the ones a launched dispatcher runs in its own process. */
export function wiredHooks(launched: readonly string[], riders: Riders): Set<string>
{
    const wired = new Set(launched);
    for (const [dispatcher, files] of Object.entries(riders)) if (wired.has(dispatcher)) for (const file of files) wired.add(file);
    return wired;
}

/** A finding per code file of stack/hooks/ that no manifest row wires and no copy list of the installer names. */
export function unwiredFindings(onDisk: Iterable<string>, wired: ReadonlySet<string>, copied: ReadonlySet<string>): string[]
{
    return [...onDisk].filter((file) => CODE_FILE.test(file) && !wired.has(file) && !copied.has(file))
        .map((file) => `${HOOKS_DIR}/${file} is wired by nothing - add it to hooks[] in meta/stack-manifest.json, or name it in HOOK_ENGINES or HOOK_MODULES (scripts/install/alfred-code-lists.mts).`);
}

/**
 * The finding of a wired hook with no gate of its own, or null.
 * @param text - the entry and its command file, joined.
 * @param isDispatcher - its guards gate themselves, so its own gate is the copied-twin stand-down alone.
 */
export function gateFinding(file: string, text: string, isDispatcher: boolean): string | null
{
    const name = file.slice(0, -ENTRY_SUFFIX.length);
    if (!text.includes(GATE_MARK)) return `${HOOKS_DIR}/${file} carries no stand-down gate - a plugin copy would fire beside a still-wired project copy.`;
    if (isDispatcher)
        return text.includes(`yieldToCopiedTwin('${name}')`) ? null : `${HOOKS_DIR}/${file} does not step aside for its copied twin - yieldToCopiedTwin('${name}').`;
    // Options may follow the name (the dispatch guard's `{ setUp: false }`); the name is what is held.
    return [`standDown('${name}')`, `standDown('${name}',`].some((call) => text.includes(call)) ? null : `${HOOKS_DIR}/${file} names another hook in standDown() - the gate must name itself.`;
}
