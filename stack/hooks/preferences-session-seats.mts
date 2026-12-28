import fs from 'node:fs';
import path from 'node:path';
import type { Context, Seat, SeatDocs } from './preferences-session-types.mts';
import { toolsLib } from './preferences-session-base.mts';
import { ARCH_SEAT, CODE_DOCS, HEAD_BYTES, JUDGE, READ_ONLY_BUILTINS, SEAT_ALL_TOOLS, SEAT_DISALLOWED_ENTRY, SEAT_EDIT_TOOL, SEAT_FRONTMATTER, SEAT_TOOLS_ENTRY, STAMP_COPY_ROUTE } from './preferences-session-consts.mts';
import { readBytes } from './preferences-session-files.mts';

// ---- who is handed what -------------------------------------------------------------------------------------------
// The names of a stamp line `<key>: <name><mark>...,...`.
function namesOn(stamp: string, key: string, mark: string): string[] {
  const line = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(stamp)?.[1] ?? '';
  return line.split(',').map((item) => String(item.split(mark)[0]).trim()).filter((name) => /^[\w-]+$/.test(name));
}
// The seats an install holds as copies, from the install stamp: the `library-agents:` line (`name=<sha>,...`), which the
// plugin routes fill (seats linked from the library); on the full copy route (`seats-route: copy`) that line is empty and
// the `picked-agents:` line (`name@<home>,...`) names the copied seats, so it is read too. Empty with no stamp or one that
// cannot be read.
function copiedSeats(ctx: Context): Set<string> {
  for (const base of ctx.bases) {
    const file = path.join(base, '.claude', 'alfred-code.stamp');
    let stamp = '';
    try {
      if (!fs.lstatSync(file).isFile()) continue;
      stamp = readBytes(file, HEAD_BYTES).toString('utf8');
    } catch { continue; }
    return new Set([...namesOn(stamp, 'library-agents', '='), ...(STAMP_COPY_ROUTE.test(stamp) ? namesOn(stamp, 'picked-agents', '@') : [])]);
  }
  return new Set();
}
// The stack seat an agent type names, or '': `alfred-code:<seat>` always, a bare name only where the stamp records its copy.
export function stackSeat(ctx: Context, type: unknown): string {
  const [, prefix, seat = ''] = /^(alfred-code:)?([\w-]+)$/.exec(String(type || '')) ?? [];
  if (prefix) return seat;
  return (JUDGE.test(seat) || ARCH_SEAT.test(seat)) && copiedSeats(ctx).has(seat) ? seat : '';
}
// What a seat is handed: a judge the code docs; the architecture analyzer the architecture doc, where `arch` holds -
// inside an architecture quality run at its start, and after a start that handed it at its reads.
export function seatDocs(ctx: Context, type: unknown, arch: boolean): SeatDocs | null {
  const seat = stackSeat(ctx, type);
  if (JUDGE.test(seat)) return { defs: CODE_DOCS, kind: 'code' };
  if (ARCH_SEAT.test(seat) && arch) return { defs: CODE_DOCS.filter((d) => d.key === 'ARCHITECTURE'), kind: 'architecture' };
  return null;
}
const denies = (list: string, tool: string): boolean => new RegExp(`(?:^|[\\s,"'[-])${tool}(?=$|[\\s,"'\\]])`).test(list);
// Whether a seat is handed the code preferences at its start: a stack judge or the architecture seat (`alfred-code:`
// spelled); a stack or project seat whose definition grants an edit tool, lists no tools or lists `*`; a built-in
// or unresolved seat unless its type is a read-only built-in. No type, no push. `seat` is what `seatOf` returned.
export function seatGetsPush(seat: Seat | null, type: unknown): boolean {
  if (!type) return false;
  const name = String(type).replace(/^alfred-code:/, '');
  if (name !== type && (JUDGE.test(name) || ARCH_SEAT.test(name))) return true;
  if (seat === 'other' || !seat || typeof seat.frontmatter !== 'string') return !READ_ONLY_BUILTINS.includes(String(type));
  const block = SEAT_FRONTMATTER.exec(seat.frontmatter)?.[1] ?? '';
  const denied = SEAT_DISALLOWED_ENTRY.exec(block)?.[1] ?? '';
  if (denies(denied, 'Edit') && denies(denied, 'Write')) return false;
  const tools = SEAT_TOOLS_ENTRY.exec(block)?.[1]?.trim() ?? '';
  return !tools || SEAT_ALL_TOOLS.test(tools) || SEAT_EDIT_TOOL.test(tools);
}
// The files a seat's definition can stand in, the first one found being it: the core's own seat beside this hook
// (`alfred-code:<seat>`), else the project's copy (a folder `<seat>/<seat>.md` first, then a flat file); another plugin's
// seat stands in that plugin's install folder.
function seatFiles(ctx: Context, plugin: string | undefined, seat: string): string[] {
  if (plugin && plugin !== 'alfred-code') {
    const lib = toolsLib();
    const file = lib && typeof lib.pluginAgentFile === 'function' ? lib.pluginAgentFile(ctx.home, plugin, seat, process.env) : null;
    return file ? [file] : [];
  }
  const own = path.join(ctx.home, '.claude', 'agents');
  return [...(plugin ? [path.join(import.meta.dirname, '..', 'agents', `${seat}.md`)] : []), path.join(own, seat, `${seat}.md`), path.join(own, `${seat}.md`)];
}
// What the tool order resolves a seat against: its definition's frontmatter where the file is found, and 'other' (the main
// session's reach) where none is.
export function seatOf(ctx: Context, type: unknown): Seat {
  const [, plugin, seat] = /^(?:([\w.-]+):)?([\w-]+)$/.exec(String(type || '')) ?? [];
  if (!seat) return 'other';
  for (const file of seatFiles(ctx, plugin, seat)) {
    try { return { frontmatter: readBytes(file, HEAD_BYTES).toString('utf8') }; } catch { /* the next place */ }
  }
  return 'other';
}
