import type { EntryPush, HookInput, Reply } from './preferences-session-types.mts';
import { prelude } from './preferences-session-base.mts';
import { DENY_ONLY_ENV, ENTRY_ROOM, EVENT, HOLD_ROUTE, HOOK, INLINE_CAP, SENTENCE_END } from './preferences-session-consts.mts';
import { saveMarks } from './preferences-session-marks.mts';

export const pathLine = (member: string): string => `Project ${member} - paths below are from ${member}/.`;
// The PATH line goes after the first SENTENCE of a hold's reason - the prompt's one-sentence summary, which says what is held and
// names no path - so it still comes before the member-relative paths it governs (the docs-session hold's reasons open with
// 'Docs not read yet in this session.' and name the target after it). A reason whose first line holds no sentence end (this
// hook's holds open with one line ending in a colon) takes the line after its first line; a one-line reason, at its end.
export function withPathLine(reason: string, line: string): string {
  if (!line) return reason;
  const lineEnd = reason.indexOf('\n');
  const head = lineEnd < 0 ? reason : reason.slice(0, lineEnd);
  const end = SENTENCE_END.exec(head);
  if (lineEnd < 0 && !end) return `${reason}\n${line}`;
  const cutAt = end ? end.index + 1 : lineEnd;
  const rest = reason.slice(cutAt).replace(/^[ \t]+/, '');
  return `${reason.slice(0, cutAt)}\n${line}${rest && !rest.startsWith('\n') ? '\n' : ''}${rest}`;
}

function holdCall(input: HookInput, text: string): void {
  const lib = prelude();
  if (lib && lib.askOrBlock) { lib.askOrBlock(input, text, { guard: HOOK, cls: 'route', route: HOLD_ROUTE, env: { ...process.env, ...DENY_ONLY_ENV } }); return; }
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: EVENT.call, permissionDecision: 'deny', permissionDecisionReason: text } })); // guard-ask fallback: no prelude
}

// The run's one answer. `line` is the PATH line of a call that belongs to a member, '' for the start's own project. The pieces
// an actor entering a member is still owed ride it - a denial while the whole stays within INLINE_CAP, else a context of
// ENTRY_ROOM (the first piece always goes) - and each is marked once written.
export function replyOf(line: string): Reply {
  let owed: EntryPush | null = null;
  let isWritten = false;
  const withOwed = (text: string, room: number): { whole: string; keys: string[] } => {
    let whole = text;
    const keys: string[] = [];
    for (const [key, piece] of owed?.pieces ?? []) {
      const next = whole ? `${whole}\n\n${piece}` : piece;
      if (next.length > room - line.length - 1 && (keys.length || whole)) break;
      whole = next;
      keys.push(key);
    }
    return { whole, keys };
  };
  const written = (keys: string[]): void => {
    isWritten = true;
    if (!owed || !keys.length) return;
    owed.marks.entered = keys.length === owed.pieces.length || [...owed.sent, ...keys];
    saveMarks(owed.files, owed.marks);
  };
  const context = (event: string, text: string): void => {
    const { whole, keys } = withOwed(text, ENTRY_ROOM);
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: line && whole ? `${line}\n${whole}` : whole } }));
    written(keys);
  };
  return {
    owe: (push) => { owed = push; },
    context,
    hold: (input, text) => {
      const { whole, keys } = withOwed(text, INLINE_CAP);
      holdCall(input, withPathLine(whole, line));
      written(keys);
    },
    settle: () => { if (owed && !isWritten) context(EVENT.call, ''); },
  };
}
