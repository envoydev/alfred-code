// selection-call.mts - the typed-selection.js calls of a shell command, read word by word. The gate takes a word of a call only where the
// shell cannot make another one of it: a value behind a variable, a substitution, a brace or two forms glued together is one it did not read,
// and the call that carries it is held and never counted.
// Pure: a command in, its calls out.
import { CLEAN_END, TOKEN_RE } from './installer-call.mts';
import { ASSIGNMENT, CHECKED_FLAGS, LITERAL_WORD, NODE_BEFORE, NODE_WORD, ONE_QUOTED, OTHER_SCRIPT, PATH_FLAGS, READ_FLAGS, SELECTION_SCRIPT, SEPARATOR } from './typed-constants.mts';

/** One word: `text` as the script gets it, `literal` where no part of it can become another word. */
interface Word { raw: string; text: string; literal: boolean }
export interface SelectionCall
{
  /** `answer`: the reader of one text, which is no call of the line. */
  answer: boolean;
  /** The values of the flags the gate reads, null for one it cannot read literally. */
  given: { flag: string; value: string | null }[];
  /** The flags that name a file or a list. */
  paths: Set<string>;
  readable: boolean;
}
/** `loose`: a flag the gate reads stands in the command outside every call it could read. */
export interface SelectionCalls { calls: SelectionCall[]; loose: boolean }

const wordOf = (raw: string): Word => ({ raw, text: raw.replace(/\\([\s\S])|["']/g, '$1'), literal: LITERAL_WORD.test(raw) });
const nameOf = (w: Word): string => w.text.split('=')[0] ?? '';

// The words from the start of `rest` to the first separator, redirects passed over; `end` is where the reading stopped.
function wordsAt(rest: string): { words: Word[]; end: number } {
  const words: Word[] = [];
  let end = 0;
  TOKEN_RE.lastIndex = 0;
  for (let m = TOKEN_RE.exec(rest); m; m = TOKEN_RE.exec(rest)) {
    end = TOKEN_RE.lastIndex;
    if (m[1] !== undefined) words.push(wordOf(m[1]));
  }
  return { words, end };
}

function readCall(words: Word[], clean: boolean): SelectionCall {
  const out: SelectionCall = { answer: words[0]?.text === 'answer', given: [], paths: new Set(), readable: clean };
  for (let i = out.answer ? 1 : 0; i < words.length; i++) {
    const word = words[i] as Word;
    const flag = nameOf(word);
    const next = words[i + 1];
    if (READ_FLAGS.has(flag)) {
      if (word.text.includes('=')) out.given.push({ flag, value: word.literal ? word.text.slice(flag.length + 1) : null });
      else {
        out.given.push({ flag, value: next?.literal ? next.text : null });
        i += 1;
      }
    } else if (PATH_FLAGS.has(flag)) {
      out.paths.add(flag);
      if (next && !next.literal && !ONE_QUOTED.test(next.raw)) out.readable = false;
      i += 1;
    } else if (!word.literal) out.readable = false;
  }
  if (out.given.some((g) => g.value === null)) out.readable = false;
  return out;
}

// The words of one command after another: a separator, a bracket or a new line starts the next.
function commandsIn(text: string): Word[][] {
  const out: Word[][] = [[]];
  for (let at = 0; at < text.length;) {
    TOKEN_RE.lastIndex = at;
    const m = TOKEN_RE.exec(text);
    if (!m) {
      if (SEPARATOR.test(text.charAt(at))) out.push([]);
      at += 1;
      continue;
    }
    if (m[1] !== undefined) out.at(-1)?.push(wordOf(m[1]));
    at = TOKEN_RE.lastIndex;
  }
  return out;
}

// Where the words of another script begin: `node` runs a script whose own name is written out, right behind it, and that is not the reader
// of the line. An option of node may take a script of its own, so with one the script is not told.
function othersFrom(words: Word[]): number {
  const node = words.findIndex((w) => !ASSIGNMENT.test(w.raw));
  if (!NODE_WORD.test(words[node]?.text ?? '')) return words.length;
  const name = OTHER_SCRIPT.exec(words[node + 1]?.text ?? '')?.[1];
  return name === undefined || name === 'typed-selection' ? words.length : node + 1;
}

// Every checked flag of the command that no other named script takes, whatever stands between: one handed to a script behind a variable is seen here.
const checkedIn = (text: string): number => commandsIn(text)
  .reduce((count, words) => count + words.slice(0, othersFrom(words)).filter((w) => CHECKED_FLAGS.has(nameOf(w))).length, 0);

export function selectionCalls(cmd: string): SelectionCalls {
  const joined = cmd.replace(/\\\r?\n/g, ' ');
  const found = [...joined.matchAll(SELECTION_SCRIPT)];
  const calls = found.flatMap((m, i) => {
    const rest = joined.slice(m.index + m[0].length, found[i + 1]?.index);
    const { words, end } = wordsAt(rest);
    const clean = CLEAN_END.test(rest.slice(end));
    // A `cat` or a `grep` of the script is no call of it.
    const runs = NODE_BEFORE.test(joined.slice(0, m.index)) || words.some((w) => w.text.startsWith('--'));
    return runs && (words.length > 0 || !clean) ? [readCall(words, clean)] : [];
  });
  const read = calls.reduce((n, c) => n + c.given.filter((g) => CHECKED_FLAGS.has(g.flag)).length, 0);
  return { calls, loose: checkedIn(joined) > read };
}
