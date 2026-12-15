// guard-fresh-session-start-state.mts - the per-run state of guard-fresh-session-start-command.mts, as one cell (Rule S of the file-splits plan).
// The command file is imported afresh on every run and assigns each field at the place its `let` or `const` stood, so a run starts from the
// values it started from before; the parts of the hook read and write the fields here and keep no state of their own.
import type { Fresh, Payload, Prelude, TickFlat, TickFolder } from './guard-fresh-session-start-types.mts';
export type GuardFreshSessionStartState = {
  payload: Payload;
  fresh: Fresh;
  envOf: (env: NodeJS.ProcessEnv, suffix: string) => string | undefined;
  unattended: (input?: Payload, env?: NodeJS.ProcessEnv) => boolean;
  harnessPrompt: (prompt: unknown) => boolean;
  flowEndStep: Prelude['flowEndStep'];
  skill: string;
  askedOffer: (() => void) | null;
  planStatusMod: typeof import('./plan-status-command.mts') | null | undefined;
  autoRefused: string;
  autoAlreadyOn: boolean;
  EVENT: string;
  ASK_GAP: { id: string, gapH: number, gapMs: number, wait: { ms: number, from: string }, marker: string } | null;
  TICK: TickFlat | TickFolder | null;
  FRESH_OFF: boolean;
  COMPACT_INSTEAD: boolean;
  COMPACT_WHY: string;
  ctxThreshold: Fresh['ctxThreshold'];
  isOrchestration: (n: string) => boolean;
};
export const guardFreshSessionStartState = {} as GuardFreshSessionStartState;
