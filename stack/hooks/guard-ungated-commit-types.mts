// guard-ungated-commit-types.mts - the module-level types of guard-ungated-commit-command.mts.
// A part of that file: types only, erased when the code runs.
export type BarSet = { top: string, tracked: Map<string, number>, untracked: string[], count?: number, own: CommitSet | null, head?: string, base?: string, amendOf?: string | null };
/** The index read once: the count of staged paths that differ from HEAD, and each one's version (null: a staged removal). `unlisted`: the listing failed, so each path is read by itself. */
export type StagedRead = { count: number, blobs: Map<string, Buffer | null>, unlisted?: boolean };
export type Finding = { file: string, line: number, hit: string };
export type Scope = { dryRun: boolean, amend: boolean, tracked: boolean, untracked: boolean, paths: string[], commitPaths: string[], mode: string, unknown: boolean, opaqueWord?: string, messageOnly?: boolean };
export type CommitSet = { top: string, tracked: Map<string, number>, untracked: string[], count: number, opaqueWord?: string };
export type ReceiptOpts = { gate: string, countAgainstTree: boolean, touchedProjects: string[] | null, receiptMtimeMs: number };
/** `quote` / `answered`: the words the receipt rests on, which the small-change route holds to the transcript (unprovenWord). */
export type Verdict = { waived: boolean, verified: boolean, problem: string | null, branch?: string, next?: string, quote?: string, answered?: string };
export type ReviewSnapshot = { files: Record<string, unknown>, id?: unknown, ts?: unknown };
// `loop`: a unit of a loop-quality run, which covers its own files and counts for the type it reviewed (quality-run-proof.mts).
export type CodeReview = { ts: number, targets: string[] | null, args?: string, base?: string, loop?: { part: string, under: (file: string) => boolean, covers: (file: string) => boolean } };
export type ScanCall = { id: string, at: number, seat: boolean, review: string | null, ts: number, apply: (ended: readonly string[]) => void, ended?: string[], seen?: boolean, loop?: { name: string, args: string, base: string, typed: boolean } | undefined };
export type Proof = { at: number, kind: string, after: number, parts: string[] };
export type PendingReceipt = { at: number, ts: number, cmd: string };
export type ReceiptCall = PendingReceipt & { endTs: number, wrote: boolean };
export type Answer = { ts: number, labels: string[], text: string, user: boolean, hook?: boolean, at?: number, picks?: Array<[question: string, label: string]> };
/** What the transcript scan found. */
export type Scan = {
  ran: Set<string>,
  labels: Set<string>,
  typed: string[],
  typedRaw: Array<{ text: string, ts: number, unread?: boolean, at?: number, said?: string, notice?: boolean, rejected?: boolean }>,
  reviews: number[],
  reviewSeat: boolean,
  codeReviews: CodeReview[],
  answers: Answer[],
  refused: Set<string>,
  done: Set<string>,
  typedDone: number[],
  unprovenFindings: Array<string | null>,
  unprovenAt: Array<{ review: string, ts: number }>,
  // the loop-quality runs that ran on another repository than this act's
  elsewhere: Set<string>,
  asks: Set<string>,
};
export type TurnView = { raw: string, gate: string | undefined, clean: string | null, bounds: number[] | null };
export type ActSlices = { z: number, clause: string, before: string, after: string };
export type ForgeAct = { concept: string, strength: 'known' | 'unknown', transport: 'shell' | 'api' | 'mcp', change: string | null, ref: string | null, head: string | null, branch: string | null, why: string, armed?: boolean | undefined, at?: number | undefined, end?: number | undefined };
export type ForgeLib = { CONCEPTS: Record<string, string>, PUBLISH: Set<string>, classify: (payload: Payload) => ForgeAct | null, classifyCommand: (command: string, cwd: string, opts: { parsed: Parsed | null }) => ForgeAct[], pushWouldMove: (argv: string[], cwd: string) => boolean | null, unseenHead: (input: { cwd: string, change?: unknown, sha?: unknown, branch?: unknown, receiptHead?: unknown }) => string | null };
export type PublishMatch = { index: number, call: Call | null, git: boolean, act: string, hidden?: boolean | undefined, forge?: ForgeAct | undefined, opens?: boolean | undefined };
export type AskMatch = ForgeAct & { act: string };
export type CommitMatch = { index: number, call: Call | null, opaque: boolean };
export type Word = { s: number, e: number };
export type RedirTarget = { src: string, s: number, e: number };
export type Redir = { op: string, target: RedirTarget | null };
export type Span = { from: number, to: number };
export type Cmd = { stage: number, words: [Word, ...Word[]], elem: Span, redirs?: Redir[] | undefined };
export type Parsed = { cmds: Cmd[], tooDeep?: boolean | undefined, assignEvents?: unknown[] | undefined };
export type Call = { at: number, subAt?: number | undefined, stop: number, sub: string | null, argv: string[], opaque?: boolean | undefined, xargs?: boolean | undefined, dirs: unknown[], config: unknown[], configEnv: unknown[], gitDir?: unknown, workTree?: unknown };
export type Heredoc = { bodyStart: number, bodyEnd: number, index: number, openEnd: number };
export type GitRead = { command: string, parsed: Parsed | null, calls: Call[], regions: unknown[], unreadAt: number, callDir: (word: { at: number }) => string, orderOf: (a: number, b: number) => number };
/** What shell-writes.mts hands over, as far as this guard reads it. */
export type ShellWrites = {
  gitText: (raw: string, cwd: string) => GitRead,
  heredocsOf: (text: string) => Heredoc[],
  blankHeredocs: (text: string) => string,
  blankComments: (text: string) => string,
  quotedSpans: (text: string) => Array<[number, number]>,
  commandWords: (text: string, parsed?: Parsed | null) => Array<{ name: string, via: string | null }>,
};
export type ToolInput = { command?: unknown, [field: string]: unknown };
export type Payload = { tool_name?: string | undefined, tool_input?: ToolInput | null | undefined, cwd?: string | undefined, session_id?: string | undefined, transcript_path?: string | undefined, hook_event_name?: string | undefined, agent_id?: string | undefined, tool_use_id?: string | undefined };
export type GitOptions = import('child_process').ExecFileSyncOptionsWithBufferEncoding;
export type GitSafe = (argv: string[], opts?: GitOptions) => [string, string[], GitOptions];
export type WriteFn = (chunk: string | Uint8Array, ...rest: unknown[]) => boolean;
/** The members of hook-prelude.mts this guard reads; one marked optional may be missing from an older prelude copy. */
export type Prelude = {
  envOf: (env: Record<string, string | undefined>, suffix: string) => string | undefined,
  standDown: (hook: string) => boolean,
  partOff: (hook: string, part: string) => boolean,
  canAsk: (payload: Payload) => boolean,
  unattended: (payload: Payload) => boolean,
  unattendedStrict?: (payload: Payload) => boolean,
  autoRunFor: (payload: Payload) => boolean,
  userAway: (payload: Payload) => boolean,
  cursorStandDown: (payload: Payload, file: string) => boolean,
  verdictFields: () => object,
  askOrBlock: (payload: Payload, text: string, options: { guard: string, cls: string, route?: string | undefined }) => unknown,
  blockExitCode: (payload: Payload, decision: unknown) => number,
  gitSafe: GitSafe,
  byUser: (row: unknown) => boolean,
  answerSource: (row: unknown) => string,
  bareSkill?: ((s: unknown) => string) | undefined,
  reviewKind?: ((s: unknown) => string) | undefined,
  outcomeParts?: ((text: unknown) => string[]) | undefined,
  reviewsMet?: ((name: unknown, args: unknown, ended?: readonly string[]) => string[]) | undefined,
  reviewsAsked?: ((name: unknown, after: unknown, before?: unknown) => string[]) | undefined,
  reviewsRead?: ((name: unknown, after: unknown, before?: unknown) => Array<[string, string]>) | undefined,
  REVIEW_SKILL?: RegExp | undefined,
  REVIEW_SEAT?: RegExp | undefined,
  reviewTargets?: ((name: unknown, args: unknown, base: string) => string[] | null) | undefined,
  reviewCovers?: ((targets: string[] | null, abs: string) => boolean) | undefined,
  briefTargets?: ((prompt: unknown, base: string) => string[] | null) | undefined,
  REVIEW_PROOF?: Record<string, RegExp> | undefined,
  reviewProof?: ((name: unknown) => string) | undefined,
  readReviewSnapshots?: ((root: string, sessionId: unknown) => ReviewSnapshot[]) | undefined,
  heldByReview?: ((reviews: ReviewSnapshot[], abs: string, content?: Buffer | string) => boolean) | undefined,
  harnessPrompt: (text: string) => boolean,
  sweepStale?: ((dir: string, prefix: string) => void) | undefined,
  tempRoots?: (() => string[]) | undefined,
};
