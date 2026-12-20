import type { RECONCILE_LAYERS, STATE } from './reconcile-constants.mts';

export type ReconcileLayer = (typeof RECONCILE_LAYERS)[number];
export type RowState = (typeof STATE)[keyof typeof STATE];

/** The text of the audit outputs one layer table is built from. */
export interface ReconcileInput
{
    /** `redundant.out`: the `redundant:` lines. */
    redundant: string;
    /** `missing.out`: the `missing:` lines. */
    missing: string;
    /** `evidence.out`: the `evidence-missing:` and `no-evidence:` lines. */
    evidence: string;
    /** `preflight.out`: the `migration:` lines and the indented lines under each. */
    migrations: string;
    /** The names in the read-back's `plugins_disabled`. */
    disabled: readonly string[];
    /** The names of this layer's kind in the read-back's `own_copies`: a MISSING agents or skills row of one reads `MISSING (yours)`. */
    ownCopies: readonly string[];
}

export interface ReconcileRow { name: string; state: RowState; reason: string }
export interface AuditLine { category: string; name: string; reason: string }
export interface MigrationEntry { why: string; remove: string[]; unwire: string }
