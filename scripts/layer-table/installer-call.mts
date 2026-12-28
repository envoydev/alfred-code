// installer-call.mts - the installer calls of a shell command, each read as the installer reads its own arguments (scripts/install/args.mts): the verb is
// the first word that is no option and no option's value, wherever it stands.
// Pure: a command in, its calls out. The options that take a value are the installer's own list.
import { ACTIONS, RETIRED_FLAGS, VALUED } from '../install/args-constants.mts';

/** One call: its action, null where it names none, and whether it only prints its plan. */
export interface InstallerCall { verb: string | null; printPlan: boolean }

const SCRIPT_RE = /install[\\/]alfred-code\.js(?:\\?["'])?(?=[\s;|&)]|$)/g;
const TAKES_VALUE: ReadonlySet<string> = new Set([...VALUED.keys(), ...RETIRED_FLAGS.keys(), '--add', '--drop', '--move-aside', '--scope-of']);
const PRINT_PLAN = '--print-plan';
// A word of the shell with its quotes, or a redirect with its target; group 1 is the word.
const WORD = String.raw`(?:"(?:[^"\\]|\\[\s\S])*"|'[^']*'|\\[\s\S]|[^\s"'\\;|&<>()])+`;
/** One word of the shell from where it stands, or a redirect with its target; group 1 is the word. */
export const TOKEN_RE = new RegExp(String.raw`[^\S\n]*(?:(?:\d*|&)(?:>>?\|?|<{1,3})[^\S\n]*(?:&[\d-]|${WORD})|(${WORD}))`, 'y');
/** Where the arguments end: a separator, the close of a wrapper's quote, or the end. Anything else, `$(...)` first, is a text no reader here can follow. */
export const CLEAN_END = /^[^\S\n]*(?:[;|&)"'\n]|$)/;
const LOOSE_VERB = new RegExp(String.raw`^[^\n]*?\s(${ACTIONS.join('|')})(?=[\s;|&)"']|$)`);
const LOOSE_PRINT_PLAN = /^[^\n;|&]*\s--print-plan\b/;

function readCall(rest: string): InstallerCall {
  const out: InstallerCall = { verb: null, printPlan: false };
  let first: string | null = null;
  let valued = false;
  let end = 0;
  TOKEN_RE.lastIndex = 0;
  for (let m = TOKEN_RE.exec(rest); m; m = TOKEN_RE.exec(rest)) {
    end = TOKEN_RE.lastIndex;
    if (m[1] === undefined) continue;
    const word = m[1].replace(/\\([\s\S])|["']/g, '$1');
    if (valued) valued = false;
    else if (TAKES_VALUE.has(word)) valued = true;
    else if (word === PRINT_PLAN) out.printPlan = true;
    else if (!word.startsWith('-')) first ??= word;
  }
  // Fail closed: past a text it cannot follow, an action that stands alone on that line counts as the verb.
  const left = rest.slice(end);
  if (!CLEAN_END.test(left)) {
    first ??= LOOSE_VERB.exec(left)?.[1] ?? null;
    out.printPlan ||= LOOSE_PRINT_PLAN.test(left);
  }
  if (first !== null && ACTIONS.includes(first)) out.verb = first;
  return out;
}

export function installerCalls(cmd: string): InstallerCall[] {
  const joined = cmd.replace(/\\\r?\n/g, ' ');
  // Each call is read up to the next one, so a long command costs its length once.
  const found = [...joined.matchAll(SCRIPT_RE)];
  return found.map((m, i) => readCall(joined.slice(m.index + m[0].length, found[i + 1]?.index)));
}
