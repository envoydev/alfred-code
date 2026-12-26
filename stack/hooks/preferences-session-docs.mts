import type { ParsedDoc, Reach } from './preferences-session-types.mts';
import { CHECK_LINE, CUT_NOTE_ROOM, NAMED_CAP, SCOPE_LINE, TITLE_OR_STAMP } from './preferences-session-consts.mts';
import { globRe, squash } from './preferences-session-text.mts';

// A covers list as globs: docs-base.mts globList, which says how a space is read.
const globList = (s: unknown): string[] => String(s).split(',').flatMap((list) => {
  const globs: string[] = [];
  let open: string[] = [];
  const close = () => { if (open.length > 1) globs.push(open.join(' ')); open = []; };
  for (const word of list.split(/\s+/).filter(Boolean)) {
    globs.push(word);
    open.push(word);
    if (!open.some((w) => w.includes('/')) || /(?:[*/]|\.\w+)$/.test(word)) close();
  }
  close();
  return globs;
});
// Per line, whether it stands in a fenced block, the fence lines included. A block closes on a line of the character that
// opened it, at least as many and nothing after them, so a four-backtick block can show a three-backtick one.
function fencedLines(lines: readonly string[]): boolean[] {
  let open = '';
  return lines.map((l) => {
    const [, marks = '', rest = ''] = /^\s*(`{3,}|~{3,})(.*)$/.exec(l) ?? [];
    if (open) { if (marks.startsWith(open) && !rest.trim()) open = ''; return true; }
    if (marks && !(marks.startsWith('`') && rest.includes('`'))) open = marks;
    return open !== '';
  });
}
// The text a model is handed: HTML comments out (one line or many, inline too), fenced blocks kept as written.
export function clean(t: unknown): string {
  const out: string[] = [];
  let run: string[] = [];
  const flush = () => { if (run.length) out.push(run.join('\n').replace(/<!--[\s\S]*?(?:-->|$)/g, '')); run = []; };
  const lines = String(t).replace(/\r\n/g, '\n').split('\n');
  const fenced = fencedLines(lines);
  lines.forEach((l, i) => {
    if (!fenced[i]) { run.push(l); return; }
    flush();
    out.push(l);
  });
  flush();
  return out.join('\n').split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n').replace(/\n{3,}/g, '\n\n').trim();
}
// The lines that say something: no blank one, no title, no stamp.
export const bodyLines = (text: string): string[] => text.split('\n').filter((l) => l.trim() && !TITLE_OR_STAMP.test(l.trim()));
// The lines of a body outside its fenced blocks `field` matches, or every line but those when `drop` is set.
function fieldLines(body: string[], field: RegExp, drop: boolean): string[] {
  const fenced = fencedLines(body);
  return body.filter((l, i) => (fenced[i] ? drop : field.test(l) !== drop));
}
// `##` entries, their comment lines (id, covers, locked) read from just under the heading; a fenced block is text. With
// `scopeOf` it is an entry doc (the user's code and architecture docs): it reaches by each entry's Scope: and is handed over
// without its Check: line - the script's data, never a rule the model follows - and without the title and stamp lines above
// its entries.
export function parseText(text: unknown, scopeOf?: (value: string) => Reach[]): ParsedDoc {
  const lines = String(text).replace(/\r\n/g, '\n').split('\n');
  const heads: number[] = [];
  const fenced = fencedLines(lines);
  lines.forEach((l, i) => { if (!fenced[i] && /^##\s+\S/.test(l)) heads.push(i); });
  // A section spans its heading line to its last line holding text (shellMarks).
  const lastText = (from: number, to: number): number => { for (let i = to - 1; i >= from; i--) if (/\S/.test(String(lines[i]))) return i + 1; return from + 1; };
  const sections = heads.map((h, k) => {
    const body = lines.slice(h, k + 1 < heads.length ? heads[k + 1] : lines.length);
    const meta = body.slice(1, 9).filter((l) => /^\s*<!--[\s\S]*?-->\s*$/.test(l)).join('\n');
    const heading = String(body[0]).replace(/^##\s+/, '').trim();
    const id = (/<!--\s*id:\s*([\w-]+)\s*-->/.exec(meta) || [])[1] || '';
    const covers = globList((/<!--\s*covers:\s*(.*?)\s*-->/.exec(meta) || [])[1] || '');
    return {
      heading, id, mark: id || heading.toLowerCase().replace(/\s+/g, '-'),
      from: h + 1, to: lastText(h, h + body.length),
      covers,
      reach: scopeOf ? scopeOf((fieldLines(body, SCOPE_LINE, false)[0] || '').replace(SCOPE_LINE, ''))
        : covers.map((glob) => { const re = globRe(glob); return (target: string) => re.test(target); }),
      locked: (/<!--\s*locked:\s*([a-z][a-z-]*)\s*-->/.exec(meta) || [])[1] || '',
      text: clean((scopeOf ? fieldLines(body, CHECK_LINE, true) : body).join('\n')),
      rules: squash(clean(body.slice(1).join('\n'))),
    };
  });
  const preamble = clean(lines.slice(0, heads.length ? heads[0] : lines.length).join('\n'));
  return {
    preamble: scopeOf ? bodyLines(preamble).join('\n') : preamble, sections,
    lastLine: lastText(0, lines.length), lineCount: lines.length - (lines[lines.length - 1] === '' ? 1 : 0),
  };
}
// The names of what was not pasted: past NAMED_CAP the rest is one count pointing at the doc.
export function nameList(names: string[], rel: string): string {
  let text = '';
  let shown = 0;
  for (const name of names) {
    if (text && text.length + name.length + 2 > NAMED_CAP) break;
    text += `${text ? ', ' : ''}${name}`;
    shown += 1;
  }
  return shown < names.length ? `${text}, and ${names.length - shown} more in ${rel}` : text;
}
export function cut(text: string, room: number, rel: string): string {
  if (text.length <= room) return text;
  const kept = Math.max(room - CUT_NOTE_ROOM, 0);
  return `${text.slice(0, kept).replace(/\s+\S*$/, '')}\n... (${text.length - kept} more chars: Read ${rel})`;
}
