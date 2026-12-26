// The shapes of init's plan.
import type { autoUpdateState } from '../install/marketplace-autoupdate-command.mts';
import type { instructionsBothState } from '../install/workspace.mts';
import type { CAPTURE, MACHINE } from './constants.mts';

/** The installed parts, as `update --installed-only --print-plan --plan-out` writes them. */
export interface Inventory { plugins?: ({ name?: string } | null)[]; skills?: string[]; agents?: string[]; left_out?: string[] }

export interface MachineRow { what: string; state: (typeof MACHINE)[keyof typeof MACHINE]; detail: string | null }
export interface CaptureRow { skill: string; topic: string; state: (typeof CAPTURE)[keyof typeof CAPTURE]; detail: string }
/** One capture-awareness part: `seat` null for one that runs wherever the skill is, `output` null for one that decides from disk. */
export interface Capture { skill: string; topic: string; seat: string | null; output: ((docs: string) => string) | null }

export interface Probes
{
    has: (bin: string, env?: NodeJS.ProcessEnv) => boolean;
    file: (p: string) => boolean;
    tsServer: (env?: NodeJS.ProcessEnv) => string;
}
export interface PlanInput
{
    inv: Inventory;
    root: string;
    platform?: NodeJS.Platform;
    env?: NodeJS.ProcessEnv;
    probe?: Pick<Probes, 'has'> & Partial<Probes>;
    pluginRoot?: string;
    managedFile?: string;
}
export interface Planned
{
    machine: MachineRow[];
    captures: CaptureRow[];
    instructionsBoth: ReturnType<typeof instructionsBothState>;
    autoUpdate: ReturnType<typeof autoUpdateState>;
}

/** The modes and the memory facts step 4 of init asks from. */
export interface Modes { memory: string; ownNavigation: boolean; docsWritable: boolean; copyCount: number; docsCommitted: boolean }
export interface UnattendedInput extends Partial<Modes>
{
    machine: { what: string; state: string; detail?: string | null }[];
    captures: unknown[];
    instructionsBoth?: unknown;
    autoUpdate?: { state?: string } | null | undefined;
}
