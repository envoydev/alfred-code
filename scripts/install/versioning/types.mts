// The shapes the docs versioning ranking and its notices take and answer.
import type { Advice as SeedAdvice } from '../docs.mts';

/** The seed rule's answer as the ranking reads it: `firm` says the project's own layout decides it. */
export interface Advice {
    value: string;
    firm?: boolean;
}
export interface Ranked {
    value: string;
    source: string;
}
export interface RankInput {
    flag?: string | null | undefined;
    carry?: string | null | undefined;
    reseed?: string | null | undefined;
    own?: string | undefined;
    firm?: Advice | undefined;
    chain?: string | undefined;
    linked?: boolean | undefined;
}
export interface SeedInput {
    value?: string | undefined;
    atLedgerHash?: boolean | undefined;
    answeredEnv?: unknown;
    firm?: boolean | undefined;
    chain?: string | undefined;
    linked?: boolean | undefined;
    heldElsewhere?: boolean | undefined;
    noRepo?: boolean | undefined;
}
export interface NoticeInput {
    scope: string;
    tracked: boolean;
    before: unknown;
    after: unknown;
    value: string;
    source: string;
    seed: string;
    ownLine?: string | undefined;
    ledgerRow?: unknown;
    answered?: boolean | undefined;
    chain?: string | undefined;
    said?: string[];
    /** The variables file the own line is in, as its notice names it. */
    file: string;
}
export interface EffectiveInput {
    projectRoot: string;
    scope?: string | null | undefined;
    docsPath?: string | null | undefined;
    dataRoot?: string | undefined;
    env?: NodeJS.ProcessEnv | undefined;
    flag?: string | null | undefined;
    carry?: string | null | undefined;
    reseed?: string | null | undefined;
    ledgerRows?: Record<string, string> | null | undefined;
    answeredEnv?: string[] | null | undefined;
}
export interface EffectiveVersioning {
    value: string;
    source: string;
    advice: SeedAdvice;
    linked: boolean;
    chain: string | undefined;
    stale: string[];
}
