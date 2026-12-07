// The shapes of the install audit (scripts/audit-install/).
import type { SEVERITY } from './constants.mts';

export type Severity = (typeof SEVERITY)[keyof typeof SEVERITY];

// One finding: the table row and the --json entry, in this key order.
export interface Row
{
    severity: Severity;
    where: string;
    finding: string;
    fix: string;
}

// A JSON object read from a config file: every value is unknown until a reader checks it.
export type JsonObject = Record<string, unknown>;

// An old start-folder settings.local.json that sets autoMemoryDirectory, as stack/hooks/layout.mts staleLocalMemoryFiles finds it.
export interface StaleMemoryFile
{
    file: string;
    rootFile: string;
    rootSets: boolean;
}

export interface AuditArgs
{
    root: string;
    asJson: boolean;
}
