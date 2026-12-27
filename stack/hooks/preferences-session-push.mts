import fs from 'node:fs';
import path from 'node:path';
import type { Context, Marks, Prelude, RecordFiles, Seat, SeatDocs, ToolsLib } from './preferences-session-types.mts';
import { layout, prelude, toolsLib } from './preferences-session-base.mts';
import { ALL_DOCS, CODE_DOCS, HOOK, INLINE_CAP, MEMORY_BYTES, MEMORY_FLOOR, MEMORY_LINES, MEMORY_NONE, MEMORY_ROOM, PART, PERSONAL_DOC, PUSH_CAP, WINDOWS_LINES, ZSH_LINES } from './preferences-session-consts.mts';
import { bodyLines, clean, nameList } from './preferences-session-docs.mts';
import { readDoc, readDocs } from './preferences-session-files.mts';
import { loadMarks, saveMarks } from './preferences-session-marks.mts';
import { PRECEDENCE, codeNeeds, codeParts, codeReason, namedIn } from './preferences-session-needs.mts';
import { sessionCheckout } from './preferences-session-paths.mts';

// The personal doc as a session's starting context, or '' when it holds nothing but its title and stamps.
export function personalPush(ctx: Context): string {
  const doc = readDoc(ctx, PERSONAL_DOC);
  const body = doc ? clean(doc.text) : '';
  if (!doc || !bodyLines(body).length) return '';
  let shown = body;
  if (body.length > PUSH_CAP) {
    const line = body.lastIndexOf('\n', PUSH_CAP);
    const word = body.lastIndexOf(' ', PUSH_CAP);
    const at = line >= PUSH_CAP / 2 ? line : word >= PUSH_CAP / 2 ? word : PUSH_CAP;
    shown = `${body.slice(0, at).trimEnd()}\n\n[... cut at ${at} of ${body.length} chars - Read ${doc.rel} for the rest]`;
  }
  return `The user's personal preferences - ${doc.rel}, pushed at every session start and after each compaction. They bind `
    + `this session as alfred-preferences.md ranks them:\n\n${shown}`;
}

const cutAtLine = (text: string, fits: (part: string) => boolean): string => {
  let at = text.length;
  while (at > 0 && !fits(text.slice(0, at))) at = text.lastIndexOf('\n', at - 1);
  return at > 0 ? text.slice(0, at) : '';
};
// `used`: the characters the rest of the start's additionalContext holds, the separator before this part included.
export function memoryLine(file: string, text: unknown, used: number): string {
  const head = `Workspace root memory (read-only): ${file}`;
  const left = MEMORY_ROOM - used - head.length - 1;
  if (left < MEMORY_FLOOR) return head;
  let body = String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n').slice(0, MEMORY_LINES).join('\n').trimEnd();
  body = cutAtLine(body, (part) => Buffer.byteLength(part, 'utf8') <= MEMORY_BYTES);
  body = cutAtLine(body, (part) => part.length <= left);
  return body ? `${head}\n${body}` : head;
}
export function memoryText(ctx: Context, used: number): string {
  let dir: string | null | undefined = null;
  try { dir = layout && layout.workspaceMemoryOf ? layout.workspaceMemoryOf(ctx.home) : null; } catch { dir = null; }
  if (!dir) return '';
  const file = path.join(dir, 'MEMORY.md');
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { return ''; }
  return text.trim() ? memoryLine(file, text, used) : '';
}

// A seat's start, or a typed review's: the docs it judges against (`seat` from seatDocs), every section of the project doc
// as far as it fits. With a record to keep (`files`) what was handed is marked there, with `extra` beside it, and the
// entries one room could not hold wait for its first reads; with none, they are named.
export function seatPush(ctx: Context, files: RecordFiles | null, seat: SeatDocs, extra: { arch?: boolean } = {}): string {
  const docs = readDocs(ctx, seat.defs);
  if (!docs.length) return '';
  const marks: Marks = files ? loadMarks(files) : {};
  const needs = codeNeeds(docs, marks, [], true);
  if (!needs.length) return '';
  let handed = codeParts(ctx, needs, INLINE_CAP, true, '', !!files);
  if (files) {
    for (const key of handed.marks) marks[key] = true;
    if (!saveMarks(files, { ...marks, ...extra })) handed = codeParts(ctx, needs, INLINE_CAP, true, '', false);
  }
  const { parts, named, later, laterRel } = handed;
  const isEdit = seat.hold === 'edit';
  return [
    seat.kind === 'architecture'
      ? `The user's architecture preferences - ${PRECEDENCE}; report each place the code departs from one as a smell naming its id (\`ARCHITECTURE-PREFERENCES.md#a3\`), located like any other - whether it is a finding stays your caller's call:`
      : `The user's code preferences - ${PRECEDENCE}. Name the entry id in each decision or finding it shapes:`,
    ...parts,
    ...(named.length ? ['', `Not pasted here - read before a decision it bears on: ${nameList(named, namedIn(needs))}.`] : []),
    ...(later.length ? ['', `Not pasted yet, and they bind this ${isEdit ? 'change' : 'work'}: ${nameList(later, laterRel)} - ${isEdit ? 'your first edit is held, and the retry hands them over' : 'your first Read or symbol lookup hands them over'}, or Read ${laterRel} whole.`] : []),
  ].join('\n');
}

// A chat design load's hand-over (DESIGN_RUN): the code docs in one room, the marks only what was pasted whole, so the
// actor's first scoped edit still hands the rest. '' where nothing is left to hand over.
export function designPush(ctx: Context, files: RecordFiles, marks: Marks): string {
  const needs = codeNeeds(readDocs(ctx, CODE_DOCS), marks, [], true);
  if (!needs.length) return '';
  const handed = codeReason(ctx, needs, [], INLINE_CAP, true, 'design');
  for (const key of handed.marks) marks[key] = true;
  saveMarks(files, marks);
  return handed.text;
}

const shellName = (value: string | undefined): string => String(String(value || '').split(/[\\/]/).pop()).replace(/\.exe$/i, '').toLowerCase();
// CLAUDE_CODE_SHELL where it names a bash or a zsh, else $SHELL where it does (code.claude.com/docs/en/env-vars).
const bashToolShell = (env: NodeJS.ProcessEnv): string | undefined => [env.CLAUDE_CODE_SHELL, env.SHELL].find((value) => /^(?:bash|zsh)$/.test(shellName(value)));
export function hostLines(platform: string = process.platform, shell: string | undefined = bashToolShell(process.env)): string[] {
  const name = shellName(shell);
  const lines = [...(platform === 'win32' ? WINDOWS_LINES : []), ...(name === 'zsh' ? ZSH_LINES : [])];
  return lines.length ? ['Shell commands on this host:', ...lines] : [];
}
// `preferences-session:host` in the off-list drops them and nothing else.
export function hostText(): string {
  try { if ((prelude() as Prelude).partOff(HOOK, PART.host)) return ''; } catch { /* no prelude: on */ }
  return hostLines().join('\n');
}
// The tools area's library, or null with the part switched off or the script absent.
export function orderLib(): ToolsLib | null {
  try { if ((prelude() as Prelude).partOff(HOOK, PART.tools)) return null; } catch { /* no prelude: on */ }
  return toolsLib();
}
// The tool order an actor is told at its start, or '' with the part switched off or the tools script absent. Only the
// main session's start may spend the one suggestion, and only once the part is on.
export function toolsText(ctx: Context, seat: Seat | null): string {
  const lib = orderLib();
  if (!lib) return '';
  try {
    // The one suggestion is spent only by a line that carries it; a tools.js copy older than the split marks first.
    const split = typeof lib.wantsSuggest === 'function' && typeof lib.markSuggested === 'function';
    const suggest = seat === null && (split ? lib.wantsSuggest(ctx.home) : lib.suggestOnce(ctx.home));
    const line = lib.toolsLine({ projectRoot: ctx.home, env: process.env, seat, suggest });
    if (suggest && split && line.includes(lib.SUGGEST_LINE)) lib.markSuggested(ctx.home);
    // Custom memory with nothing to hold the lessons: the main session is told, a seat is not.
    const none = seat === null && lib.memoryMode({ projectRoot: ctx.home, env: process.env }) === 'custom'
      && !lib.jobOrder({ projectRoot: ctx.home, env: process.env, job: 'memory' }).ranks.length;
    // Docs memory not in effect here: the main session is told, a seat is not. It is judged at the session's own
    // checkout - a linked worktree reads its docs from the main checkout (`home`), but its memory setting where it stands.
    // A library copy of tools.js older than this hook (the copy route) has no such line.
    const docs = seat === null && typeof lib.memoryStartLine === 'function' ? lib.memoryStartLine({ projectRoot: sessionCheckout(ctx), env: process.env }) : '';
    return [line, none ? MEMORY_NONE : '', docs].filter(Boolean).join('\n');
  } catch { return ''; }
}
// The note a compact start carries in place of a re-armed hold: the preference docs the actor read before the compaction
// (a mark is `<doc key>` or `<doc key>#<entry>`), and what to do before a change they govern.
export function compactNote(marks: Marks): string {
  const keys = new Set(Object.keys(marks).map((mark) => mark.split('#')[0]));
  const read = ALL_DOCS.filter((d) => keys.has(d.key)).map((d) => d.file);
  if (!read.length) return '';
  return `A compaction dropped the text of the preference docs this session read: ${read.join(', ')}. Their read marks stay, so no hold repeats - `
    + 'read a doc again before you change what it governs.';
}
