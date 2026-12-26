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
// Its shapes stand in handoff-types.mts, its named values in handoff-constants.mts, the pure reading of a store's text in handoff-notes.mts
// and the store on disk in handoff-effects.mts, each copied beside it.
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as layout from './layout.mts';
import { NAME_HELP, NOTE_CAP, NO_TEXT, SEGMENT, TEXT_FLAG } from './handoff-constants.mts';
import { appendNote, failureOf, fileOf, readNotes, removeNotes, storeDir, storeFiles } from './handoff-effects.mts';
import { latest, listText, namesOf } from './handoff-notes.mts';
import type { Note, Options, Result } from './handoff-types.mts';

const ENTRY_FILE = fileURLToPath(new URL('./handoff.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

// A Windows device name, with or without an extension, opens the device and never a file; a trailing dot is dropped by
// Windows, so `a.` and `a` would be one store (E-batch mcp-B-m4b). Refused on every OS, so a name works on each.
// The names are layout.mts PLAN_DEVICE, the plan folders' rule.
const segmentOk = (p: string): boolean => SEGMENT.test(p) && !layout.PLAN_DEVICE.test(p) && !p.endsWith('.');
const segments = (name: unknown, min: number, max: number): string[] | null => {
  const parts = String(name || '').split('/');
  return parts.length >= min && parts.length <= max && parts.every(segmentOk) ? parts : null;
};

function put(name: string | undefined, text: unknown, { cwd }: Options = {}): Result {
  const parts = segments(name, 3, 4);
  if (!parts) return { code: 2, err: NAME_HELP }; // guard-ask: CLI usage
  let body = String(text || '').replace(/\s+$/, '');
  if (!body.trim()) return { code: 2, err: NO_TEXT }; // guard-ask: CLI usage
  if (body.length > NOTE_CAP) body = `${body.slice(0, NOTE_CAP)}\n[cut at ${NOTE_CAP} chars]`;
  appendNote(storeDir(cwd), parts[0], { name: String(name), at: new Date().toISOString(), text: body });
  return { code: 0, out: `handoff: stored ${name}` };
}

// A run (<feature>/<contract_version>) lists every note of it; a note's own name lists that note alone - a designer's
// or a resolver's earlier pass, never the whole run.
function list(run: string | undefined, { cwd }: Options = {}): Result {
  const parts = segments(run, 2, 4);
  if (!parts) return { code: 2, err: 'handoff: list takes <feature>/<contract_version> or one note name' }; // guard-ask: CLI usage
  const prefix = `${run}/`;
  const wanted = parts.length === 2 ? (n: Note) => n.name.startsWith(prefix) : (n: Note) => n.name === run;
  const notes = latest(readNotes(fileOf(storeDir(cwd), parts[0])).filter(wanted));
  return { code: 0, out: notes.length ? listText(notes) : 'handoff: none' };
}

function left(feature: string | undefined, { cwd }: Options = {}): Result {
  if (feature && !segments(feature, 1, 1)) return { code: 2, err: 'handoff: left takes a <feature> or nothing' }; // guard-ask: CLI usage
  const dir = storeDir(cwd);
  const files = feature ? [fileOf(dir, feature)] : storeFiles(dir);
  const names = files.flatMap((file) => namesOf(readNotes(file))).sort();
  return { code: 0, out: [String(names.length), ...names.map((n) => `note ${n}`)].join('\n') };
}

function purge(feature: string | undefined, { cwd }: Options = {}): Result {
  if (!segments(feature, 1, 1)) return { code: 2, err: 'handoff: purge takes a <feature>' }; // guard-ask: CLI usage
  const file = fileOf(storeDir(cwd), feature);
  const names = namesOf(readNotes(file)).sort();
  removeNotes(file);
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
        try { text = readFileSync(0, 'utf8'); } catch { /* no stdin */ }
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
