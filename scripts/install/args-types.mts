// The shapes of the flag surface (install/args.mts).
import type { ENUMS } from './args-constants.mts';

export interface EnumSpec { values: string[]; text: string }
export type EnumKey = keyof typeof ENUMS;
export type StringFlag = EnumKey | 'agents' | 'agentsMine' | 'docsRootLeaveRaw' | 'selection' | 'source' | 'planOut' | 'parentPlan';
export type BooleanFlag = 'forgeCli' | 'keepPins' | 'installedOnly' | 'printPlan' | 'skillsOnly' | 'memoryCopy' | 'all';
/** What parseArgs answers. An empty string means the flag was not given. */
export interface ParsedArgs extends Record<StringFlag, string>, Record<BooleanFlag, boolean>
{
    action: string;
    add: string[];
    drop: string[];
    moveAside: string[];
    scopeOf: Record<string, string>;
    ignored: string[];
    notes: string[];
    docsRootLeave: string[];
}
