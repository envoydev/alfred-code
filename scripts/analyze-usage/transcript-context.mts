// what one pass over a transcript carries from row to row; transcript-state.mts builds a new one for each file.

import type { Dict, DocTouchState, MsgRec, Pending, StatsBuilding, ToolCallIx, ToolInfo } from './types.mts';

export type TranscriptContext = {
  s: StatsBuilding;
  msgReg: Map<string, MsgRec>; // message.id -> {model, skill, carried, u:{in,cc,cr,out}} folded max per field
  seenToolUse: Set<string | undefined>; // the tool_use ids read, one kept across duplicated assistant lines
  toolById: Map<string | undefined, ToolInfo>;
  pendingDocTouch: Map<string | undefined, [string, DocTouchState][]>; // tool_use id -> the docs its shell command touched, tallied once the result shows it ran
  pendingDocsJs: Map<string | undefined, Set<string>>; // tool_use id -> Set of docs.js verbs the call ran (show, toc, set, where)
  pendingGitActs: Map<string | undefined, { commits: number; merges: number; checked: boolean; ts: string | null }>; // tool_use id -> { commits, merges } - released on a non-error result
  promptParents: Set<string>; // parentUuid of a counted user turn - siblings are the same turn
  prevCtx: number | null;
  prevMsgReg: MsgRec | null; // the previous API message's folded usage - its output is in the next context too
  liveImgTok: number; // measured image tokens still in context - re-sent on every message until a reset
  pending: Pending[]; // tool results since the previous counted assistant msg
  compactMeta: number; // compaction boundary rows - one compaction writes a boundary and a summary, so they are never added up
  compactSummary: number; // compaction summary rows, read only for a transcript with no boundary row
  idleReplyTs: string | null; // the last main-thread reply, which the idle-compaction timing starts at
  idlePrompt: boolean; // a prompt since that reply could have started a model call
  idleCommand: boolean; // so could a command row, until a local command's output row follows it
  replySinceBoundary: boolean;
  spanBeforeBoundary: string | null; // the session's last activity before the latest compaction
  lastSkill: string | null; // the last skill stamp, carried forward over messages that name none
  answeredBeforeWindow: boolean; // the session's first answer sits before the --from of a windowed run
  companionOf: Dict<string>; // skill -> the parent skill it was loaded in service of
  activeInvoke: { skill: string; msgs: number } | null; // { skill, msgs } - last non-companion Skill call + msgs since
  askSinceInvoke: boolean; // an AskUserQuestion between the parent invoke and a Skill call: the user opened a new phase, so that skill is no companion
  prevCache: { cr: number; cc: number } | null; // { cr, cc } of the previous first-sighted API message
  afterCompaction: boolean; // the next API message is an EXPECTED rebuild, not a miss
  rereadTrackers: { ts: string | null; before: Set<string>; seen: Set<string>; files: number; chars: number }[];
  rosters: { skills: Set<string> | null; agents: Set<string> | null }; // the roster Sets, sorted into s.availableSkills / s.availableAgents at the end
  readPaths: Set<string>; // every file read so far, by the path the call named
  toolSeq: number; // tool_use ordinal in this transcript
  navRecent: (string | null)[]; // locate class of the last NAV_WINDOW own tool calls
  lastCheckSeq: number; // ordinal of the last test / build / lint / ci-status call
  checkLogs: Set<string>; // files a check redirected its output into - a later read of one is its result
  turnHadCheck: boolean; // a check ran, or a seat was dispatched, since the last human turn
  msgText: Map<string | undefined, string>; // message.id -> text so far (one message arrives as several rows)
  turns: { role: string; len: number; interrupt?: boolean }[]; // { role, len } - the correction-streak view, as the hook builds it
  pendingSaves: { ts: string | null; left: number }[]; // corrections still inside their save window: { ts, left }
  lastAsstId: string | null;
  lastToolName: string | null | undefined; // attributes isMeta skill-body injections to spike causes
  slashPending: { name: string } | null; // { name } - a slash command whose expansion row has not arrived yet
  skillCallIds: Map<string | undefined, string>; // Skill tool_use id -> skill: its body arrives as an isMeta row naming that id
  callIdxById: Map<string | undefined, ToolCallIx>; // tool_use id -> its toolCallIdx entry, which takes the result's timestamp
  rewriteOf: Map<string | undefined, string[]>; // tool_use id -> the hooks that rewrote its input before it ran
  lastSkillResult: string | null | undefined; // the Skill call whose result came last, for a body row that names no id
  prevAssistantNoTool: string | null; // ts of an end_turn assistant msg with no tool_use
  stopFlowOpen: boolean; // an unheld stop counts only inside a flow: a flow command or skill opens it, a Completed: stamp, a completed plan or a /clear closes it
  planCompleteCalls: Set<string | undefined>; // the calls that ran plan-status.js complete: the flow closes on their result's own ok line
  receiptProbed: boolean; // a COMMIT-GATE receipt with a probe of what ran checks the next commit
};
