// handoff-notes.mts - what a store's text holds: its notes, the newest of each name, and the list a run reads. Pure: text and notes in.
// Part of the handoff bus, copied beside handoff-command.mts (HOOK_ENGINES).

import { LIST_CAP } from './handoff-constants.mts';
import type { Note, PlacedNote } from './handoff-types.mts';

function isNote(value: unknown): value is Note {
  return value !== null && typeof value === 'object' && 'name' in value && typeof value.name === 'string' && 'text' in value && typeof value.text === 'string';
}

// The notes of a store's text in write order; a line that is not a note is skipped.
export function notesIn(raw: string): Note[] {
  const notes: Note[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try { const value: unknown = JSON.parse(line); if (isNote(value)) notes.push(value); } catch { /* a torn line */ }
  }
  return notes;
}

// The newest note per name, newest first.
export function latest(notes: Note[]): PlacedNote[] {
  const byName = new Map<string, PlacedNote>();
  notes.forEach((note, i) => byName.set(note.name, { ...note, i }));
  return [...byName.values()].sort((a, b) => b.i - a.i);
}

export const namesOf = (notes: Note[]): string[] => latest(notes).map((note) => note.name);

// The notes as one text, cut at LIST_CAP by whole notes; the first is always shown.
export function listText(notes: Note[]): string {
  const blocks: string[] = [];
  let size = 0;
  for (const note of notes) {
    const block = `## ${note.name} (${note.at})\n${note.text}`;
    const grown = size + (blocks.length ? 2 : 0) + block.length;
    if (blocks.length && grown > LIST_CAP) break;
    blocks.push(block);
    size = grown;
  }
  const cut = notes.length - blocks.length;
  return blocks.join('\n\n') + (cut ? `\n[${cut} more notes cut]` : '');
}
