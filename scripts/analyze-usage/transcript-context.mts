// the context object of analyzeTranscript: its locals that the lifted row steps read or write (Rule L, one per call).

import type { Dict, DocTouchState, MsgRec, Pending, StatsBuilding, ToolCallIx, ToolInfo } from './types.mts';

export type TranscriptContext = {
  s: StatsBuilding;
  msgReg: Map<string, MsgRec>; // message.id -> {model, skill, carried, u:{in,cc,cr,out}} folded max per field
  seenToolUse: Set<string | undefined>; // tool_use id dedup across duplicated assistant lines
  toolById: Map<string | undefined, ToolInfo>;
  pendingDocTouch: Map<string | undefined, [string, DocTouchState][]>; // tool_use id -> { name, skill }
  pendingDocsJs: Map<string | undefined, Set<string>>; // tool_use id -> Set of docs.js verbs the call ran (show, toc, set, where)
  pendingGitActs: Map<string | undefined, { commits: number; merges: number; checked: boolean; ts: string | null }>; // tool_use id -> { commits, merges } - released on a non-error result
  promptParents: Set<string>; // parentUuid of a counted user turn - siblings are the same turn
  prevCtx: number | null;
  prevMsgReg: MsgRec | null; // the previous API message's folded usage - its output is in the next context too
  liveImgTok: number; // measured image tokens still in context - re-sent on every message until a reset
  pending: Pending[]; // tool results since the previous counted assistant msg
  compactMeta: number;
  compactSummary: number;
  idleReplyTs: string | null;
  idlePrompt: boolean;
  idleCommand: boolean;
  replySinceBoundary: boolean;
  spanBeforeBoundary: string | null;
  lastSkill: string | null;
  companionOf: Dict<string>; // skill -> the parent skill it was loaded in service of
  activeInvoke: { skill: string; msgs: number } | null; // { skill, msgs } - last non-companion Skill call + msgs since
  askSinceInvoke: boolean; // an AskUserQuestion between the parent invoke and a Skill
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
  CONTINUATION_RE: RegExp;
  lastToolName: string | null | undefined; // attributes isMeta skill-body injections to spike causes
  slashPending: { name: string } | null; // { name } - a slash command whose expansion row has not arrived yet
  skillCallIds: Map<string | undefined, string>; // Skill tool_use id -> skill: its body arrives as an isMeta row naming that id
  callIdxById: Map<string | undefined, ToolCallIx>; // tool_use id -> its toolCallIdx entry, which takes the result's timestamp
  rewriteOf: Map<string | undefined, string[]>; // tool_use id -> the hooks that rewrote its input before it ran
  lastSkillResult: string | null | undefined; // the Skill call whose result came last, for a body row that names no id
  prevAssistantNoTool: string | null; // ts of an end_turn assistant msg with no tool_use
  stopFlowOpen: boolean;
  planCompleteCalls: Set<string | undefined>;
  receiptProbed: boolean;
};
