// history-find.mts - `history.js find <words>`: what the project already holds on those words. It reads the docs root and the
// data root's plans (of the project and of each workspace member), the history records with what their chats said, the
// project's memory folders and its tracked Markdown.
// Never read: a file that .alfred/.sensitive-paths lists, a credential file by name, a file over 1 MB, a link that leaves the
// project or a memory folder, the turn under way, and anything git ignores outside the docs root and the plans. One child process: `git ls-files`, with the engine's
// time limit; where it fails, the docs roots and the records alone. Part of the history engine (HOOK_ENGINES).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { docsRootEnv, historyDir, layout, legacyHistoryDir, scrub } from './history-base.mts';
import { masked, maskedAnswer, maskedTurn } from './history-mask.mts';
import { INVISIBLE_RE } from './history-mask-constants.mts';
import { FIND_FILE_MAX, FIND_HEAD, FIND_PATH_CAP,FIND_SKIP_DIRS, FIND_TITLE_CAP, SESSION_ENV } from './history-constants.mts';
import { around, best, fold, holds, ranked, terms } from './history-find-match.mts';
import type { Hit } from './history-find-match.mts';
import { git, readNewRows } from './history-reads.mts';
import { turnsAfter } from './history-turns.mts';
import type { HistoryEntry, Turn } from './history-types.mts';
import { LIST_NAME, parseSensitivePaths, pathState } from './layout-sensitive.mts';
import type { SensitiveLists } from './layout-sensitive.mts';
import { SECRET_NAME_RE } from './plan-status-constants.mts';

interface Owner { root: string, docs: string }
interface Scope { real: string, lists: { base: string, lists: SensitiveLists }[], unreadable: boolean }

const posix = (file: string): string => file.split(path.sep).join('/');
const real = (file: string): string | null => { try { return fs.realpathSync.native(file); } catch { return null; } };
const inside = (file: string, base: string): boolean => {
  const rel = path.relative(base, file);
  return rel !== '' && rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel);
};
// Masked text on its way out: on one line, with no control or formatting character and no column sign of its own.
const formatted = (text: string, cap: number): string => text.replace(/\s+/g, ' ').replace(INVISIBLE_RE, '').replace(/\|/g, '/').trim().slice(0, cap);
const shown = (text: unknown, cap: number): string => formatted(scrub(text), cap);
type Masks = { text: (value: unknown) => string, turn: (value: unknown) => string };
const day = (time: number): string => (time > 0 ? new Date(time).toISOString().slice(0, 10) : '-');

// The project and its workspace members, each with its own docs root.
async function owners(root: string): Promise<Owner[]> {
  const out: Owner[] = [{ root, docs: path.resolve(root, docsRootEnv()) }];
  try {
    const { memberRoots } = await import('./docs-files.mts');
    const lay = layout;
    if (lay) for (const member of await memberRoots(root)) out.push({ root: member.root, docs: lay.docsRootOf(member.root) });
  } catch { /* no members read: the project alone */ }
  return out;
}

// A list that is there and cannot be read leaves every file out: what it names is unknown.
function scopeOf(root: string, all: Owner[]): Scope {
  const scope: Scope = { real: real(root) || root, lists: [], unreadable: false };
  for (const owner of all) {
    const file = path.join(owner.root, layout ? layout.dataRoot() : '.alfred', LIST_NAME);
    try {
      const stat = fs.statSync(file);
      if (!stat.isFile() || stat.size > FIND_FILE_MAX) throw new Error('not a list');
      scope.lists.push({ base: real(owner.root) || owner.root, lists: parseSensitivePaths(fs.readFileSync(file, 'utf8')) });
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== 'ENOENT' && code !== 'ENOTDIR') scope.unreadable = true;
    }
  }
  return scope;
}

const listed = (file: string, scope: Scope): boolean => scope.lists.some(({ base, lists }) => inside(file, base) && pathState(posix(path.relative(base, file)), lists) === 'listed');

function walk(dir: string, out: string[]): void {
  let entries: fs.Dirent[];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) { if (!FIND_SKIP_DIRS.has(entry.name)) walk(file, out); }
    else if (/\.md$/i.test(entry.name)) out.push(file);
  }
}

// The Markdown paths to read, spelled from the project. A docs root that is not inside the project (or is the project itself)
// is not walked: the walk reads what git ignores, and that is allowed under a docs root alone.
function markdown(root: string, all: Owner[], scope: Scope): string[] {
  const found: string[] = [];
  for (const owner of all) {
    for (const dir of [owner.docs, path.join(owner.root, layout ? layout.dataRoot() : '.alfred', 'plans')]) {
      const at = real(dir);
      if (at && inside(at, scope.real)) walk(dir, found);
    }
  }
  for (const name of git(root, ['ls-files', '-z', '--cached', '--', ':(icase)*.md']).split('\0')) if (name) found.push(path.resolve(root, name));
  return found;
}

// The memory folders the stack's reader names as this project's, and each member's. A setting that names the home, or a
// folder that holds it or the project, is no memory folder: nothing outside one is read.
function memoryFolders(all: Owner[], scope: Scope): string[] {
  const lay = layout;
  if (!lay || typeof lay.memoryDirsOf !== 'function') return [];
  const home = real(os.homedir()) || os.homedir();
  const out = new Set<string>();
  for (const owner of all) {
    let named: string[] = [];
    try { named = lay.memoryDirsOf(owner.root); } catch { continue; }
    for (const dir of named) {
      const at = real(dir);
      if (at && ![home, scope.real].some((held) => held === at || inside(held, at))) out.add(at);
    }
  }
  return [...out];
}

// A file's text and time, or null where it is not to be read: its real path stays inside `base`. `dirs` keeps each folder's
// real path for the run.
function read(file: string, base: string, scope: Scope, dirs: Map<string, string | null>): { at: string, text: string, time: number } | null {
  try {
    const parent = path.dirname(file);
    let dir = dirs.get(parent);
    if (dir === undefined) { dir = real(parent); dirs.set(parent, dir); }
    if (!dir) return null;
    let at: string | null = path.join(dir, path.basename(file));
    if (fs.lstatSync(at).isSymbolicLink()) at = real(at);
    if (!at || !inside(at, base) || !/\.md$/i.test(at) || SECRET_NAME_RE.test(posix(at))) return null;
    if (listed(at, scope) || listed(path.join(dir, path.basename(file)), scope)) return null;
    const stat = fs.statSync(at);
    if (!stat.isFile() || stat.size > FIND_FILE_MAX) return null;
    return { at, text: fs.readFileSync(at, 'utf8'), time: stat.mtimeMs };
  } catch { return null; }
}

// The headings of a Markdown text outside its code fences, and the title: the frontmatter's, else the first heading.
function headingsOf(text: string): { title: string, headings: string[] } {
  const headings: string[] = [];
  const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const named = front ? /^title:[ \t]*(.+)$/m.exec(front[1] ?? '') : null;
  let fence = false;
  for (const line of text.slice(front ? front[0].length : 0).split('\n')) {
    if (/^\s*(```|~~~)/.test(line)) { fence = !fence; continue; }
    const heading = fence ? null : /^ {0,3}#{1,6}[ \t]+(.*\S)/.exec(line);
    if (heading) headings.push((heading[1] ?? '').trim());
  }
  const title = named ? (named[1] ?? '').trim().replace(/^['"]|['"]$/g, '') : headings[0] ?? '';
  if (named) headings.unshift(title);
  return { title, headings };
}

// `outside` marks a file of a memory folder: it is named by its whole path. The saved text is ranked as it is, and masked whole
// for a row that is printed.
function fileHit(root: string, file: string, scope: Scope, dirs: Map<string, string | null>, wanted: string[], done: Set<string>, mask: Masks, outside = ''): Hit | null {
  const got = read(file, outside || scope.real, scope, dirs);
  if (!got || done.has(got.at)) return null;
  done.add(got.at);
  const name = posix(outside ? file : path.relative(root, file));
  const body = fold(got.text);
  const named = fold(name);
  const words = wanted.filter((term) => holds(body, term) || holds(named, term));
  if (!words.length) return null;
  const top = best(headingsOf(got.text).headings, wanted);
  return {
    name,
    shown: () => {
      const { title, headings } = headingsOf(mask.text(got.text));
      return formatted(best(headings, wanted).label || title || path.basename(file), FIND_TITLE_CAP);
    },
    words: words.length,
    titled: Math.max(top.count, best([name], wanted).count),
    time: got.time,
  };
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : []);

// The turns of a record. The running session's newest turn is the one under way, so it is left out: the rows its transcript
// gained since the last pass tell whether a later prompt was typed, and where none can be read the newest one goes anyway.
// A prompt queued while a turn ran is a part of it, so both go.
function turnsOf(entry: HistoryEntry, running: boolean): Turn[] {
  const kept = (Array.isArray(entry.turns) ? entry.turns : []).filter((t): t is Turn => !!t && typeof t === 'object');
  if (!running) return kept;
  let all = kept;
  // The new rows are taken as they are: a turn is masked when its row is printed.
  try { all = turnsAfter(kept, readNewRows(String(entry.transcript || ''), Number(entry.offset) || 0).rows, (text) => String(text)); } catch { /* what was saved */ }
  let end = all.length;
  while (end && all[end - 1]?.queued) end--;
  return all.slice(0, Math.max(0, end - 1));
}

// One saved text of a record: as it is, and as it is printed - masked whole, under the rule of the place it stands in.
type Segment = { text: string, printed: () => string };
const lines = (text: string): string[] => text.split('\n').filter(Boolean);

// A session record's own texts: its ruled questions, commit subjects, plan, changed files and what its chat said.
function recordHit(file: string, scope: Scope, root: string, wanted: string[], mask: Masks): Hit | null {
  let entry: Record<string, unknown>;
  try {
    const at = real(file);
    if (!at || !inside(at, scope.real)) return null;
    const stat = fs.statSync(at);
    if (!stat.isFile() || stat.size > FIND_FILE_MAX) return null;
    entry = JSON.parse(fs.readFileSync(at, 'utf8'));
    if (!entry || typeof entry !== 'object') return null;
  } catch { return null; }
  const rulings = (Array.isArray(entry.rulings) ? entry.rulings : []).filter((r) => r && typeof r === 'object');
  const dirty = entry.dirty && typeof entry.dirty === 'object' ? strings((entry.dirty as { files?: unknown }).files) : [];
  const paths = [...strings([entry.plan]), ...dirty].filter((p) => !SECRET_NAME_RE.test(posix(p)) && !listed(path.resolve(scope.real, p), scope));
  const running = path.basename(file, '.json') === String(process.env[SESSION_ENV] || '').replace(/[^\w.-]/g, '_');
  const plain = (text: string): Segment => ({ text, printed: () => mask.text(text) });
  const segments: Segment[] = [
    ...rulings.map((r) => ({ text: `${r.question} -> ${r.answer}`, printed: () => `${mask.text(r.question)} -> ${maskedAnswer(r.answer)}` })),
    ...[...strings(entry.commits), ...paths].map(plain),
    ...turnsOf(entry as unknown as HistoryEntry, running).flatMap((t) => [t.said || '', t.asked || ''].map((text) => ({ text, printed: () => mask.turn(text) }))),
  ];
  const found = new Set<string>();
  let top = { count: 0, at: null as Segment | null };
  for (const segment of segments) {
    const folded = fold(segment.text.replace(INVISIBLE_RE, ''));
    const here = wanted.filter((term) => holds(folded, term));
    here.forEach((term) => found.add(term));
    if (here.length <= top.count) continue;
    const { count } = best(lines(segment.text.replace(INVISIBLE_RE, '')), wanted);
    if (count > top.count) top = { count, at: segment };
  }
  if (!top.at) return null;
  const { printed } = top.at;
  return {
    name: `session ${path.basename(file, '.json')}`,
    // A line the mask took leaves the text's first one, which says so.
    shown: () => {
      const masks = lines(printed());
      return formatted(around(best(masks, wanted).label || masks[0] || '', wanted, FIND_TITLE_CAP), FIND_TITLE_CAP);
    },
    words: found.size,
    titled: top.count,
    time: Date.parse(String(entry.updatedAt || '')) || 0,
  };
}

function recordFiles(all: Owner[]): string[] {
  const out = new Map<string, string>();
  for (const owner of all) {
    // A session's record counts once per project: the new home before the legacy one.
    for (const dir of [historyDir(owner.root), legacyHistoryDir(owner.root)]) {
      let files: string[] = [];
      try { files = fs.readdirSync(dir); } catch { continue; }
      for (const f of files) if (f.endsWith('.json') && !out.has(`${owner.root}\0${f}`)) out.set(`${owner.root}\0${f}`, path.join(dir, f));
    }
  }
  return [...new Set(out.values())];
}

// The rows to print, the best first; one line when nothing matched.
export async function find(root: string, words: string[], mask: Masks = { text: masked, turn: maskedTurn }): Promise<string[]> {
  const none = `nothing saved on: ${shown(words.join(' '), FIND_PATH_CAP)}`;
  const wanted = terms(words);
  if (!wanted.length) return [none];
  const all = await owners(root);
  const scope = scopeOf(root, all);
  const dirs = new Map<string, string | null>();
  const done = new Set<string>();
  const hits: Hit[] = [];
  if (!scope.unreadable) {
    for (const file of markdown(root, all, scope)) {
      const hit = fileHit(root, file, scope, dirs, wanted, done, mask);
      if (hit) hits.push(hit);
    }
    for (const folder of memoryFolders(all, scope)) {
      const files: string[] = [];
      walk(folder, files);
      for (const file of files) {
        const hit = fileHit(root, file, scope, dirs, wanted, done, mask, folder);
        if (hit) hits.push(hit);
      }
    }
  }
  for (const file of recordFiles(all)) {
    const hit = recordHit(file, scope, root, wanted, mask);
    if (hit) hits.push(hit);
  }
  const rows = ranked(hits).map((hit) => `${shown(hit.name, FIND_PATH_CAP)} | ${hit.shown()} | ${day(hit.time)}`);
  const note = scope.unreadable ? [`note: ${LIST_NAME} cannot be read - no file was searched, records only`] : [];
  return [...(rows.length ? [FIND_HEAD, ...rows] : [none]), ...note];
}
