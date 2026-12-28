// The lines init reads: the plan's, and the answers of a run nobody attends.
import { stateLine } from '../install/marketplace-autoupdate-command.mts';
import { instructionsBothLine } from '../install/workspace.mts';
import { CAPTURE, DEFAULT_MODES, DESTRUCTIVE_MACHINE, MACHINE } from './constants.mts';
import type { MachineRow, Planned, UnattendedInput } from './types.mts';

const machineLine = ({ what, state, detail }: MachineRow): string => (state === MACHINE.present ? `machine: ${what} - present` : `machine: ${what} - ${state}: ${detail}`);

/** The plan as printed, its count line last. */
export function render({ machine, captures, instructionsBoth, autoUpdate }: Planned): string[]
{
    const both = instructionsBothLine(instructionsBoth);
    const count = (...states: string[]): number => machine.filter((row) => states.includes(row.state)).length;
    return [
        ...machine.map(machineLine),
        ...captures.map(({ skill, topic, state, detail }) => `capture: ${skill} ${topic} - ${state}: ${detail}`),
        stateLine(autoUpdate),
        ...(both ? [both] : []),
        `init-plan: ${count(MACHINE.missing, MACHINE.refresh)} to install, ${count(MACHINE.blocked)} blocked, ${captures.filter((row) => row.state === CAPTURE.run).length} captures to run`,
    ];
}

// Asked only while the mode is the stack's default: a mode already chosen is configure's to change. Docs mode is the recommended
// answer wherever it can be written, and the copy of the old memory files with it. Where git versions the docs the copy would commit
// this account's own memory files unread, so an unattended run starts empty there and the old files stay at their place.
function memoryLines(docsWritable: boolean, copyCount: number, docsCommitted: boolean): string[]
{
    const place = `unattended: Memory for this project? -> ${docsWritable ? "Native, in this repo's docs" : "Native, Claude's default place"} (Recommended)`;
    if (!docsWritable || copyCount <= 0) return [place];
    return [place, docsCommitted
        ? `unattended: Copy your ${copyCount} memory files to the new place? -> Start empty (the copy would commit this account's memory files with the docs, unread - they stay at their default place)`
        : `unattended: Copy your ${copyCount} memory files to the new place? -> Copy them (Recommended)`];
}

/**
 * The answer to each ask init itself owns, for a run nobody attends: the recommended option, unless it is destructive or needs a
 * person (setup-plugin/references/init-bootstrap.md, 'Unattended').
 */
export function unattended({ machine, instructionsBoth, autoUpdate, ...modes }: UnattendedInput): string[]
{
    const { memory = DEFAULT_MODES.memory, ownNavigation = DEFAULT_MODES.ownNavigation, docsWritable = DEFAULT_MODES.docsWritable } = modes;
    const { copyCount = DEFAULT_MODES.copyCount, docsCommitted = DEFAULT_MODES.docsCommitted } = modes;
    const missing = machine.filter((row) => row.state === MACHINE.missing).map((row) => row.what);
    return [
        ...(missing.length ? [`unattended: machine installs -> install ${missing.join(', ')}`] : []),
        ...machine.filter((row) => DESTRUCTIVE_MACHINE.includes(row.state))
            .map((row) => `unattended: machine installs -> skip ${row.what} (a refresh replaces the account's existing status line - destructive)`),
        ...(memory === DEFAULT_MODES.memory ? memoryLines(docsWritable, copyCount, docsCommitted) : []),
        ...(ownNavigation ? [] : ["unattended: Navigation in files? -> Agent decides, the stack's order (Recommended)"]),
        'unattended: AGENTS.md -> fill it in (Recommended)',
        ...(instructionsBoth === 'ask' ? ['unattended: instructions-both -> load'] : []),
        ...(autoUpdate?.state === 'ask' ? ['unattended: auto-update -> Turn it on (Recommended)'] : []),
    ];
}
