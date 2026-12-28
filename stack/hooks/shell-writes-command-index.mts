// shell-writes-command-index.mts - the command word of an already-split word list (commandIndex).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { WrapperFlags } from './shell-writes-types.mts';
import { dequote, shellWords } from './shell-writes-quote.mts';
import { ASSIGN, LOOKUP_FLAG, MAX_WRAPPERS, NOT_A_PREFIX, OPENERS, RUN_TOOLS, WRAPPER_FLAGS, WRAPPERS } from './shell-writes-words-constants.mts';

// Puts the words of an `env -S` string in at `at`, one by one: a list handed over as arguments has a length it throws past.
function insertAt(words: string[], at: number, list: string[]): void {
  const rest = words.splice(at);
  for (const item of list) words.push(item);
  for (const item of rest) words.push(item);
}

// The index of the command word in an already-split word list (`words`, tokens as written): past `NAME=value` prefixes, a body's keyword or a group's opener and
// every WRAPPERS word (and `uv run` / `poetry run` ...) with its own flags, their values and its operands - the ONE list
// the secret and read guards walk as well (2.1.6 seam review M2: the secret guard's own ten-row table missed doas, caffeinate,
// npx, `uv run`, xargs). `flagValues` names the one-letter flags of a wrapper that take a value; a wrapper with no row takes
// none, and a bare number is an operand (`caffeinate -t 5`). `eval` and `coproc` run their words as text, not as a command
// word, so a caller that reads them by name keeps them. `tokenize` splits an `env -S` string, spliced in place. At most
// MAX_WRAPPERS wrappers, each word read once.
// A keyword or an opener is walked past since seam delta 1: a subshell hid its commands from every guard (`groupsAsCuts`
// reads its parens as cuts for the guards that segment first).
export function commandIndex(words: string[], tokenize: (text: string) => string[] = shellWords): number {
  const wordOf = (t: unknown): string => dequote(String(t == null ? '' : t));
  let k = 0;
  for (let n = 0; n < MAX_WRAPPERS && k < words.length; n++) {
    const w = wordOf(words[k]);
    if (OPENERS.test(w) || ASSIGN.test(w)) { k++; n--; continue; }
    // a function's header: its body's first word is the command (no guard judges a header word, so none is lost)
    if (/^(?:function|filter)$/i.test(w)) {
      const open = words.indexOf('{', k);
      if (open >= 0) { k = open + 1; n--; continue; }
    }
    if (/^(?:begin|process|end)$/i.test(w) && words[k + 1] === '{') { k += 2; n--; continue; }
    const name = w.replace(/^.*[\\/]/, '');
    const run = RUN_TOOLS.has(name) && wordOf(words[k + 1]) === 'run';
    if (!run && (!WRAPPERS.has(name) || NOT_A_PREFIX.has(name))) break;
    const row: WrapperFlags = WRAPPER_FLAGS[name] || { value: '' };
    const at = k;
    if (run) k++;
    for (k++; k < words.length; k++) {
      const a = wordOf(words[k]);
      if (name === 'command' && LOOKUP_FLAG.test(a)) return at; // a lookup: `command` is the command
      if (a === '--') { k++; break; }
      if (row.assigns && ASSIGN.test(a)) continue;
      if (!/^-./.test(a)) break;
      let val: string | null = null;
      if (a.startsWith('--')) {
        const eq = a.indexOf('=');
        const flag = eq < 0 ? a : a.slice(0, eq);
        if (eq >= 0) val = a.slice(eq + 1); else if (row.long && row.long.test(flag)) val = wordOf(words[++k]);
        if (row.split && flag === '--split-string' && val !== null) insertAt(words, k + 1, tokenize(val));
        continue;
      }
      for (let i = 1; i < a.length; i++) {
        if (!row.value.includes(a[i] as string)) continue;
        val = i + 1 < a.length ? a.slice(i + 1) : wordOf(words[++k]);
        if (row.split === a[i]) insertAt(words, k + 1, tokenize(val));
        break;
      }
    }
    k += row.operands || 0;
    while (k < words.length && /^\d[\w.]*$/.test(wordOf(words[k]))) k++; // a duration or count the wrapper reads
  }
  return k;
}
