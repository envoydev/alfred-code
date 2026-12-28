// handoff-effects.mts - the handoff bus's store on disk: where it is, and its reads and writes. An error but a missing file reaches the caller.
// Part of the handoff bus, copied beside handoff-command.mts (HOOK_ENGINES).

import fs from 'node:fs';
import path from 'node:path';
import * as layout from './layout.mts';
import { STORE_ENDING } from './handoff-constants.mts';
import { notesIn } from './handoff-notes.mts';
import type { Note } from './handoff-types.mts';

// What a caught value carries when it is a system error.
export const failureOf = (err: unknown): { code?: unknown; name?: unknown } => (typeof err === 'object' && err !== null ? err : {});

export const storeDir = (cwd: string = process.cwd()): string => layout.statePath(layout.projectRootOf(cwd).project, 'handoff', '');
export const fileOf = (dir: string, feature: string | undefined): string => path.join(dir, `${feature}${STORE_ENDING}`);

// A store's notes in write order, none where the file is missing. Throws on an unreadable file.
export function readNotes(file: string): Note[] {
  try { return notesIn(fs.readFileSync(file, 'utf8')); }
  catch (err) { if (failureOf(err).code === 'ENOENT') return []; throw err; }
}

// Every feature's store, none where the folder is missing. Throws on an unreadable folder.
export function storeFiles(dir: string): string[] {
  try { return fs.readdirSync(dir).filter((name) => name.endsWith(STORE_ENDING)).map((name) => path.join(dir, name)); }
  catch (err) { if (failureOf(err).code === 'ENOENT') return []; throw err; }
}

// One short appended line per note: O_APPEND keeps parallel seats' lines whole.
export function appendNote(dir: string, feature: string | undefined, note: Note): void {
  fs.mkdirSync(dir, { recursive: true });
  fs.appendFileSync(fileOf(dir, feature), `${JSON.stringify(note)}\n`);
}

export const removeNotes = (file: string): void => { fs.rmSync(file, { force: true }); };
