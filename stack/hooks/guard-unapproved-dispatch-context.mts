// guard-unapproved-dispatch-context.mts - the locals of main that its lifted functions read, as one type (Rule L of the file-splits plan, task H5).
// A part of guard-unapproved-dispatch-command.mts, whose main it was lifted out of. It holds no state of its own: the context of one call carries it. What the hook is for: see the command file head.
// main makes one object of this type per call; nothing here is a value.
import type { AgentCap, HookPayload, Layout, Prelude, ToolInput } from './guard-unapproved-dispatch-steps.mts';

export type DispatchContext = {
  UNTRUSTED_CONTENT: string;
  unsetRepo: boolean;
  approvalStamp: Prelude['approvalStamp'] | null;
  payload: HookPayload;
  agentCap: AgentCap | null;
  input: ToolInput;
  SYMBOL_LEAD: RegExp;
  NAMED_AFTER: RegExp;
  root: string;
  planStatusMod: typeof import('./plan-status-command.mts') | null | undefined;
  layout: Layout | null;
  ENTRY_FILE: string;
};
