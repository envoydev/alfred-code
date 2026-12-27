// fresh-session-effects.mts - what fresh-session.mts and its parts read and write outside: the transcript, the JSON files, the project root.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HEAD } from './fresh-session-constants.mts';
import { freshSessionState } from './fresh-session-state.mts';
import * as prelude from './hook-prelude.mts';

export const projectRoot = (): string => process.env.CLAUDE_PROJECT_DIR || freshSessionState.payload.cwd || process.cwd();
export const hookLogDir = (): string => prelude.envOf(process.env, 'HOOK_LOG_DIR') || os.tmpdir();

// The transcript's newest `span` bytes at most, none before `from`, and where they start; null where it cannot be read.
export function transcriptTail(span: number, from: number = 0): { bytes: Buffer, start: number } | null {
  try {
    const file = freshSessionState.payload.transcript_path;
    if (!file) return null;
    const size = fs.statSync(file).size;
    const start = Math.max(from, size - span, 0);
    const bytes = Buffer.alloc(Math.max(0, size - start));
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, bytes, 0, bytes.length, start); } finally { fs.closeSync(fd); }
    return { bytes, start };
  } catch { return null; }
}
// The transcript's first 64KB, or '' with none.
export function transcriptHead(): string {
  try {
    const fd = fs.openSync(String(freshSessionState.payload.transcript_path || ''), 'r');
    const buf = Buffer.alloc(HEAD);
    let n = 0;
    try { n = fs.readSync(fd, buf, 0, buf.length, 0); } finally { fs.closeSync(fd); }
    return buf.toString('utf8', 0, n);
  } catch { return ''; }
}
export function transcriptSize(): number { try { return fs.statSync(String(freshSessionState.payload.transcript_path || '')).size; } catch { return 0; } }

// A JSON file's value; it throws where the file is absent or no JSON.
export const jsonIn = (file: string): unknown => JSON.parse(fs.readFileSync(file, 'utf8'));
// Whole or not at all: a reader beside this write never sees half a file.
export function writeJson(file: string, value: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(value, null, 1) + '\n');
  fs.renameSync(tmp, file);
}
