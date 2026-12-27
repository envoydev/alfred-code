// history-mask.mts - what a saved or printed text loses, one rule per place. A chat turn (`maskedTurn`) holds whatever was
// typed: a line with a credential word is not saved at all, and the shapes that need no word go too. Everything else the engine
// keeps or prints (`masked`) loses the shapes alone, so a ruling about a token stays readable. Text in, text out. Part of the
// history engine, copied beside history-command.mts (HOOK_ENGINES).
import {
  ANSWER_VALUE_RE, BEARER_RE, CAMEL_SPLIT_RE, CARRIED_RES, CARRIES_ON_RE, CREDENTIAL_WORD_RE, CSV_HEADER_RE, CYRILLIC_WORD_RE, DOTTED_CARD_RE,
  DROPPED_LINE, EMAIL_RE, FENCE_LINE_RE, IBAN_RES, INVISIBLE_RE, KEY_OWNER_RE, KEY_WORD_RE, PEM_RE, PHONE_RES, QUERY_HEAD_RE, QUERY_VALUE_RE,
  RANDOM_NEEDS, RANDOM_RUN_RE, REDACTED, SECRET_QUERY_RE, SECRET_SHAPE, TABLE_RULE_RE, TOKEN_PREFIX_RE, USERINFO_RE, WEBHOOK_RE, WORD_IN_RUN_RE,
  WORD_SPLIT_RE,
} from './history-mask-constants.mts';
import { CARD_RUN, cardDigits, mod97 } from './layout-sensitive.mts';

const SHAPE_G = new RegExp(SECRET_SHAPE.source, 'g');

// The values of secret-named query parameters, one bounded name at a time.
function queries(text: string): string {
  let out = '';
  let done = 0;
  for (const head of text.matchAll(QUERY_HEAD_RE)) {
    const from = head.index + head[0].length;
    if (from < done || `${head[0]}x`.search(SECRET_QUERY_RE) !== 0) continue;
    QUERY_VALUE_RE.lastIndex = from;
    if (!QUERY_VALUE_RE.test(text)) continue;
    out += `${text.slice(done, from)}${REDACTED}`;
    done = QUERY_VALUE_RE.lastIndex;
  }
  return out + text.slice(done);
}

const random = (run: string): string => (RANDOM_NEEDS.every((re) => re.test(run)) && !WORD_IN_RUN_RE.test(run) ? REDACTED : run);
const clean = (value: unknown): string => String(value == null ? '' : value).replace(INVISIBLE_RE, '').replace(PEM_RE, REDACTED);
const shapes = (text: string): string => queries(text.replace(WEBHOOK_RE, `$1${REDACTED}`).replace(USERINFO_RE, `$1${REDACTED}@`))
  .replace(SHAPE_G, REDACTED).replace(TOKEN_PREFIX_RE, REDACTED).replace(BEARER_RE, `$1$2${REDACTED}`).replace(RANDOM_RUN_RE, random);

export const masked = (value: unknown): string => shapes(clean(value));

// A ruled answer: one that itself looks like a credential is not kept.
export function maskedAnswer(value: unknown): string {
  const text = masked(value);
  return ANSWER_VALUE_RE.test(text.trim()) ? REDACTED : text;
}

function namesCredential(line: string): boolean {
  if (CYRILLIC_WORD_RE.test(line)) return true;
  let before = '';
  for (const word of line.split(WORD_SPLIT_RE)) {
    for (const part of word.split(CAMEL_SPLIT_RE)) {
      if (!part) continue;
      const low = part.toLowerCase();
      if (CREDENTIAL_WORD_RE.test(low) || (KEY_WORD_RE.test(low) && KEY_OWNER_RE.test(before))) return true;
      before = low;
    }
  }
  return false;
}

// The index of the last line a dropped line takes with it: the next one with text where it leaves its value to it (a code
// fence goes whole), and so on while the line taken does the same.
function carried(lines: string[], from: number): number {
  let last = from;
  while (CARRIES_ON_RE.test(lines[last] as string)) {
    let next = last + 1;
    while (next < lines.length && !(lines[next] as string).trim()) next++;
    if (next >= lines.length) break;
    if (FENCE_LINE_RE.test(lines[next] as string)) {
      for (next++; next < lines.length && !FENCE_LINE_RE.test(lines[next] as string); next++) ;
      return next;
    }
    last = next;
  }
  return last;
}

// The rows under a header that held a credential word: a table's, or a CSV's.
function rowsUnder(lines: string[], header: number): number {
  const line = lines[header] as string;
  let last = header;
  if (line.includes('|') && TABLE_RULE_RE.test(lines[header + 1] ?? '')) {
    while (last + 1 < lines.length && (lines[last + 1] as string).includes('|')) last++;
  } else if (CSV_HEADER_RE.test(line)) {
    const sign = /[,;\t]/.exec(line)?.[0] as string;
    while (last + 1 < lines.length && (lines[last + 1] as string).includes(sign)) last++;
  }
  return last;
}

// The lines of a turn with every credential line, and what hangs under it, replaced by one that says so.
function withoutCredentialLines(text: string): string {
  const lines = text.split('\n');
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    if (!namesCredential(lines[i] as string)) { out.push(lines[i] as string); continue; }
    out.push(DROPPED_LINE);
    const rows = rowsUnder(lines, i);
    i = rows > i ? rows : carried(lines, i);
  }
  return out.join('\n');
}

export function maskedTurn(value: unknown): string {
  let text = shapes(withoutCredentialLines(clean(value))).replace(DOTTED_CARD_RE, REDACTED);
  for (const re of CARRIED_RES) text = text.replace(re, `$1${REDACTED}`);
  text = text.replace(EMAIL_RE, REDACTED)
    .replace(IBAN_RES[0] as RegExp, (m) => (mod97(m) ? REDACTED : m))
    .replace(IBAN_RES[1] as RegExp, (m) => { const parts = m.split(' '); return parts.some((_, n) => mod97(parts.slice(0, parts.length - n).join(''))) ? REDACTED : m; })
    .replace(CARD_RUN, (m) => (cardDigits(m) ? REDACTED : m));
  for (const re of PHONE_RES) text = text.replace(re, REDACTED);
  return text;
}
