// history-mask.mts - what a saved or printed text loses before anything keeps it: a value that could be a credential, a card
// number, an IBAN, a mail address and a phone number. It reads whole chats, so it takes too much before too little. Text in,
// text out. Part of the history engine, copied beside history-command.mts (HOOK_ENGINES).
import {
  ANY_PEM_RE, BARE_KEY_RE, BARE_VALUE_RE, BEARER_RE, CARRIED_RES, CYRILLIC_NAME_RE, DOTTED_CARD_RE, EMAIL_RE, FENCE_LINE_RE, FLAG_RE, IBAN_RES,
  IDENTIFIER_RE, IDENTIFIER_SPLIT_RE, INVISIBLE_RE, LIST_ITEM_RE, NAME_PART_RE, NO_VALUE_RE, PASS_IS_RE, PASS_PART_RE, PHONE_RES, PHRASE_RE,
  RANDOM_NEEDS, RANDOM_RUN_RE, REDACTED, SECRET_QUERY_RE, SECRET_SHAPE, SEPARATOR_RE, TABLE_ROW_RE, TABLE_RULE_RE, TOKEN_PREFIX_RE, URL_USERINFO_RE,
  WORD_IN_RUN_RE, WORDS_SEPARATOR_RE,
} from './history-mask-constants.mts';
import { CARD_RUN, cardDigits, mod97 } from './layout-sensitive.mts';

const SHAPE_G = new RegExp(SECRET_SHAPE.source, 'g');
const at = (re: RegExp, line: string, from: number): number | null => { re.lastIndex = from; return re.test(line) ? re.lastIndex : null; };

// Each place a line names a credential: where the name ends, whether words may stand between it and its separator, and
// whether it names a password.
function names(line: string): { start: number, end: number, loose: boolean, pass?: boolean }[] {
  const out: { start: number, end: number, loose: boolean, pass?: boolean }[] = [];
  for (const m of line.matchAll(IDENTIFIER_RE)) {
    const hit = m[0].split(IDENTIFIER_SPLIT_RE).filter((part) => NAME_PART_RE.test(part));
    if (hit.length) out.push({ start: m.index, end: m.index + m[0].length, loose: !hit.every((part) => BARE_KEY_RE.test(part)), pass: hit.some((part) => PASS_PART_RE.test(part)) });
  }
  for (const re of [PHRASE_RE, CYRILLIC_NAME_RE]) {
    for (const m of line.matchAll(re)) out.push({ start: m.index, end: m.index + m[0].length, loose: true });
  }
  return out;
}

// Where the value on this line starts, or null: the earliest of what any name, or a flag, points at.
function valueAt(line: string): number | null {
  let first: number | null = null;
  const take = (from: number | null): void => { if (from !== null && (first === null || from < first)) first = from; };
  const flag = FLAG_RE.exec(line);
  if (flag) take(flag.index + flag[0].length + (line[flag.index + flag[0].length] === '=' ? 1 : 0));
  const row = TABLE_ROW_RE.test(line);
  for (const name of names(line)) {
    if (line[name.start - 1] === '<' && line[name.end] === '>') take(name.end + 1);
    else if (row && line.indexOf('|', name.end) >= 0) take(line.indexOf('|', name.end) + 1);
    else take(at(SEPARATOR_RE, line, name.end) ?? (name.loose ? at(WORDS_SEPARATOR_RE, line, name.end) : null)
      ?? (name.pass ? at(PASS_IS_RE, line, name.end) : null) ?? at(BARE_VALUE_RE, line, name.end));
  }
  return first;
}

const indentOf = (line: string): number => line.length - line.trimStart().length;

// The lines under a name that had no value beside it: the next one with text, then all that sit deeper or list items; a code
// fence goes whole. Returns the index of the last line taken.
function takeBelow(lines: string[], from: number): number {
  const depth = indentOf(lines[from] as string);
  let i = from + 1;
  while (i < lines.length && !(lines[i] as string).trim()) i++;
  if (i >= lines.length) return from;
  if (FENCE_LINE_RE.test(lines[i] as string)) {
    for (i++; i < lines.length && !FENCE_LINE_RE.test(lines[i] as string); i++) lines[i] = REDACTED;
    return i;
  }
  const taken = (line: string): boolean => !!line.trim() && (indentOf(line) > depth || LIST_ITEM_RE.test(line));
  lines[i] = REDACTED;
  while (i + 1 < lines.length && taken(lines[i + 1] as string)) lines[++i] = REDACTED;
  return i;
}

// The named values: the rest of the line after a name goes, and a table under a header that holds one.
function named(text: string): string {
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] as string;
    if (line.includes('|') && TABLE_RULE_RE.test(lines[i + 1] ?? '') && names(line).length) {
      for (i += 2; i < lines.length && (lines[i] as string).includes('|'); i++) lines[i] = `| ${REDACTED} |`;
      i--;
      continue;
    }
    const from = valueAt(line);
    if (from === null) continue;
    const rest = line.slice(from);
    if (NO_VALUE_RE.test(rest)) { i = takeBelow(lines, i); continue; }
    lines[i] = `${line.slice(0, from)} ${REDACTED}`;
    // a value a backslash carries on
    for (let tail = rest; /\\\s*$/.test(tail) && i + 1 < lines.length;) { tail = lines[++i] as string; lines[i] = REDACTED; }
  }
  return lines.join('\n');
}

const random = (run: string): string => (RANDOM_NEEDS.every((re) => re.test(run)) && !WORD_IN_RUN_RE.test(run) ? REDACTED : run);

export function masked(value: unknown): string {
  let text = String(value == null ? '' : value).replace(INVISIBLE_RE, '').replace(ANY_PEM_RE, REDACTED);
  text = text.replace(URL_USERINFO_RE, `$1${REDACTED}@`).replace(SECRET_QUERY_RE, `$1${REDACTED}`).replace(DOTTED_CARD_RE, REDACTED);
  for (const re of CARRIED_RES) text = text.replace(re, `$1${REDACTED}`);
  text = named(text)
    .replace(SHAPE_G, REDACTED).replace(TOKEN_PREFIX_RE, REDACTED).replace(BEARER_RE, `$1$2${REDACTED}`)
    .replace(EMAIL_RE, REDACTED);
  text = text.replace(IBAN_RES[0] as RegExp, (m) => (mod97(m) ? REDACTED : m))
    .replace(IBAN_RES[1] as RegExp, (m) => { const parts = m.split(' '); return parts.some((_, n) => mod97(parts.slice(0, parts.length - n).join(''))) ? REDACTED : m; })
    .replace(CARD_RUN, (m) => (cardDigits(m) ? REDACTED : m));
  for (const re of PHONE_RES) text = text.replace(re, REDACTED);
  return text.replace(RANDOM_RUN_RE, random);
}

// A ruled answer: its question can be what names it.
export const maskedAnswer = (question: unknown, answer: unknown): string =>
  (names(String(question)).length && /\d/.test(String(answer)) && /\p{L}/u.test(String(answer)) ? REDACTED : String(answer == null ? '' : answer));
