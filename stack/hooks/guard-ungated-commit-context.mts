// guard-ungated-commit-context.mts - what one call of the commit gate knows, as one type: the payload, the parsed command, the acts it names, the bar and the receipts.
// A part of guard-ungated-commit-command.mts. It holds no state of its own: the context of one call carries it. What the hook is for: see the command file head.
// `main` makes one object of this type per call; nothing here is a value.
import type { AskMatch, BarSet, Call, CommitMatch, CommitSet, ForgeAct, ForgeLib, GitSafe, Payload, PublishMatch, Scan, Scope, ShellWrites, GitRead, Parsed, ReviewSnapshot, StagedRead, Verdict } from './guard-ungated-commit-types.mts';

/** The name a refusal gives the act that publishes (PUBLISH_VERB). */
export type PublishVerb = 'merge' | 'git push' | 'a git call that may push' | 'open a change request' | 'publish' | 'branch write' | 'release';
/** One receipt as the gate read it: the file read, the file a refusal says to write, and the verdict on what it holds. */
export type ReceiptRead = Verdict & { gate: string, write: string, stale: boolean };

export type UngatedCommitContext = {
  layout: typeof import('./layout.mts') | null;
  gitSafe: GitSafe;
  payload: Payload;
  nativePath: ((p: string) => string) | null;
  sw: ShellWrites;
  gitCwd: string;
  gitRead: GitRead;
  command: string;
  parsed: Parsed | null;
  calls: Call[];
  bareText: string | null;
  heldNote?: string | undefined;
  commitCall: Call | undefined;
  commitMatch: CommitMatch | null;
  publishMatch: PublishMatch | null;
  createsPr: { at: number, act: string } | null;
  createsRelease: string;
  askMatch: AskMatch | null;
  forgeLib: ForgeLib | null;
  awaySince?: number | undefined;
  isMcpCall: boolean;
  chainedPublish: ForgeAct[];
  addCalls: Call[];
  projectDir: string;
  callDir: (word: { at: number; }) => string;
  root: string;
  gitTop: string | null;
  preExistingCache: Set<string> | undefined;
  ACT_SCANNERS: RegExp[];
  bareSkill: (s: unknown) => string;
  reviewKind: ((s: unknown) => string) | (() => null);
  outcomeParts: (text: unknown) => string[];
  reviewsMet: (name: unknown, args: unknown, ended?: readonly string[]) => string[];
  reviewsAsked: (name: unknown, after: unknown, before?: unknown) => Array<string | null>;
  reviewsRead: (name: unknown, after: unknown, before?: unknown) => Array<[string, string]>;
  REVIEW_SKILL: RegExp;
  REVIEW_SEAT: RegExp;
  reviewTargets: (name: unknown, args: unknown, base: string) => string[] | null;
  reviewCovers: (targets: string[] | null, abs: string) => boolean;
  briefTargets: (prompt: unknown, base: string) => string[] | null;
  REVIEW_PROOF: Record<string, RegExp>;
  reviewProof: (name: unknown) => string;
  readReviewSnapshots: (root: string, sessionId: unknown) => ReviewSnapshot[];
  heldByReview: (reviews: ReviewSnapshot[], abs: string, content?: string | Buffer<ArrayBufferLike> | undefined) => boolean;
  _scan: Scan;
  gated: boolean;
  actOf: (a: ForgeAct) => PublishVerb;
  shown: PublishVerb;
  pushReceiptRead: ReceiptRead | null;
  merges: Array<{ m: ForgeAct, at: number | undefined, shown: string }>;
  hiddenChars: { hiddenInLine: (text: unknown, lineNo: number, file: string, bomAllowed: (file: string) => boolean) => string[] } | null;
  scopeCache: Scope | undefined;
  commitSetCache: CommitSet | undefined;
  commitSetBarCache: CommitSet | undefined;
  stagedMemo?: Map<string, StagedRead> | undefined;
  barSetCache: BarSet | undefined;
  set: BarSet;
  files: number;
  lines: number;
  /** The COMMIT-GATE receipt of a commit past the trivial bar. */
  receipt: ReceiptRead;
  head: string;
  envOf: (env: Record<string, string | undefined>, suffix: string) => string | undefined;
  SECRET_SHAPE: RegExp;
  PEM_PRIVATE: RegExp;
  gitTimeout: () => number;
  gitTimedOut: (e: unknown) => boolean;
  ENTRY_FILE: string;
  docsRootEnv: () => string;
  segmentsOf: (c: unknown) => string[][];
};
