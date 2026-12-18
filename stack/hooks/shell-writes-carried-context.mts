// shell-writes-carried-context.mts - the locals of carriedOf that its lifted functions read, as one type (Rule L of the file-splits plan).
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. carriedOf makes one object of this type per call.
import type { AssignEvent, Carried, Cmd, Elem, ElementsRead, Heredoc, Parsed, Run, SetEntry } from './shell-writes-constants.mts';
import type { frameWithin } from './shell-writes-make.mts';
import type { shellVars } from './shell-writes-vars.mts';

export type CarriedContext = {
  P: Parsed;
  raw: string;
  run: Run;
  vars: ReturnType<typeof shellVars> | null;
  files: boolean;
  anchor: (at: number) => string | null;
  written: { get: (abs: string) => { at: number; text: string } | undefined };
  out: Carried[];
  docsOf: Map<Cmd, Heredoc[]>;
  deepPrint: boolean;
  paramPrint: boolean;
  oddPrint: boolean;
  docsByElem: Map<Elem, Heredoc[]>;
  setsAt: SetEntry[] | null;
  setsRead: number;
  within: typeof frameWithin;
  arrays: Map<AssignEvent, ElementsRead>;
  elemAt: Map<string, number[]> | null;
  binders: Map<string, boolean>;
  loopScan: { computed: boolean; sourcing: Cmd[] } | null;
  ifsState: boolean | undefined;
  loopOk: Map<string, boolean>;
};
