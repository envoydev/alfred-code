import fs from 'node:fs';
import path from 'path';
import type { Context, Doc, DocDef, EntryPush, HookInput, Layout, Marks, Member, Need, Prelude, RecordFiles, SeatDocs, SeatFile } from './preferences-session-types.mts';
import { clean, nameList, readDoc } from './preferences-session-docs.mts';
import { ALL_DOCS, CODE_DOCS, FS_COPY, FS_WRITE, INLINE_CAP, PERSONAL_DOC, PUSH_CAP, STAMP_BYTES } from './preferences-session-consts.mts';
import { layout, prelude, shellReader, toolsLib } from './preferences-session-base.mts';
import { loadMarks, saveMarks } from './preferences-session-marks.mts';
import { PRECEDENCE, codeNeeds, codeParts } from './preferences-session-needs.mts';
import { isShell } from './preferences-session-paths.mts';
import { gitWrites, shellTargets } from './preferences-session-shell.mts';


// The personal doc as a session's starting context, or '' when it holds nothing but its title and stamps.
export function personalPush(ctx: Context): string {
  const doc = readDoc(ctx, PERSONAL_DOC);
  const body = doc ? clean(doc.text) : '';
  if (!body.split('\n').some((l) => l.trim() && !/^#\s|^(?:Updated|Retired|Captured):/.test(l.trim()))) return '';
  let shown = body;
  if (body.length > PUSH_CAP) {
    const line = body.lastIndexOf('\n', PUSH_CAP);
    const word = body.lastIndexOf(' ', PUSH_CAP);
    const at = line >= PUSH_CAP / 2 ? line : word >= PUSH_CAP / 2 ? word : PUSH_CAP;
    shown = `${body.slice(0, at).trimEnd()}\n\n[... cut at ${at} of ${body.length} chars - Read ${(doc as Doc).rel} for the rest]`;
  }
  return `The user's personal preferences - ${(doc as Doc).rel}, pushed at every session start and after each compaction. They bind `
    + `this session as alfred-preferences.md ranks them:\n\n${shown}`;
}

// R6/R7 (release 3): the workspace root's memory index at a child's main start. Claude Code swaps a hook context past
// 10,000 characters for a path and a preview, so the index is sized last, by what the other parts used, with a 500 margin:
// its first 60 lines, then 6 KB of UTF-8, then the room left, each cut at a line; under 300 left, the path alone.
export const MEMORY_ROOM = 9500;
const MEMORY_LINES = 60;
const MEMORY_BYTES = 6144;
const MEMORY_FLOOR = 300;
const cutAtLine = (s: string, fits: (text: string) => boolean) => {
  let at = s.length;
  while (at > 0 && !fits(s.slice(0, at))) at = s.lastIndexOf('\n', at - 1);
  return at > 0 ? s.slice(0, at) : '';
};
// `used`: the characters the rest of the start's additionalContext holds, the separator before this part included.
export function memoryLine(file: string, text: unknown, used: number): string {
  const head = `Workspace root memory (read-only): ${file}`;
  const left = MEMORY_ROOM - used - head.length - 1;
  if (left < MEMORY_FLOOR) return head;
  let body = String(text).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').split('\n').slice(0, MEMORY_LINES).join('\n').trimEnd();
  body = cutAtLine(body, (x) => Buffer.byteLength(x, 'utf8') <= MEMORY_BYTES);
  body = cutAtLine(body, (x) => x.length <= left);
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
  const docs = (seat.defs.map((d) => readDoc(ctx, d)).filter(Boolean) as Doc[]);
  if (!docs.length) return '';
  const marks: Marks = files ? loadMarks(files) : {};
  const needs = codeNeeds(docs, marks, [], true);
  if (!needs.length) return '';
  let c = codeParts(ctx, needs, INLINE_CAP, true, '', !!files);
  if (files) {
    for (const k of c.marks) marks[k] = true;
    if (!saveMarks(files, { ...marks, ...extra })) c = codeParts(ctx, needs, INLINE_CAP, true, '', false);
  }
  const sectioned = needs.find((n) => n.doc.sectioned);
  return [
    seat.kind === 'architecture'
      ? `The user's architecture preferences - ${PRECEDENCE}; report each place the code departs from one as a smell naming its id (\`${(CODE_DOCS[1] as DocDef).file}#a3\`), located like any other - whether it is a finding stays your caller's call:`
      : `The user's code preferences - ${PRECEDENCE}. Name the entry id in each decision or finding it shapes:`,
    ...c.parts,
    ...(c.named.length ? ['', `Not pasted here - read before a decision it bears on: ${nameList(c.named, (sectioned || (needs[0] as Need)).doc.rel)}.`] : []),
    ...(c.later.length ? ['', `Not pasted yet, and they bind this ${seat.hold === 'edit' ? 'change' : 'work'}: ${nameList(c.later, c.laterRel)} - ${seat.hold === 'edit' ? 'your first edit is held, and the retry hands them over' : 'your first Read or symbol lookup hands them over'}, or Read ${c.laterRel} whole.`] : []),
  ].join('\n');
}

// The seats that never touch the project's code - Claude Code's guides - are told no tool order.
export const NO_ORDER_SEAT = /^(?:claude-code-guide|statusline-setup)$/;

// THE HOST'S SHELL TRAPS (audit 2026-10-14 RU13, the user's ruling; moved here from the retired memory-session.js on
// 2026-10-24, the one other hook that spoke at every start). The always-on navigation rule carried the Windows Git Bash line
// into every macOS / Linux session and the zsh lines into every bash one; each host now gets only its own, at the
// session's and every seat's start. Keyed on this process's platform and the shell the Bash tool runs (bashToolShell, the
// reading shell-guards-checks.mts gives its zsh rewrite). A per-host line is no per-OS rule copy (rule-prose.test.mts
// M68), and the rule keeps a one-line pointer here.
const ZSH_LINES = [
  "- zsh aborts the WHOLE command on an unmatched bare path glob, status 1 like a genuine no-match, so an aborted scan reads as 'nothing there': list a path glob that may match nothing with `find <dir> -name '<pat>'`.",
  '- zsh never word-splits `$VAR`, so a command plus flags held in one variable runs as one word - use a function or an array.',
];
const WINDOWS_LINES = [
  "- On Windows (Git Bash): pass a `/tmp/x` path to native `node` through `cygpath -w` (or write under `$TEMP`); prefix a `git show <rev>:<path>` with `MSYS2_ARG_CONV_EXCL='*'`, or path conversion rewrites it; run PowerShell as a quoted-heredoc (`<<'EOF'`) `.ps1` via `-File \"$(cygpath -w <file>)\"`, never a double-quoted `-Command` (Bash expands its `$_`).",
];
const shellName = (value: string | undefined): string => (String(value || '').split(/[\\/]/).pop() as string).replace(/\.exe$/i, '').toLowerCase();
// CLAUDE_CODE_SHELL where it names a bash or a zsh, else $SHELL where it does (code.claude.com/docs/en/env-vars).
const bashToolShell = (env: NodeJS.ProcessEnv): string | undefined => [env.CLAUDE_CODE_SHELL, env.SHELL].find((value) => /^(?:bash|zsh)$/.test(shellName(value)));
export function hostLines(platform: string = process.platform, shell: string | undefined = bashToolShell(process.env)): string[] {
  const name = shellName(shell);
  const lines = [...(platform === 'win32' ? WINDOWS_LINES : []), ...(name === 'zsh' ? ZSH_LINES : [])];
  return lines.length ? ['Shell commands on this host:', ...lines] : [];
}
// `preferences-session:host` in the off-list drops them and nothing else.
export function hostText(): string {
  try { if ((prelude() as Prelude).partOff('preferences-session', 'host')) return ''; } catch { /* no prelude: on */ }
  return hostLines().join('\n');
}
// What the tool order resolves a seat against: its definition's frontmatter where the file is found - the core's own seat
// beside this hook (`alfred-code:<seat>`), else the project's copy (a folder `<seat>/<seat>.md` first, then a flat file); another plugin's seat from that plugin's install folder
// (R040) - and 'other' (the main session's reach) where none is found.
export function seatOf(ctx: Context, type: unknown): SeatFile | 'other' {
  const m = /^(?:([\w.-]+):)?([\w-]+)$/.exec(String(type || ''));
  if (!m) return 'other';
  let files: string[];
  const seat = (m[2] as string);
  if (!m[1] || m[1] === 'alfred-code') files = [...(m[1] ? [path.join(import.meta.dirname, '..', 'agents', `${seat}.md`)] : []), path.join(ctx.home, '.claude', 'agents', seat, `${seat}.md`), path.join(ctx.home, '.claude', 'agents', `${seat}.md`)];
  else {
    const lib = toolsLib();
    const file = lib && typeof lib.pluginAgentFile === 'function' ? lib.pluginAgentFile(ctx.home, m[1], seat, process.env) : null;
    files = file ? [file] : [];
  }
  for (const file of files) {
    try {
      const fd = fs.openSync(file, 'r');
      try { const buf = Buffer.alloc(STAMP_BYTES); return { frontmatter: buf.toString('utf8', 0, fs.readSync(fd, buf, 0, STAMP_BYTES, 0)) }; } finally { fs.closeSync(fd); }
    } catch { /* the next place */ }
  }
  return 'other';
}
// The tool order an actor is told at its start, or '' with the part switched off or the tools script absent. Only the
// main session's start may spend the one suggestion, and only once the part is on.
export function toolsText(ctx: Context, seat: SeatFile | 'other' | null): string {
  try { if ((prelude() as Prelude).partOff('preferences-session', 'tools')) return ''; } catch { /* no prelude: on */ }
  const lib = toolsLib();
  if (!lib) return '';
  try {
    // The one suggestion is spent only by a line that carries it (R043b); a tools.js copy older than the split marks first.
    const split = typeof lib.wantsSuggest === 'function' && typeof lib.markSuggested === 'function';
    const suggest = seat === null && (split ? lib.wantsSuggest(ctx.home) : lib.suggestOnce(ctx.home));
    const line = lib.toolsLine({ projectRoot: ctx.home, env: process.env, seat, suggest });
    if (suggest && split && line.includes(lib.SUGGEST_LINE)) lib.markSuggested(ctx.home);
    // Custom memory with nothing to hold the lessons: the main session is told, a seat is not.
    const none = seat === null && lib.memoryMode({ projectRoot: ctx.home, env: process.env }) === 'custom'
      && !lib.jobOrder({ projectRoot: ctx.home, env: process.env, job: 'memory' }).ranks.length;
    // Docs memory not in effect here (memory P3, R6): the main session is told, a seat is not. It is judged at the
    // session's own checkout - a linked worktree reads its docs from the main checkout (`home`), but its memory setting
    // where it stands. A library copy of tools.js older than this hook (the copy route) has no such line.
    const docs = seat === null && typeof lib.memoryStartLine === 'function' ? lib.memoryStartLine({ projectRoot: sessionCheckout(ctx), env: process.env }) : '';
    return [line, none ? MEMORY_NONE : '', docs].filter(Boolean).join('\n');
  } catch { return ''; }
}
const MEMORY_NONE = 'Memory: custom, but no memory tool is reachable here - nothing is stored this session; rank one with /capture-preferences tools, or /alfred-code:configure switches to native.';
// The checkout the session runs in: the nearest folder from its start up to the git top holding an install record, else
// the top (layout.mts projectRootOf) - never a plain sub-folder, whose own docs root is no place of the project's.
function sessionCheckout(ctx: Context): string {
  try { return layout && ctx.start ? layout.projectRootOf(ctx.start).checkout : ctx.home; } catch { return ctx.home; }
}
const TOOLS_DOC: DocDef = { key: 'TOOLS', file: 'TOOLS-PREFERENCES.md' };
// A member's OWN copy of `d` whose body is not the one the start reads (its own or one from above), else null.
function ownDoc(ctx: Context, base: Context, d: DocDef): Doc | null {
  const own = readDoc(ctx, d);
  const was = own && !own.ancestor ? readDoc(base, d) : null;
  return own && !own.ancestor && !(was && was.text === own.text) ? own : null;
}
// The tool order alone for an actor entering a member: no suggestion spent, no memory line; '' with the part off.
function orderLine(ctx: Context, seat: SeatFile | 'other' | null): string {
  try { if ((prelude() as Prelude).partOff('preferences-session', 'tools')) return ''; } catch { /* no prelude: on */ }
  try { const lib = toolsLib(); return lib ? lib.toolsLine({ projectRoot: ctx.home, env: process.env, seat, suggest: false }) : ''; } catch { return ''; }
}
export function entryPieces(ctx: Context, base: Context, input: HookInput, files: RecordFiles, marks: Marks): EntryPush | null {
  const sent = Array.isArray(marks.entered) ? marks.entered : [];
  const order = !NO_ORDER_SEAT.test(String(input.agent_type || '')) && ownDoc(ctx, base, TOOLS_DOC);
  const pieces = (([['order', order ? orderLine(ctx, input.agent_id ? seatOf(ctx, input.agent_type) : null) : ''],
    ['personal', !input.agent_id && ownDoc(ctx, base, PERSONAL_DOC) ? personalPush(ctx) : '']].filter(([k, t]) => t && !sent.includes(k))) as [string, string][]);
  if (pieces.length) return { pieces, files, marks, sent };
  marks.entered = true; saveMarks(files, marks); return null;
}

// Stage 6: a call's one joined member, a git write's folder before its targets, paths as the member holds them; null on a throw.
// A call that names no path, git folder or shell target (a pathless MCP call) belongs to the member its cwd is in: `memberOf` reads a
// file's folder, so the cwd is handed over as a name inside it, as a git folder is.
export function ownerOf(input: HookInput, start: string): { member: Member | null, file: string, targets: string[], git: boolean } | null {
  try {
    const t = input.tool_input || {};
    const cwd = typeof input.cwd === 'string' && input.cwd ? path.resolve(start, input.cwd) : start;
    const lay = (layout as Layout);
    const held = (f: string) => { const d = path.dirname(path.resolve(f)); return path.join(lay.realpathOrSelf(lay.mainCounterpart(d) || d), path.basename(f)); };
    const named = (keys: readonly string[]) => (keys.map((k) => t[k]).filter((v) => typeof v === 'string' && v) as string[]);
    const [raw] = named(['file_path', 'notebook_path', 'path', 'filePath']);
    // a move names two paths, the one it writes first, and a copy writes its destination alone
    const tool = String(input.tool_name || '');
    const moved = raw || !FS_WRITE.test(tool) ? [] : named(FS_COPY.test(tool) ? ['destination'] : ['destination', 'source']).map((p) => path.resolve(cwd, p));
    const command = isShell(input.tool_name) && shellReader && typeof t.command === 'string' ? t.command : '';
    const at: { dir?: string } = {};
    const git = !!command && gitWrites(command, cwd, at);
    const targets = command ? shellTargets(command, cwd) : moved;
    const tries = raw ? [path.resolve(cwd, raw)] : typeof t.relative_path === 'string' && t.relative_path ? [path.resolve(start, t.relative_path)]
      : git && at.dir ? [path.join(at.dir, 'git-call')] : targets.length ? targets : [path.join(cwd, 'call')];
    const found = tries.map((f: string): [string, Member | null] => [f, lay.memberOf(f, start)]).find(([, m]) => m);
    if (!found) return { member: null, file: '', targets, git };
    return { member: found[1], file: held(found[0]), targets: targets.map(held), git };
  } catch { return null; }
}
export const RUN_KEYS = ['run', 'parts', 'part', 'runAt', 'runFile', 'runId', 'arch'];
// An actor's member records, in both places recordFiles names: a clear start drops them. A compact start (`keepReads`) drops
// only the push mark `entered`, so the entry pieces ride the actor's next call again and the read marks stay (A4).
export const dropMembers = (files: string[], keepReads: boolean) => files.forEach((f) => { try { const d = path.dirname(f); const stem = path.basename(f, '.json');
  for (const e of fs.readdirSync(d)) {
    if (!e.startsWith(stem) || !/^-m-[0-9a-f]{12}\.json$/.test(e.slice(stem.length))) continue;
    const file = path.join(d, e);
    if (!keepReads) { fs.rmSync(file); continue; }
    const marks = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (marks && typeof marks === 'object' && 'entered' in marks) { delete marks.entered; fs.writeFileSync(file, JSON.stringify(marks)); }
  }
} catch {} });
// A4: the note a compact start carries in place of a re-armed hold: the preference docs the actor read before the compaction
// (a mark is `<doc key>` or `<doc key>#<entry>`), and what to do before a change they govern.
export function compactNote(marks: Marks): string {
  const keys = new Set(Object.keys(marks).map((k) => k.split('#')[0]));
  const read = ALL_DOCS.filter((d) => keys.has(d.key)).map((d) => d.file);
  if (!read.length) return '';
  return `A compaction dropped the text of the preference docs this session read: ${read.join(', ')}. Their read marks stay, so no hold repeats - `
    + 'read a doc again before you change what it governs.';
}
