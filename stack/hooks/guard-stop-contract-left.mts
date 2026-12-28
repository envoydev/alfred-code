// guard-stop-contract-left.mts - the 'Left for you' section of a close, the next step a close names, and what a close is read from. Text in, text out.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import { closeLabel } from './guard-stop-contract-credentials.mts';
import { FENCE_RE, FENCE_SHOWN_RE, PARKED_NAME_CHARS, PARKED_PATH_CHARS, PARKED_WORD_CHARS, RUN_CLOSE_PAIRS, RUNS_PATH_RE } from './guard-stop-contract-credentials-constants.mts';
import { AFTER_USERS_RE, APPROVAL_WAIT_RE, DONE_NOTE_RE, ITEM_LINE_RE, LEFT_HEAD_RE, LEFT_LINE_RE, LIST_LINE_RE, NEXT_LABEL_RE, NEXT_STEP_RE, NO_VALUE_RE, NONE_LEAD_RE, NOT_THE_RUNS_RE, OWN_OPEN_RE, OWN_TAIL_RE, SAID_WORD_RE, STEP_HEADING_RE, THEN_STAGE_RE, USERS_WORD_RE } from './guard-stop-contract-left-constants.mts';
import { DECISION_OFFER_RE, LEFT_EMPTY_RE, LEFT_MARKS_RE } from './guard-stop-contract-pending-constants.mts';
import { typedWords } from './guard-stop-contract-typed.mts';
import { CLOSE_END_CHARS } from './guard-stop-contract-turn-constants.mts';

const bare = (step: string): string => step.replace(/^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/, '').replace(/^[*_ \t:"'`(]+/, '').replace(/^to /i, '');
const runsOwn = (step: string, sentence: string): boolean => !NOT_THE_RUNS_RE.test(step) && !USERS_WORD_RE.test(sentence.replace(/\byou (?:asked for|wanted)\b/gi, ' '));
// The sentence of `line` around the match at `from` to `to`.
function sentenceAround(line: string, from: number, to: number): string {
  const ends = [...line.matchAll(/[.!?](?=\s|$)/g)].map((m) => m.index);
  return line.slice((ends.filter((e) => e <= from).pop() ?? -1) + 1, (ends.find((e) => e >= to) ?? line.length) + 1).trim();
}
// The first next step of the run's own in `lines`, as its sentence; '' when there is none. A marker with nothing after it names
// the lines below it, up to a blank line or a heading.
function ownStep(lines: string[]): string {
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const heading = STEP_HEADING_RE.exec(line);
    for (const m of heading ? [heading] : line.matchAll(NEXT_STEP_RE)) {
      const to = m.index + m[0].length;
      const rest = bare(line.slice(to));
      if (rest) {
        const sentence = heading ? line : sentenceAround(line, m.index, to);
        if (runsOwn(rest, sentence)) return sentence;
        continue;
      }
      let j = i + 1;
      while (j < lines.length && !(lines[j] ?? '').trim()) j += 1;
      for (; (lines[j] ?? '').trim() && !/^[ \t]*#/.test(lines[j] ?? ''); j += 1) {
        if (runsOwn(bare(lines[j] ?? ''), lines[j] ?? '')) return `${m[0].trim()} ${bare(lines[j] ?? '')}`;
      }
    }
  }
  return '';
}
// Each item is judged by its opening, after a leading 'none' sentence: the run's own act is the run's, anything else is the
// user's ('set the key, then I'll run the test').
function opensOwn(item: string): boolean {
  const said = bare(item).replace(NONE_LEAD_RE, '');
  return !SAID_WORD_RE.test(said) && !AFTER_USERS_RE.test(said) && (OWN_OPEN_RE.test(said) || THEN_STAGE_RE.test(said) || OWN_TAIL_RE.test(said));
}
// True where a 'Left for you' value names the run's own step, not what waits for the user.
export function namesOwnStep(value: string): boolean {
  const lines = value.split('\n');
  return ownStep(lines) !== '' || lines.some(opensOwn);
}
// The approval words of a sentence that asks the user's approval of a draft, else ''.
function approvalWait(lines: string[]): string {
  for (const sentence of lines.flatMap((l) => l.split(/(?<=[.!?])\s+/))) {
    const m = APPROVAL_WAIT_RE.exec(sentence);
    if (!m || !(/\byour\b/i.test(m[0]) || /\b(?:plan|spec|design)s?\b/i.test(sentence))) continue;
    if (!/\b(?:no|not|never|nothing)\b|n['\u2019]t\b/i.test(sentence.slice(0, m.index).split(/[,;]|\band\b/).pop() ?? '')) return m[0];
  }
  return '';
}
// What the run can go on from, as the text that named it; '' when nothing does. The 'Left for you' lines are read over the whole
// reply, the step over the close's end.
export function runGoesOn(reply: string): string {
  const lines = reply.split('\n');
  const own: string[] = [];
  let left = false;
  for (let i = 0; i < lines.length; i += 1) {
    const value = LEFT_LINE_RE.exec(lines[i] ?? '')?.[1]?.replace(/^\*+/, '').trim();
    let next = i + 1;
    if (value === '') while (next < lines.length && !(lines[next] ?? '').trim()) next += 1;
    if (value === undefined || NO_VALUE_RE.test(value) || (!value && !LIST_LINE_RE.test(lines[next] ?? ''))) { own.push(lines[i] ?? ''); continue; }
    left = true;
    if (!value) i = next;
    while (LIST_LINE_RE.test(lines[i + 1] ?? '')) i += 1;
  }
  const close = own.join('\n').slice(-CLOSE_END_CHARS).split('\n');
  return ownStep(close) || (left ? '' : approvalWait(close));
}

// One Stop asks for the same section many times, and a long one costs: each reading keeps its last answer.
const lastOf = <T,>(read: (text: string) => T): ((text: string) => T) => {
  let last: { text: string; value: T } | undefined;
  return (text) => (last && last.text === text ? last : (last = { text, value: read(text) })).value;
};
const splitLeft = lastOf(readLeft);

// The 'Left for you' sections of a close, apart from the rest. A section runs from its label to the next `<Label>:` line or the
// end. A plain unindented line ends it too once it holds a value or an item, so a question put under the list is kept.
function readLeft(text: string): { kept: string; left: string } {
  const lines = text.split('\n');
  const kept: string[] = [];
  const left: string[] = [];
  let inside = false;
  let said = false;
  // the next line with text after each line, found once from the end
  const after: string[] = [];
  for (let i = lines.length - 1, next = ''; i >= 0; i -= 1) {
    const line = lines[i] ?? '';
    after[i] = next;
    if (line.trim()) next = line;
  }
  lines.forEach((line, i) => {
    if (LEFT_HEAD_RE.test(line)) {
      inside = true;
      said = line.replace(LEFT_HEAD_RE, '').replace(/[*_\s]/g, '') !== '';
    } else if (inside && !line.trim()) {
      const next = after[i] ?? '';
      inside = !said || (ITEM_LINE_RE.test(next) && !NEXT_LABEL_RE.test(next));
    } else if (inside) {
      if (NEXT_LABEL_RE.test(line) || (said && !ITEM_LINE_RE.test(line) && !/^\s/.test(line))) inside = false;
      else said = true;
    }
    (inside ? left : kept).push(line);
  });
  return { kept: kept.join('\n'), left: left.join('\n') };
}
// A section that asks ('?' outside quotes), offers ('push develop. Say the word and I push.') or names the run's own next step
// is still judged: the close is then read whole.
export const withoutLeftForYou = (text: string): string => {
  const { kept, left } = splitLeft(text);
  return DECISION_OFFER_RE.test(left) || typedWords(left).includes('?') || leftIsOwn(left) ? text : kept;
};
export const leftForYouOf = (text: string): string => splitLeft(text).left;
// The section without its label lines.
const leftValue = (left: string): string => left.split('\n').map((l) => l.replace(LEFT_HEAD_RE, '')).join('\n');
export const leftIsOwn = lastOf((left) => namesOwnStep(leftValue(left)));
// A value that names nothing ('none', '(none)', 'all done'), or nothing at all.
export const emptyValue = (left: string): boolean => {
  const said = leftValue(left).replace(DONE_NOTE_RE, ' ').replace(LEFT_MARKS_RE, ' ').replace(/\s+/g, ' ').trim();
  return !said || LEFT_EMPTY_RE.test(said);
};

// What a close is read from. A fenced span is payload (a quoted close template), so it is blanked - unless the close is that
// fence: the text outside holds no close label and names no template, and the fence holds a whole pair of labels.
export function closeRead(text: unknown): string {
  const whole = String(text || '');
  let last: { tag: string; body: string; from: number; to: number } | null = null;
  const outside = whole.replace(FENCE_RE, (all: string, _mark: string, tag: string, body: string, end: string, at: number) => {
    last = { tag: end ? tag.trim() : 'unclosed', body, from: at, to: at + all.length };
    return ' ';
  });
  const fence = last as { tag: string; body: string; from: number; to: number } | null;
  if (!fence || fence.tag || whole.slice(fence.to).trim() || RUN_CLOSE_PAIRS.flat().some((name) => closeLabel(name).test(outside))) return outside;
  const lead = whole.slice(0, fence.from).trimEnd();
  if (FENCE_SHOWN_RE.test(lead.slice(lead.lastIndexOf('\n') + 1))) return outside;
  return RUN_CLOSE_PAIRS.some((pair) => pair.every((name) => closeLabel(name).test(fence.body))) ? `${outside}\n${fence.body}` : outside;
}

// A close prints an act in its own form: backticks and quotes are dropped and space runs joined on both sides.
export const plainAct = (text: string) => text.replace(/[`'"\u2018\u2019\u201c\u201d]/g, '').replace(/\s+/g, ' ');
// The scripts and file paths an act names: a word with a `/` or an extension, long enough to be its own.
const pathWords = (act: string) => plainAct(act).split(' ').filter((w) => w.length <= PARKED_WORD_CHARS).map((w) => w.replace(/^--?[\w-]+=/, '').replace(/^[(]+|[),.:;]+$/g, ''))
  .filter((w) => !w.startsWith('-') && w.length >= PARKED_PATH_CHARS && (w.includes('/') || /\.[A-Za-z0-9]{1,8}$/.test(w)));
// The script or file an act RUNS: its first word through an interpreter, else a './' path. '' for any other act.
const ranPath = (act: string): string => {
  const [, path = ''] = RUNS_PATH_RE.exec(plainAct(act)) ?? [];
  return pathWords(path)[0] ?? '';
};
// True where the close names `act`: its first PARKED_NAME_CHARS characters anywhere in `body`, or in `list` (the 'Left for you'
// text - a path under 'Done:' says what was worked on, not what waits) the path it runs, where no act of `others` holds it.
// A list whose value names nothing lists neither.
export function actNamed(body: string, list: string, act: string, others: string[]): boolean {
  const nothing = list !== '' && emptyValue(list);
  if (plainAct(nothing ? body.replace(list, ' ') : body).includes(plainAct(act).slice(0, PARKED_NAME_CHARS))) return true;
  const word = ranPath(act);
  return !nothing && word !== '' && pathWords(list).includes(word) && !others.some((other) => pathWords(other).includes(word));
}
