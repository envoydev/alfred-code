// The shapes of the lint's cite sweep (scripts/lint-cite-sweep/).
import type { ClosureKind } from '../lint-skills/types.mts';

/** One file the sweep reads: its label in a finding and the artifact that owns it, null for the base template. */
export type ScannedFile = { label: string; file: string } & ({ kind: ClosureKind; owner: string } | { kind: null; owner: null });
