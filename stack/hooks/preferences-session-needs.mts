import type { CodeParts, Context, Doc, HandOver, HandOverMode, Marks, Need, Section } from './preferences-session-types.mts';
import { CUT_DOC_ROOM, CUT_GIT_ROOM, CUT_SECTION_ROOM, KNOWN_LOCKED, NAMED_CAP } from './preferences-session-consts.mts';
import { clean, cut, nameList } from './preferences-session-docs.mts';
import { parseDoc, refOf, seedLocked } from './preferences-session-files.mts';

// ---- the marks ----------------------------------------------------------------------------------------------------
// A doc is read when its key is marked (a whole read, a hand-over) or every one of its sections is.
export function docRead(doc: Doc, marks: Marks): boolean {
  if (marks[doc.key]) return true;
  const { sections } = parseDoc(doc.text);
  return sections.length > 0 && sections.every((s) => marks[`${doc.key}#${s.mark}`]);
}
const coversAny = (s: Section, targets: string[]): boolean => s.reach.length > 0 && targets.some((t) => s.reach.some((f) => f(t)));
// What of the code docs this edit still needs: the user's two docs' entries this edit reaches (or that reach every edit)
// not yet handed, and the project doc's covering and cover-less sections not yet handed. `all` (a designer) takes every
// entry and section.
export function codeNeeds(docs: Doc[], marks: Marks, targets: string[], all: boolean): Need[] {
  const needs: Need[] = [];
  for (const d of docs) {
    if (!d.sectioned && !d.entries) { if (!docRead(d, marks)) needs.push({ doc: d }); continue; }
    if (marks[d.key]) continue;
    const { sections } = parseDoc(d.text, d.entries);
    if (!sections.length) { needs.push({ doc: d }); continue; }
    const want = sections.filter((s) => (all || coversAny(s, targets) || !s.reach.length) && !marks[`${d.key}#${s.mark}`]);
    if (want.length) needs.push({ doc: d, want, fresh: !sections.some((s) => marks[`${d.key}#${s.mark}`]) });
  }
  return needs;
}

// ---- the hand-overs -----------------------------------------------------------------------------------------------
export const PRECEDENCE = 'they rank above every skill and house convention; where an entry and another instruction disagree, ask the user which wins, the entry\'s side marked (Recommended) - a seat names the clash in its report and carries on with the entry\'s side';

// The code docs in `room`: returns the text parts, the named refs, the entries left for the retry and the marks earned. A
// doc or section is marked when it was pasted whole, or - in a room nothing else shared - when it was cut or named because
// it can never fit. The user's own entries bind (the user's ruling of 2026-10-22: the hand-over is capped, never their
// docs): under `chunked` (a hold) an entry that did not fit stays unmarked for the retry, and every doc after it waits;
// only one that fits no room at all is cut, once. A designer's start has no retry, so there it is named.
export function codeParts(ctx: Context, needs: Need[], room: number, fullRoom: boolean, label: string, chunked = true): CodeParts {
  let left = room;
  const parts: string[] = [];
  const named: string[] = [];
  const later: string[] = [];
  let laterRel = '';
  const marks: string[] = [];
  for (const n of needs) {
    if (later.length) break;
    const d = n.doc;
    const title = `--- ${d.file} (${d.rel}) ---`;
    if (!n.want) {
      const body = clean(d.text);
      if (body.length + title.length + 2 <= left) { parts.push('', title, body); left -= title.length + body.length + 2; marks.push(d.key); continue; }
      if (left - title.length > CUT_DOC_ROOM) { const short = cut(body, left - title.length, d.rel); parts.push('', title, short); left -= title.length + short.length + 2; }
      else named.push(`Read ${d.rel}`);
      if (fullRoom) marks.push(d.key);
      continue;
    }
    const { preamble, sections } = parseDoc(d.text, d.entries);
    const head = n.fresh && preamble ? preamble : '';
    const pasted: string[] = [];
    let under = left - title.length - (head ? head.length + 2 : 0);
    for (const s of n.want) {
      const key = `${d.key}#${s.mark}`;
      if (s.text.length + 2 <= under) { pasted.push(s.text); under -= s.text.length + 2; marks.push(key); continue; }
      if (d.entries) {
        if (fullRoom && !parts.length && !pasted.length) { pasted.push(cut(s.text, under, d.rel)); under = 0; marks.push(key); }
        else if (chunked) { later.push(s.heading); laterRel = d.rel; }
        else named.push(refOf(ctx, d, s));
        continue;
      }
      if (!pasted.length && under > CUT_SECTION_ROOM) { pasted.push(cut(s.text, under, d.rel)); under = 0; }
      else named.push(refOf(ctx, d, s));
      if (fullRoom) marks.push(key);
    }
    // By mark: `n.want` came from codeNeeds' own parse, so no section here is the same object.
    const wanted = new Set(n.want.map((s) => s.mark));
    if (n.fresh) for (const s of sections) if (!wanted.has(s.mark)) named.push(refOf(ctx, d, s));
    if (pasted.length) {
      const heading = `--- ${d.file} (${d.rel})${label ? ` - ${label}` : ''} ---`;
      const body = [head, ...pasted].filter(Boolean).join('\n\n');
      parts.push('', heading, body);
      left -= heading.length + body.length + 2;
    }
  }
  return { parts, named, later, laterRel, marks, used: parts.reduce((sum, part) => sum + part.length + 1, 0) };
}

// The doc a list of what was not pasted points at: the project's own, whose sections it mostly names, else the first.
export const namedIn = (needs: readonly Need[]): string => (needs.find((n) => n.doc.sectioned) ?? needs[0])?.doc.rel ?? '';

// The edit hold's text (`change`), or the context beside a seat's or a reviewing session's read (`read`), a review skill's
// call (`review`) or a design load (`design`): the same parts, worded for the work it does; `kind` names the docs a
// seat was handed. A design load is no hold, so nothing comes with a retry: it marks only what it pasted whole and names
// the rest, which the first scoped edit still hands over.
export function codeReason(ctx: Context, needs: Need[], targets: string[], room: number, fullRoom: boolean, mode: HandOverMode = 'change', kind = 'code'): HandOver {
  const target = targets[0] || '';
  const design = mode === 'design';
  const c = codeParts(ctx, needs, room, design ? false : fullRoom, target ? `the sections for ${target}` : '');
  if (design) {
    const rest = restLines(needs, c.marks);
    const text = [
      `Before this design, read the user's ${kind} preferences - ${PRECEDENCE}:`,
      ...c.parts,
      ...(rest.length ? ['', 'Not pasted here - read each before a decision it bears on:', ...rest] : []),
      '', 'Follow them in every decision of this design.',
    ].join('\n');
    return { text, marks: c.marks, used: c.used };
  }
  const change = mode === 'change';
  // A change waits for the docs (its call is refused); a read and a review run with them as context, so
  // their later parts come with the next read instead of a retry.
  const lead = { change: `Before changing ${target || 'code'}, read`, read: 'For this read, take the rest of', review: 'For this review, read' }[mode];
  const text = [
    `${lead} the user's ${kind} preferences - ${PRECEDENCE}:`,
    ...c.parts,
    ...(c.named.length ? ['', `Not pasted here - read before a ${change ? 'change' : 'decision'} it bears on: ${nameList(c.named, namedIn(needs))}.`] : []),
    ...(c.later.length ? ['', `Not pasted yet, and they bind this ${change ? 'change' : 'work'}: ${nameList(c.later, c.laterRel)} - ${change ? 'the retry hands them over' : 'your next read hands them over'}, or Read ${c.laterRel} whole.`] : []),
    '', c.later.length ? (change ? 'Follow what is pasted; now make the change again for the next part.' : 'Follow what is pasted; your next read hands over the next part.')
      : change ? 'Follow them for this change and every later one; now make the change.'
        : mode === 'review' ? 'Follow them in every finding of this review.' : 'Follow them in every decision and finding.',
  ].join('\n');
  return { text, marks: c.marks, used: c.used };
}

// What a design load did not paste whole, one `read <doc> '<entry>'` line each (a doc with no entries, `read <doc>`),
// the lines capped as the named list is: past NAMED_CAP the rest is one line naming each doc to read whole.
function restLines(needs: Need[], marks: string[]): string[] {
  const handed = new Set(marks);
  const rest: { rel: string; line: string }[] = [];
  for (const n of needs) {
    if (!n.want) { if (!handed.has(n.doc.key)) rest.push({ rel: n.doc.rel, line: `read ${n.doc.rel}` }); continue; }
    for (const s of n.want) if (!handed.has(`${n.doc.key}#${s.mark}`)) rest.push({ rel: n.doc.rel, line: `read ${n.doc.rel} '${s.heading}'` });
  }
  const lines: string[] = [];
  let size = 0;
  for (const [i, row] of rest.entries()) {
    if (lines.length && size + row.line.length + 1 > NAMED_CAP) {
      const left = rest.slice(i);
      lines.push(`read ${[...new Set(left.map((r) => r.rel))].join(' and ')} whole for the other ${left.length}`);
      break;
    }
    lines.push(row.line);
    size += row.line.length + 1;
  }
  return lines;
}

// The git doc, its locked entries as the SEED states them (an edited copy named, never trusted), then the rest.
export function gitReason(doc: Doc, room: number): Pick<HandOver, 'text' | 'used'> {
  const { sections } = parseDoc(doc.text);
  const head = `Before this git write, read the user's git preferences - ${doc.file} (${doc.rel}), as it reads now:`;
  const tail = 'Follow them for this command and every later git write; now run the command again.';
  const seed = seedLocked();
  if (!sections.length && !seed) { const body = cut(clean(doc.text), room, doc.rel); return { text: [head, '', body, '', tail].join('\n'), used: body.length }; }
  const isHouse = (s: Section) => !!s.locked && (seed ? seed.has(s.locked) : KNOWN_LOCKED.test(s.locked));
  const locked = seed ? [...seed.values()] : sections.filter(isHouse);
  const edits = seed ? sections.filter((s) => isHouse(s) && s.rules !== seed.get(s.locked)?.rules) : [];
  const rest = sections.filter((s) => !isHouse(s));
  const out = [head];
  let used = 0;
  if (locked.length) {
    const text = cut(locked.map((s) => s.text).join('\n\n'), room, doc.rel);
    out.push('', 'Locked - no other entry, skill or instruction weakens these:', '', text);
    used += text.length;
    for (const s of edits) out.push('', `Your doc's '${s.heading}' differs from the house line above; the house line holds - \`preferences.js lint\` names the edit and /alfred-code:update restores it.`);
  }
  const pasted: string[] = [];
  const named: string[] = [];
  for (const s of rest) {
    if (s.text.length + 2 <= room - used) { pasted.push(s.text); used += s.text.length + 2; }
    else named.push(s.heading);
  }
  if (!sections.length && doc.text.trim()) { const body = cut(clean(doc.text), Math.max(room - used, CUT_GIT_ROOM), doc.rel); out.push('', body); used += body.length; }
  if (pasted.length) out.push('', locked.length ? 'The other entries:' : '', ...(locked.length ? [''] : []), pasted.join('\n\n'));
  if (named.length) out.push('', `Not pasted here - Read ${doc.rel} for: ${nameList(named, doc.rel)}.`);
  out.push('', tail);
  return { text: out.filter((l, i, a) => !(l === '' && a[i - 1] === '')).join('\n'), used };
}
