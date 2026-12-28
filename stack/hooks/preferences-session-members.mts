import fs from 'node:fs';
import path from 'node:path';
import type { CallOwner, Context, Doc, DocDef, EntryPush, HookInput, Layout, Marks, Member, RecordFiles, Seat } from './preferences-session-types.mts';
import { layout, shellReader } from './preferences-session-base.mts';
import { FS_COPY, FS_COPY_KEYS, FS_WRITE, NO_ORDER_SEAT, PERSONAL_DOC, TOOLS_DOC } from './preferences-session-consts.mts';
import { readDoc } from './preferences-session-files.mts';
import { saveMarks } from './preferences-session-marks.mts';
import { isShell } from './preferences-session-paths.mts';
import { orderLib, personalPush } from './preferences-session-push.mts';
import { seatOf } from './preferences-session-seats.mts';
import { gitWrites, shellTargets } from './preferences-session-shell.mts';

// ---- a workspace member's own pieces ------------------------------------------------------------------------------
// A member's OWN copy of `d` whose body is not the one the start reads (its own or one from above), else null.
function ownDoc(ctx: Context, base: Context, d: DocDef): Doc | null {
  const own = readDoc(ctx, d);
  if (!own || own.ancestor) return null;
  return readDoc(base, d)?.text === own.text ? null : own;
}
// The tool order alone for an actor entering a member: no suggestion spent, no memory line; '' with the part off.
function orderLine(ctx: Context, seat: Seat | null): string {
  try { return orderLib()?.toolsLine({ projectRoot: ctx.home, env: process.env, seat, suggest: false }) ?? ''; } catch { return ''; }
}
// What an actor entering a member is still owed: the member's tool order and, for the main session, its personal doc. Null,
// and marked so, where nothing is.
export function entryPieces(ctx: Context, base: Context, input: HookInput, files: RecordFiles, marks: Marks): EntryPush | null {
  const sent: unknown[] = Array.isArray(marks.entered) ? marks.entered : [];
  const hasOrder = !NO_ORDER_SEAT.test(String(input.agent_type || '')) && ownDoc(ctx, base, TOOLS_DOC) !== null;
  const owed: [string, string][] = [
    ['order', hasOrder ? orderLine(ctx, input.agent_id ? seatOf(ctx, input.agent_type) : null) : ''],
    ['personal', !input.agent_id && ownDoc(ctx, base, PERSONAL_DOC) ? personalPush(ctx) : ''],
  ];
  const pieces = owed.filter(([key, text]) => text && !sent.includes(key));
  if (pieces.length) return { pieces, files, marks, sent };
  marks.entered = true;
  saveMarks(files, marks);
  return null;
}

// A call's one joined member, a git write's folder before its targets, paths as the member holds them; null on a throw.
// A call that names no path, git folder or shell target (a pathless MCP call) belongs to the member its cwd is in: `memberOf` reads a
// file's folder, so the cwd is handed over as a name inside it, as a git folder is.
export function ownerOf(input: HookInput, start: string): CallOwner | null {
  try {
    const t = input.tool_input || {};
    const cwd = typeof input.cwd === 'string' && input.cwd ? path.resolve(start, input.cwd) : start;
    const lay = layout as Layout;
    const held = (file: string): string => { const dir = path.dirname(path.resolve(file)); return path.join(lay.realpathOrSelf(lay.mainCounterpart(dir) || dir), path.basename(file)); };
    const named = (keys: readonly string[]): string[] => keys.map((key) => t[key]).filter((value) => typeof value === 'string').filter(Boolean);
    const [raw] = named(['file_path', 'notebook_path', 'path', 'filePath']);
    // A move names two paths, the one it writes first, and a copy writes its destination alone.
    const tool = String(input.tool_name || '');
    const moved = raw || !FS_WRITE.test(tool) ? [] : named(FS_COPY.test(tool) ? FS_COPY_KEYS : ['destination', 'source']).map((p) => path.resolve(cwd, p));
    const command = isShell(input.tool_name) && shellReader && typeof t.command === 'string' ? t.command : '';
    const at: { dir?: string } = {};
    const git = !!command && gitWrites(command, cwd, at);
    const targets = command ? shellTargets(command, cwd) : moved;
    const tries = raw ? [path.resolve(cwd, raw)] : typeof t.relative_path === 'string' && t.relative_path ? [path.resolve(start, t.relative_path)]
      : git && at.dir ? [path.join(at.dir, 'git-call')] : targets.length ? targets : [path.join(cwd, 'call')];
    const found = tries.map((file): [string, Member | null] => [file, lay.memberOf(file, start)]).find(([, member]) => member);
    if (!found) return { member: null, file: '', targets, git };
    return { member: found[1], file: held(found[0]), targets: targets.map(held), git };
  } catch { return null; }
}
// An actor's member records, in both places recordFiles names: a clear start drops them. A compact start (`keepReads`) drops
// only the push mark `entered`, so the entry pieces ride the actor's next call again and the read marks stay.
export function dropMembers(files: string[], keepReads: boolean): void {
  for (const record of files) {
    const dir = path.dirname(record);
    const stem = path.basename(record, '.json');
    let names: string[] = [];
    try { names = fs.readdirSync(dir).filter((name) => name.startsWith(stem) && /^-m-[0-9a-f]{12}\.json$/.test(name.slice(stem.length))); } catch { continue; }
    for (const name of names) { if (!dropMember(path.join(dir, name), keepReads)) break; }
  }
}
function dropMember(file: string, keepReads: boolean): boolean {
  try {
    if (!keepReads) { fs.rmSync(file); return true; }
    const marks: unknown = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (marks && typeof marks === 'object' && 'entered' in marks) { delete marks.entered; fs.writeFileSync(file, JSON.stringify(marks)); }
    return true;
  } catch { return false; }
}
