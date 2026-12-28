// guard-secret-value-named.mts - the credential files a command names in a word that does not lead to them, and the one
// walk of the project that looks for them. No program is started and no file is read.
import fs from 'node:fs';
import pathMod from 'node:path';
import type { NamedFiles, Unled, Wanted } from './guard-secret-value-types.mts';
import { commandNames } from './guard-secret-value-collect.mts';
import { candidatePaths, expandBraces, globToRe } from './guard-secret-value-paths.mts';
import { credentialByName } from './guard-secret-value-text.mts';

const WALK_DIRS = 30000;  // folders the project walk lists
const NAMED_FILES = 200;  // files it reads for one command, of each kind of name
const NAME_MAX = 255;     // characters a file or folder name has at most
const WALK_SKIP: ReadonlySet<string> = new Set(['.git', 'node_modules']);
// a program or option that goes and finds the files itself, so a bare name says nothing about the folder
const FINDERS = /^(?:find|gfind|fd|fdfind|xargs|rg|ag|locate|tar|bsdtar|unzip|gci|get-childitem|--include)$/i;
// a command of these alone prints names, never what a file holds
const LISTERS = /^(?:ls|dir)$/i;
const GIT_LISTS = /^(?:add|status|ls-files)$/;
const GIT_SHOWS = /^(?:-[A-Za-z]*[epiv][A-Za-z]*|--patch|--interactive|--edit|--verbose)$/;
const SUBSTITUTED = /\$\(|`|<\(/;
// the programs that print what a file holds, and those that run another program over what they are given
const PRINTERS = /^(?:cat|head|tail|less|sed|awk|grep|rg|tar|unzip|get-content|gc|type)$/i;
const RUNNERS = /^(?:find|gfind|fd|fdfind|xargs|env|gci|get-childitem)$/i;
const EXPANDED = /[$`]/;
const VARIABLE = /\$\{?\w+\}?|%\w+%/g;
const GLOB = /[*?[]/;
// what a glob has to be able to match before the project is searched for it
const SAMPLE_NAMES: readonly string[] = Object.freeze(['.env', '.env.local', '.env.production', '.npmrc', '.netrc', '.pgpass', '.pypirc', '.git-credentials', '.vault-token', '.htpasswd', '.secrets',
  '.sensitive-data', 'credentials', 'credentials.json', 'client_secret.json', 'service-account.json', 'id_rsa', 'id_ed25519', 'server.pem', 'server.key', 'server.ppk', 'server.p12', 'server.pfx', 'server.kdbx']);
const KEY_ENDING = /(?:\.(?:env|pem|key|ppk|p12|pfx|jks|jceks|bks|keystore|kdbx)|^\.env[^/]*)$/i;

// What of a word still names a credential file when the folder before it is unknown: the segments after the last one
// that is empty, a variable, `.` or `..`
export function wantedName(word: string): Wanted | null {
  const parts = word.replace(/\\/g, '/').split('/');
  let from = 0;
  parts.forEach((part, i) => { if (part === '' || part === '.' || part === '..' || /[$`%~]/.test(part)) from = i + 1; });
  const tail = parts.slice(from).join('/');
  const glob = tail.search(/[*?[{]/);
  const name = glob < 0 ? tail : tail.slice(0, glob).replace(/\.$/, '');
  return name && credentialByName(name) ? { name, open: glob >= 0 } : null;
}

// Whether a file of the project is one a wanted name can mean
function meansFile(file: string, { name, open }: Wanted): boolean {
  const at = `/${file.split(pathMod.sep).join('/')}`;
  // a blank before the name too: a folder named with one is split into two words
  const tail = (end: string, whole: string) => whole.endsWith(`/${end}`) || whole.endsWith(` ${end}`);
  if (!open) return tail(name, at);
  const cut = name.lastIndexOf('/') + 1;
  const base = at.lastIndexOf('/') + 1;
  return (cut === 0 || tail(name.slice(0, cut), at.slice(0, base))) && at.slice(base).startsWith(name.slice(cut)) && credentialByName(file);
}

// As wantedName, with a glob in any segment and a variable or a brace in the last one standing for any text. The
// backslashes an escaped quote leaves at the end are no part of the name, and letter case does not tell two names apart.
function unledName(word: string): Unled | null {
  const parts = word.replace(/(?<!\\)\\+$/, '').replace(/\\/g, '/').split('/');
  parts.push((parts.pop() as string).replace(VARIABLE, '*').replace(/[{}]/g, '*'));
  let from = 0;
  parts.forEach((part, i) => { if (part === '' || part === '.' || part === '..' || /[$`%~{}]/.test(part)) from = i + 1; });
  const tail = parts.slice(from);
  const name = tail[tail.length - 1];
  // no file has a longer name, and a longer word costs the patterns below more than it can find
  if (name === undefined || tail.some((part) => part.length > NAME_MAX)) return null;
  const key = tail.join('/');
  let res: RegExp[];
  try { res = tail.map((part) => new RegExp(globToRe(part).source, 'i')); } catch { return null; }
  if (!GLOB.test(name)) return credentialByName(key) ? { key, glob: GLOB.test(key), parts: res } : null;
  // `*` and `*.*` name no file: a glob says something where it has a letter or asks for the dot files
  const says = /[A-Za-z0-9]/.test(name.replace(/\[[^\]]*\]/g, '')) || name.startsWith('.');
  const last = res[res.length - 1] as RegExp;
  return says && (KEY_ENDING.test(name) || SAMPLE_NAMES.some((s) => last.test(s))) ? { key, glob: true, parts: res } : null;
}

type Step = { name: string, argv: string[] };

const gitVerb = (argv: string[]): string => {
  let i = 0;
  while (i < argv.length && (argv[i] as string).startsWith('-')) i += argv[i] === '-C' || argv[i] === '-c' ? 2 : 1;
  return argv[i] ?? '';
};

// Whether every step of the command only lists names: nothing a file holds is printed
export const onlyLists = (steps: Step[], command: string): boolean => steps.length > 0 && !SUBSTITUTED.test(command)
  && steps.every((s) => LISTERS.test(s.name) || (s.name === 'git' && GIT_LISTS.test(gitVerb(s.argv)) && !s.argv.some((a) => GIT_SHOWS.test(a))));

// The words of the steps that print a file: a printer's own, and those of a finder where a printer is run over them
export function printedWords(steps: Step[]): string[] {
  const prints = (s: Step) => PRINTERS.test(s.name) || (s.name === 'git' && s.argv.includes('show'));
  const run = steps.some((s) => prints(s) || (RUNNERS.test(s.name) && s.argv.some((a) => PRINTERS.test(a))));
  return steps.flatMap((s) => (prints(s) || (run && RUNNERS.test(s.name)) ? s.argv : []));
}

// Whether a file is one a name can mean
export const meansUnled = (file: string, name: Unled): boolean => meansSegments(file.split(pathMod.sep), name);

// The keys of the names the words give
export const keysOf = (words: string[]): Set<string> => new Set(words.flatMap(expandBraces).flatMap((w) => unledName(w)?.key ?? []));

const meansSegments = (segments: string[], { parts }: Unled): boolean => {
  const skip = segments.length - parts.length;
  return skip >= 0 && parts.every((re, i) => {
    const at = segments[skip + i] as string;
    // a blank before the first segment too, as meansFile
    return re.test(at) || (i === 0 && re.test(at.slice(at.lastIndexOf(' ') + 1)));
  });
};

const isDir = (d: string) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };

// The names among `words` that the walk has to look for. A word that leads to a file that is read (`led`) is left alone,
// unless it is a glob, or a bare name in a command that can give it another folder: one holding a variable, a finder, or
// a word that is a folder the command does not merely move to (`moved`). `onlyElsewhere`: a bare name is looked for in
// such a command alone, so a command that merely names a file that is not there is not refused for one deeper down, and
// a variable elsewhere in it does not count: a `cd` it cannot follow leaves the answer of such a call where it was. It
// takes a glob only where its ending or its leading dot says a credential file, and a bare one only beside such a finder
// or folder, since the shell expands it where it stands.
export function unledNames(words: string[], command: string, bases: string[], moved: ReadonlySet<string>, led: (path: string) => boolean, onlyElsewhere: boolean = false): Unled[] {
  const out: Map<string, Unled> = new Map();
  let elsewhere: boolean | undefined;
  const namesFolder = () => (!onlyElsewhere && EXPANDED.test(command)) || commandNames(command).some((w) => FINDERS.test(w)
    || bases.some((b) => { const at = pathMod.resolve(b, w); return !moved.has(at) && isDir(at); }));
  for (const word of new Set(words.flatMap(expandBraces))) {
    const name = unledName(word);
    if (!name) continue;
    if (onlyElsewhere && name.glob) {
      const last = name.key.slice(name.key.lastIndexOf('/') + 1);
      if (!KEY_ENDING.test(last) && !last.startsWith('.')) continue;
    }
    // every path of the word is read, the ones after the first that leads somewhere too
    const found = candidatePaths(word).map(led).includes(true);
    const bare = !name.glob && !/[\\/]/.test(word);
    if (onlyElsewhere && !/[\\/]/.test(word) && (bare || GLOB.test(word))) { if (elsewhere ??= namesFolder()) out.set(name.key, name); continue; }
    if (!found || name.glob || (bare && (elsewhere ??= namesFolder()))) out.set(name.key, name);
  }
  return [...out.values()];
}

// Whether the command could enter a folder: one it cannot holds nothing it prints
const entered = (dir: string) => { try { fs.accessSync(dir, fs.constants.X_OK); return true; } catch { return false; } };

// The files under the project's root of the names a lost cd leaves (`wanted`) and of the names no word leads to
// (`unled`). For the first, more than is read, or a folder that can be entered and not listed, is no answer. For the
// second the walk gives what it read and says it is partial; `late` ends it where nothing else waits for it.
export function filesNamed(project: string, wanted: Wanted[], unled: Unled[], late: () => boolean): NamedFiles {
  const lost: string[] = [];
  const other: string[] = [];
  let partial = false;
  const stop = (timedOut: boolean = false): NamedFiles => ({ lost: wanted.length ? null : lost, unled: other, partial: true, timedOut });
  const dirs = wanted.length || unled.length ? [project] : [];
  for (let i = 0; i < dirs.length; i++) {
    if (i >= WALK_DIRS) return stop();
    if (!wanted.length && late()) return stop(true);
    const dir = dirs[i] as string;
    let entries: fs.Dirent[];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) {
      if (/^(?:ENOENT|ENOTDIR)$/.test(String((e as { code?: unknown }).code)) || !entered(dir)) continue;
      if (wanted.length) return stop();
      partial = true;
      continue;
    }
    for (const entry of entries) {
      const at = pathMod.join(dir, entry.name);
      if (entry.isDirectory()) { if (!WALK_SKIP.has(entry.name)) dirs.push(at); continue; }
      if (wanted.some((w) => meansFile(at, w))) { if (lost.push(at) > NAMED_FILES) return { lost: null, unled: other, partial: true, timedOut: false }; continue; }
      if (!unled.length || !credentialByName(at)) continue;
      const segments = at.split(pathMod.sep);
      if (!unled.some((u) => meansSegments(segments, u))) continue;
      if (other.length < NAMED_FILES) other.push(at); else partial = true;
    }
  }
  return { lost, unled: other, partial, timedOut: false };
}
