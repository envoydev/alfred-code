// handoff.js - THE SEATS' HANDOFF BUS (an engine copied beside docs.js, not wired; 2026-10-24, the user's ruling that the
// stack depends on no MCP server - the bus was memory-server rows tagged `handoff` before). One note per name, written
// by the seat that owns it and read by the next seat of the same run; the orchestrator counts and purges a feature's
// notes at the close. Notes live under the MAIN checkout's <data root>/state/handoff/<feature>.jsonl (layout.mts
// projectRootOf), so a seat in a linked worktree writes where the next one reads; state/ is never committed.
//   node .claude/hooks/handoff.js put <feature>/<contract_version>/<seat>[/<task>] --text '<the note>'
//                                                                                    stdin is read where --text is absent
// The note travels as ONE single-quoted argument: Claude Code reads a heredoc body as shell text and asks for approval
// before running one that holds '{' and then a quote (2026-11-20); inside single quotes the '{' is never read.
//   node .claude/hooks/handoff.js list <feature>/<contract_version>[/<seat>[/<task>]] the run's notes newest first, or one note
//   node .claude/hooks/handoff.js left [<feature>]                                    first line: notes left, then `note <name>`
//   node .claude/hooks/handoff.js purge <feature>                                     the feature's notes removed, named
// A note is cut at NOTE_CAP: a handoff is a resume brief, never a dump of the diff.
import fs from 'fs';
import path from 'path';
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as layout from './layout.mts';
const ENTRY_FILE = fileURLToPath(new URL('./handoff.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// A note as the store holds it, and what a command hands back: an exit code and the text for stdout or stderr.
interface Note { name: string; text: string; at?: string }
interface Result { code: number; out?: string; err?: string }
interface Options { cwd?: string | undefined }

export const NOTE_CAP = 4000;
const TEXT_FLAG = '--text';
const NO_TEXT = `handoff: no note text - pass it as ${TEXT_FLAG} '<the note>'`;
// A run's whole list is cut at LIST_CAP, the oldest notes first (E-batch mcp-B-m4c: twelve full notes printed 48k).
export const LIST_CAP = 40000;
const SEGMENT = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
// A Windows device name, with or without an extension, opens the device and never a file; a trailing dot is dropped by
// Windows, so `a.` and `a` would be one store (E-batch mcp-B-m4b). Refused on every OS, so a name works on each.
const DEVICE = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\..*)?$/i;
const segmentOk = (p: string): boolean => SEGMENT.test(p) && !DEVICE.test(p) && !p.endsWith('.');
const NAME_HELP = 'handoff: a note name is <feature>/<contract_version>/<seat>[/<task>], each part letters, digits, . _ -';

// What a caught value carries when it is a system error.
const failureOf = (err: unknown): { code?: unknown; name?: unknown } => (typeof err === 'object' && err !== null ? err : {});

export const storeDir = (cwd: string = process.cwd()): string => layout.statePath(layout.projectRootOf(cwd).project, 'handoff', '');
const fileOf = (dir: string, feature: string | undefined): string => path.join(dir, `${feature}.jsonl`);
const segments = (name: unknown, min: number, max: number): string[] | null => {
  const parts = String(name || '').split('/');
  return parts.length >= min && parts.length <= max && parts.every(segmentOk) ? parts : null;
};

// The feature's notes in write order; a line that is not a note is skipped. Throws on an unreadable file.
function readNotes(file: string): Note[] {
  let raw = '';
  try { raw = fs.readFileSync(file, 'utf8'); } catch (err) { if (failureOf(err).code === 'ENOENT') return []; throw err; }
  const notes: Note[] = [];
  for (const line of raw.split('\n')) {
    if (!line.trim()) continue;
    try { const n: unknown = JSON.parse(line); if (n && typeof n === 'object' && 'name' in n && typeof n.name === 'string' && 'text' in n && typeof n.text === 'string') notes.push(n as Note); } catch { /* a torn line */ }
  }
  return notes;
}
// The newest note per name, newest first.
function latest(notes: Note[]): (Note & { i: number })[] {
  const byName = new Map<string, Note & { i: number }>();
  notes.forEach((n, i) => byName.set(n.name, { ...n, i }));
  return [...byName.values()].sort((a, b) => b.i - a.i);
}

export function put(name: string | undefined, text: unknown, { cwd }: Options = {}): Result {
  const parts = segments(name, 3, 4);
  if (!parts) return { code: 2, err: NAME_HELP }; // guard-ask: CLI usage
  let body = String(text || '').replace(/\s+$/, '');
  if (!body.trim()) return { code: 2, err: NO_TEXT }; // guard-ask: CLI usage
  if (body.length > NOTE_CAP) body = `${body.slice(0, NOTE_CAP)}\n[cut at ${NOTE_CAP} chars]`;
  const dir = storeDir(cwd);
  fs.mkdirSync(dir, { recursive: true });
  // One short appended line per note: O_APPEND keeps parallel seats' lines whole.
  fs.appendFileSync(fileOf(dir, parts[0]), `${JSON.stringify({ name, at: new Date().toISOString(), text: body })}\n`);
  return { code: 0, out: `handoff: stored ${name}` };
}

// A run (<feature>/<contract_version>) lists every note of it; a note's own name lists that note alone - a designer's
// or a resolver's earlier pass, never the whole run.
export function list(run: string | undefined, { cwd }: Options = {}): Result {
  const parts = segments(run, 2, 4);
  if (!parts) return { code: 2, err: 'handoff: list takes <feature>/<contract_version> or one note name' }; // guard-ask: CLI usage
  const prefix = `${run}/`;
  const wanted = parts.length === 2 ? (n: Note) => n.name.startsWith(prefix) : (n: Note) => n.name === run;
  const notes = latest(readNotes(fileOf(storeDir(cwd), parts[0])).filter(wanted));
  if (!notes.length) return { code: 0, out: 'handoff: none' };
  const blocks: string[] = [];
  let size = 0;
  for (const n of notes) {
    const block = `## ${n.name} (${n.at})\n${n.text}`;
    const grown = size + (blocks.length ? 2 : 0) + block.length;
    if (blocks.length && grown > LIST_CAP) break;
    blocks.push(block);
    size = grown;
  }
  const cut = notes.length - blocks.length;
  return { code: 0, out: blocks.join('\n\n') + (cut ? `\n[${cut} more notes cut]` : '') };
}

export function left(feature: string | undefined, { cwd }: Options = {}): Result {
  if (feature && !segments(feature, 1, 1)) return { code: 2, err: 'handoff: left takes a <feature> or nothing' }; // guard-ask: CLI usage
  const dir = storeDir(cwd);
  let files: string[] = [];
  if (feature) files = [fileOf(dir, feature)];
  else {
    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f)); }
    catch (err) { if (failureOf(err).code !== 'ENOENT') throw err; }
  }
  const names = files.flatMap((f) => latest(readNotes(f)).map((n) => n.name)).sort();
  return { code: 0, out: [String(names.length), ...names.map((n) => `note ${n}`)].join('\n') };
}

export function purge(feature: string | undefined, { cwd }: Options = {}): Result {
  if (!segments(feature, 1, 1)) return { code: 2, err: 'handoff: purge takes a <feature>' }; // guard-ask: CLI usage
  const file = fileOf(storeDir(cwd), feature);
  const names = latest(readNotes(file)).map((n) => n.name).sort();
  fs.rmSync(file, { force: true });
  return { code: 0, out: `handoff: purged ${names.length} notes (${names.join(', ') || 'none'})` };
}

if (IS_MAIN) {
  const [cmd, arg, ...rest] = process.argv.slice(2);
  const finish = ({ code, out, err }: Result): void => {
    if (out) process.stdout.write(`${out}\n`);
    if (err) process.stderr.write(`${err}\n`);
    process.exitCode = code;
  };
  try {
    if (cmd === 'put') {
      if (rest.length && (rest[0] !== TEXT_FLAG || rest.length !== 2)) finish({ code: 2, err: `handoff: put takes <name> ${TEXT_FLAG} '<the note>' and nothing else` }); // guard-ask: CLI usage
      else if (rest.length) finish(put(arg, rest[1]));
      else {
        let text = '';
        try { text = fs.readFileSync(0, 'utf8'); } catch { /* no stdin */ }
        finish(put(arg, text));
      }
    } else if (cmd === 'list') finish(list(arg));
    else if (cmd === 'left') finish(left(arg));
    else if (cmd === 'purge') finish(purge(arg));
    else finish({ code: 2, err: `usage: handoff.js put <name> ${TEXT_FLAG} '<the note>' | list <feature>/<contract_version>[/<seat>[/<task>]] | left [<feature>] | purge <feature>` }); // guard-ask: CLI usage
  } catch (err) {
    finish({ code: 1, err: `handoff: the store cannot be read or written (${failureOf(err).code || failureOf(err).name})` });
  }
}
