// guard-fresh-session-start-files.mts - the file reads and the per-session files the parts of guard-fresh-session-start-command.mts share.
import fs from 'node:fs';
import os from 'node:os';
import nodePath from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { CHUNK_BYTES } from './guard-fresh-session-start-constants.mts';
import { guardFreshSessionStartState } from './guard-fresh-session-start-state.mts';

/**
 * The end of a file as text; a missing or unreadable file throws.
 * @param file - The path to read.
 * @param bytes - The most bytes to take from the end.
 * @param from - The offset nothing before is read of.
 * @returns The text and the offset it starts at; its first line is cut where that offset is past 0.
 */
export function readTail(file: string, bytes: number, from = 0): { text: string, start: number } {
  const size = fs.statSync(file).size;
  const start = Math.max(from, size - bytes, 0);
  if (start >= size) return { text: '', start };
  const buf = Buffer.alloc(size - start);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, buf.length, start); } finally { fs.closeSync(fd); }
  return { text: buf.toString('utf8'), start };
}

/**
 * Walks the session's whole transcript, a chunk at a time; a payload with no transcript and an unreadable one throw.
 * @param each - Called with every line, in order.
 */
export function transcriptLines(each: (line: string) => void): void {
  const file = guardFreshSessionStartState.payload.transcript_path;
  if (!file) throw new TypeError('no transcript');
  const size = fs.statSync(file).size;
  const fd = fs.openSync(file, 'r');
  try {
    const decoder = new StringDecoder('utf8');   // a chunk edge never splits a character
    let at = 0;
    let carry = '';
    while (at < size) {
      const buf = Buffer.alloc(Math.min(CHUNK_BYTES, size - at));
      fs.readSync(fd, buf, 0, buf.length, at);
      at += buf.length;
      const parts = (carry + decoder.write(buf)).split('\n');
      carry = parts.pop() ?? '';
      for (const line of parts) each(line);
    }
    if (carry) each(carry);
  } finally { fs.closeSync(fd); }
}

/** The folder of the offer, hold and marker files: the hook log folder, else the system's temp folder. */
export const markerDir = (): string => guardFreshSessionStartState.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir();

/**
 * One of this session's own files in the marker folder, keyed by its transcript.
 * @param prefix - The name up to the session's key, 'guard-fresh-' first: `sweepOffers` clears by it.
 * @param ending - The extension, with its dot.
 */
export function sessionFile(prefix: string, ending: string): string {
  const { transcript_path: transcript, session_id: session } = guardFreshSessionStartState.payload;
  const key = String(transcript || session || '').replace(/[^a-zA-Z0-9]/g, '_').slice(-80);
  return nodePath.join(markerDir(), `${prefix}${key}${ending}`);
}
