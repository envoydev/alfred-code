// shell-writes-carried-context.mts - what one call of carriedOf holds, read by the functions of the -carried parts, as one type.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { AssignEvent, Carried, Cmd, Elem, ElementsRead, Heredoc, Parsed, Run, SetEntry, ShellVars } from './shell-writes-types.mts';

export interface CarriedContext {
  P: Parsed;
  raw: string;
  run: Run;
  vars: ShellVars | null; // the variable expander, made on the first word that needs it
  files: boolean;
  anchor: (at: number) => string | null;
  written: { get: (abs: string) => { at: number; text: string } | undefined };
  out: Carried[];
  // the heredocs each command owns, and each pipeline's, read once
  docsOf: Map<Cmd, Heredoc[]>;
  docsByElem: Map<Elem, Heredoc[]>;
  // Three answers a print gives, reset before each word is read (resetPrint): nested past PRINT_DEPTH or the parser's limit, made
  // inside a parameter expansion, or holding a printf conversion the reader does not model. Each is unread (`flagged`).
  deepPrint: boolean;
  paramPrint: boolean;
  oddPrint: boolean;
  setsAt: SetEntry[] | null; // each `set` that sets the positional words (setsOf)
  setsRead: number; // how many of them are read, oldest first (argsOf)
  arrays: Map<AssignEvent, ElementsRead>;
  // `name[i]=...` / `name[i]+=...` between an array's assignment and its use: the elements are no longer the list's
  elemAt: Map<string, number[]> | null;
  binders: Map<string, boolean>; // whether what binds a name names git (binderGit)
  // once per command: an assignment to a computed name anywhere, and each eval / source / `.`
  loopScan: { computed: boolean; sourcing: Cmd[] } | null;
  ifsState: boolean | undefined;
  loopOk: Map<string, boolean>; // whether a loop's name may be read as its words (loopItems)
}
