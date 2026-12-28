// The shapes of the skill-comply grader and its replay.

/** A matcher: a tool name, or an object over the tool call (see the header). The index signature holds the fields a file may add. */
export interface Matcher
{
    tool?: string; input_match?: string; field?: string; text_match?: string | string[]; text_not_match?: string | string[];
    any?: unknown[]; all?: unknown[]; ref?: string; succeeded?: boolean; answered?: boolean; [key: string]: unknown;
}
/** A matcher spec reaches this file as JSON from an expectation file, so it is `unknown` until `resolve` reads it. */
export type Refs = Record<string, unknown>;
export interface Grader
{
    type: string; name?: string; min?: number; max?: number; match?: unknown; before?: unknown; after?: unknown; after_optional?: boolean;
    tool?: unknown; preceded_by?: unknown; followed_by?: unknown; claim?: unknown; backing?: unknown; per?: unknown;
    capture?: string; field?: string; target?: string; pattern?: string; flags?: string; [key: string]: unknown;
}
export type Step = { id: string; from: string; quote?: string; graders: Grader[]; session?: false | { said?: string } };
export interface RunSpec
{
    max_turns: number; allowed_tools: string[]; stacks: string[]; selection: Record<string, string[]>; trace?: string; model?: string; env?: Record<string, string>;
}
/** An expectation file's data: the shape `checkExpectation` holds a file to. */
export type Expectation = {
    schema_version?: unknown; skill: string; sources?: string[]; prompts: Record<string, string>; run: RunSpec; matchers?: Refs; window?: string; steps: Step[];
};
/** What `grade` and `gradeRun` take from outside this file: conformance.mts hands a claim's own steps and a window cut from a session. */
export interface GradeInput { skill?: unknown; matchers?: Record<string, unknown> | undefined; prompts?: Record<string, string> | undefined; run?: { trace?: string | undefined } | undefined; steps: { id: string; graders?: Grader[] | undefined }[] }
export interface EventInput { tool: string; input: Record<string, unknown>; inputText?: string | undefined; failed?: boolean | undefined; timedOut?: boolean | undefined; ts?: number | null | undefined }
export interface RunInput { events: EventInput[]; marks: Mark[]; bad: number; users?: string[]; lastMessage?: string | undefined }
/** A run as the graders read it: the users and the last message are always there (`gradeRun` fills a window's missing ones). */
export interface GradedRun extends RunInput { users: string[]; lastMessage: string }
export interface LoadedExpectation { file: string; dir: string; data: Expectation }
/** The release's items by kind (meta/stack-graph.json). */
export type ReleaseGraph = Record<string, Record<string, unknown> | undefined>;
/** What an expectation file is held against: a source's text (null: no such file), the stacks and items of the release (null: unreadable). */
export interface ExpectationFacts { sources: ReadonlyMap<string, string | null>; stacks: Record<string, unknown> | null; graph: ReleaseGraph | null; hasScaffold: boolean }
export interface TraceEvent { tool: string; input: Record<string, unknown>; inputText: string; isError: boolean; failed: boolean; ts: number | null; timedOut?: boolean }
export interface Mark { at: number; kind: string; text: string; compact?: boolean }
export interface ParsedRun { events: TraceEvent[]; users: string[]; lastMessage: string; bad: number; marks: Mark[] }
/** A row of a session file or a stream-json run: the fields this script reads. */
export interface Block { type?: string; id?: string; name?: string; input?: Record<string, unknown>; text?: string; tool_use_id?: string; is_error?: boolean; content?: unknown }
export interface Message { id?: string; content?: string | Block[] }
export interface Attachment { type?: string; prompt?: unknown; content?: unknown; files?: { path?: unknown }[]; path?: unknown; displayPath?: unknown }
export interface Row
{
    type?: string; isSidechain?: unknown; parent_tool_use_id?: unknown; message?: Message; timestamp?: unknown; attachment?: Attachment; isMeta?: unknown; isCompactSummary?: unknown; result?: unknown;
}
export interface Outcome { passed?: boolean; skipped?: boolean; explanation: string }
export interface GraderResult extends Outcome { name: string; type: string }
export type Verdict = 'PASS' | 'FAIL' | 'SKIP';
export interface StepResult { id: string; verdict: Verdict; results: GraderResult[] }
export interface GradeResult { skill: unknown; level: string | null; events: number; unreadable: number; passed: number; graded: number; skipped: number; steps: StepResult[] }
export type ArmGrades = Record<string, GradeResult | null>;
export interface CompareRow { skill: string; level: string; step: string; before: string; after: string; outcome: string }
export interface Comparison { rows: CompareRow[]; worse: number; inconclusive: number; notRun: number; notGraded: number; verdict: string }
export type RepGrade = { steps: { id: string; verdict: string }[] };
export interface RepRow { step: string; before: string; after: string; outcome: string }
export interface Command { cmd: string; kind: string; note?: string | undefined }
export interface PlanShape { skills: string[]; levels: string[]; budget: string | number }
export interface ReplayOptions extends PlanShape { source?: string | undefined; out: string; model?: string | undefined; claude?: string; effort?: string | undefined; tokenKeychain?: string | undefined; tokenEnv?: string | undefined }
/** What a replay's plan reads: the keys to unset, a skill's expectation file, and the selection its fixture installs. */
export interface ReplayReads { envKeys: () => string[]; expectation: (skill: string) => LoadedExpectation; selection: (e: Expectation, root: string) => Record<string, string[]> }
export interface Flags
{
    level?: string; skill?: string; source?: string; out?: string; model?: string; effort?: string; claude?: string; 'max-budget-usd'?: string; 'token-keychain'?: string; 'token-env'?: string;
    json?: boolean; 'dry-run'?: boolean; live?: boolean;
}
