// shell-writes-readings.mts - which further readings a command calls for (secondReadings, tooHeavy) and the bodies that surely ran (markRan).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { Body, Cmd, Reading } from './shell-writes-types.mts';
import { COMMAND_END, HEADED, HEADER_SPAN, HEAVY, HIDDEN_WORD, NEXT_COMMAND, NOT_PLAIN, PARENS, PLAIN_ARG, PLAIN_HEADER, PLAIN_SPAN, RESERVED } from './shell-writes-words-constants.mts';

// With no `reading` the command is read as release 3.28.0 read it, a function body in place: the first reading, for every
// caller. A second reading, asked for by name, may only ADD a target or a doubt to it: 'headers' reads the words behind a
// function's header, and 'bodies' does too and takes no body as run.
export function secondReadings(command: string): Reading[] {
  if (HEADED.test(command)) return ['headers', 'bodies'];
  return PARENS.test(command) ? ['bodies'] : [];
}
export function tooHeavy(cmds: Cmd[]): boolean {
  let held = 0;
  for (const cmd of cmds) held += cmd.cands.length * cmd.words.length;
  return held > HEAVY;
}
// A plain `{ }` body whose one name is called by the next command, and written nowhere else, did run: the first reading is
// the true one for it. No call is resolved - the name counts as a word wherever it stands, a quoted one too.
export function markRan(command: string, bodies: Body[]): void {
  const uses = new Map<string, number>();
  for (const [word] of command.matchAll(/[^\s;&|(){}<>"'`$=]+/g)) uses.set(word, (uses.get(word) || 0) + 1);
  for (const body of bodies) {
    const name = body.names.length === 1 ? body.names[0] as string : '';
    if (!name || command[body.from] !== '{' || uses.get(name) !== 2 || body.to - body.from > PLAIN_SPAN || RESERVED.test(name)) continue;
    const inside = command.slice(body.from + 1, body.to);
    if (NOT_PLAIN.test(inside) || HIDDEN_WORD.test(inside)) continue;
    const start = Math.max(0, body.from - HEADER_SPAN);
    const header = PLAIN_HEADER.exec(command.slice(start, body.from));
    if (!header || (start > 0 && header.index === 0)) continue;
    NEXT_COMMAND.lastIndex = body.to + 1;
    if (!NEXT_COMMAND.test(command) || !command.startsWith(name, NEXT_COMMAND.lastIndex)) continue;
    let at = NEXT_COMMAND.lastIndex + name.length;
    for (PLAIN_ARG.lastIndex = at; PLAIN_ARG.test(command);) at = PLAIN_ARG.lastIndex;
    COMMAND_END.lastIndex = at;
    body.ran = COMMAND_END.test(command);
  }
}
