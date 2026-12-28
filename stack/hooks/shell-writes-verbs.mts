// shell-writes-verbs.mts - the other write verbs' destinations (tarPlan, copyPlan, unzipPlan, patchDestinations, ...).
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.
import type { CopyPlan, FlagValue, GitCall, TarPlan, UnzipPlan } from './shell-writes-types.mts';
import { present, PS_VALUE_PARAMS } from './shell-writes-constants.mts';
import { CLONE_VALUE, COPY_SHORT_LONG, COPY_VALUE_LONG, TAR_ABSOLUTE_LONG, TAR_EDIT_LONG, TAR_SHORT_LONG, COPY_VALUE_SHORT, CURL_FLAGS, GH_CLONE_VALUE, INIT_VALUE, LONG_WHOLE, NO_VALUES, PATCH_VALUE, RESTORE_VALUE, SORT_FLAGS, TAR_MODE_LONG, TAR_MODES, TAR_VALUE_LONG, TAR_VERBS, WGET_FLAGS, ZIP_OUT, ZIP_VALUE } from './shell-writes-verbs-constants.mts';

// ---- the other write verbs' destinations (audit 2026-10-30 HK-14) --------------------------------------------------
// `curl -o`, `wget -O`, `tar -C` / `tar cf`, `unzip -d`, `dd of=`, `patch <file>`, `ditto <src> <dst>`, `zip <archive>`, `7z a <archive>`,
// `gh repo clone <repo> <dir>`, and `git init` / `git clone` / `git archive -o` / `git apply --directory` wrote into a sibling
// folder unjudged. Each verb's own option grammar names its destination; `-` (stdout) and a remote-named download (`curl -O`,
// `wget` with no `-O`) name none.
function flagValue(argv: string[], i: number, letter: string, flags: string): FlagValue | null {
  // a cluster of value-less flags ending in `letter` takes the next word; one with text after `letter` holds it
  const a = argv[i] as string;
  if (a.length < 2 || a[0] !== '-' || a[1] === '-') return null;
  const k = a.indexOf(letter, 1);
  if (k < 0 || ![...a.slice(1, k)].every((ch) => flags.includes(ch))) return null;
  return k === a.length - 1 ? { value: argv[i + 1], skip: 1 } : { value: a.slice(k + 1), skip: 0 };
}
// The option a word writes: a name of `names` whole, or one of `shortable` by its first letters, which sort, tar, wget, GNU cp, patch
// and git take as the whole one (`--outp=x`); '' for none. A whole option of its own is no shortened one, and where two names fit, the
// first of the list counts: the program refuses such a word.
export function longName(word: string, names: readonly string[], shortable: readonly string[] = names): string {
  const head = word.replace(/=[\s\S]*$/, '');
  if (names.includes(head)) return head;
  if (!/^--[A-Za-z]/.test(head) || LONG_WHOLE.has(head)) return '';
  return shortable.find((name) => name.startsWith(head)) ?? '';
}
function longValue(argv: string[], i: number, names: string[], shortable: readonly string[] = names): FlagValue | null {
  const a = argv[i] as string;
  const name = longName(a, names, shortable);
  if (!name) return null;
  const at = a.indexOf('=');
  return at < 0 ? { value: argv[i + 1], skip: 1, name } : { value: a.slice(at + 1), skip: 0, name };
}
// The operands of a call: its words up to `--`, past each flag and the value a flag of `values` takes.
function operandsOf(argv: string[], values: ReadonlySet<string>): string[] {
  const end = argv.indexOf('--');
  return (end < 0 ? argv : argv.slice(0, end)).filter((a, i, words) => a && (a === '-' || !a.startsWith('-')) && !values.has(words[i - 1] ?? ''));
}
export function verbDestinations(verb: string, argv: string[]): string[] {
  const out = [];
  const take = (v: string | undefined): void => { if (v && v !== '-') out.push(v); };
  const walk = (fn: (i: number) => FlagValue | null): void => { for (let i = 0; i < argv.length; i++) { const r = fn(i); if (r) { take(r.value); i += r.skip; } } };
  if (verb === 'curl') {
    // curl refuses a shortened option, so only the whole name counts
    walk((i) => longValue(argv, i, ['--output', '--output-dir', '--dump-header', '--cookie-jar'], []) || flagValue(argv, i, 'o', CURL_FLAGS) || flagValue(argv, i, 'D', CURL_FLAGS) || flagValue(argv, i, 'c', CURL_FLAGS));
  } else if (verb === 'wget') {
    walk((i) => longValue(argv, i, ['--output-document', '--directory-prefix', '--output-file', '--append-output'])
      || flagValue(argv, i, 'O', WGET_FLAGS) || flagValue(argv, i, 'P', WGET_FLAGS) || flagValue(argv, i, 'o', WGET_FLAGS) || flagValue(argv, i, 'a', WGET_FLAGS));
  } else if (verb === 'unzip') {
    walk((i) => (argv[i] === '-d' ? { value: argv[i + 1], skip: 1 } : /^-d./.test(argv[i] as string) ? { value: (argv[i] as string).slice(2), skip: 0 } : null));
  } else if (verb === 'dd') {
    for (const a of argv) if (a.startsWith('of=')) take(a.slice(3));
  } else if (TAR_VERBS.has(verb)) {
    for (const dest of tarDestinations(argv)) out.push(dest);
  } else if (verb === 'patch') {
    for (const dest of patchDestinations(argv)) out.push(dest);
  } else if (verb === 'sort') {
    // `-o <file>`, alone or ending a cluster of sort's own flags (`-uo`)
    walk((i) => longValue(argv, i, ['--output']) || flagValue(argv, i, 'o', SORT_FLAGS));
  } else if (verb === 'ditto') {
    const operands = operandsOf(argv, NO_VALUES);
    if (operands.length > 1) take(operands[operands.length - 1]);
  } else if (verb === 'zip') {
    // the archive is the first operand, unless an option names another file to write
    const to = argv.findIndex((a) => ZIP_OUT.has(a));
    take(to < 0 ? operandsOf(argv, ZIP_VALUE)[0] : argv[to + 1]);
  } else if (verb === '7z') {
    const operands = operandsOf(argv, NO_VALUES);
    if (operands[0] === 'a') take(operands[1]);
  } else if (verb === 'rsync') {
    // files and folders rsync writes beside the destination, which copyPlan reads
    walk((i) => longValue(argv, i, ['--write-batch', '--only-write-batch', '--log-file', '--backup-dir', '--partial-dir', '--temp-dir']));
  } else if (verb === 'gh' && argv[0] === 'repo' && argv[1] === 'clone') {
    take(operandsOf(argv.slice(2), GH_CLONE_VALUE)[1]);
  }
  return out;
}
// tar: an extract writes under `-C <dir>`; a create, append or update writes its archive (`-f <file>`, or the word an
// old-style cluster's `f` takes: `tar czf out.tgz src`). A listing writes nothing.
function tarDestinations(argv: string[]): string[] {
  const { mode, archive, dirs } = tarPlan(argv);
  const out: string[] = [];
  if (mode === 'x') for (const dir of dirs) if (dir) out.push(dir);
  if ('cru'.includes(mode) && mode && archive && archive !== '-') out.push(archive);
  return out;
}
// One tar call's grammar: { mode ('x', 'c', 'r', 'u', 't' or ''), archive (null when it reads stdin or a tape), dirs (each
// `-C`), strip (`--strip-components`), renamed (`--transform` / `--xform` / bsdtar's `-s` - names the reader cannot
// follow), absolute (`-P` / `--absolute-names`) }. GNU tar opens the archive where the shell stands, before any `-C`.
export function tarPlan(argv: string[]): TarPlan {
  let mode = '';
  let archive = null;
  const dirs: (string | undefined)[] = [];
  // tar enters each folder from the one before it, so a relative one after the first counts joined too
  let under = '';
  const enter = (dir: string | undefined): void => {
    dirs.push(dir);
    if (!dir) return;
    const from = under && !/^(?:[~$/\\]|[A-Za-z]:)/.test(dir) ? `${under}/${dir}` : dir;
    if (from !== dir) dirs.push(from);
    under = from;
  };
  let strip = 0;
  let renamed = false;
  let absolute = false;
  // a word that rewrites the archive counts only where no other word names a mode, so it never takes an extract away
  let edits = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (/^--(?:list|diff|compare)$/.test(a)) { mode = a === '--list' ? 't' : mode; continue; }
    const word = a.includes('=') ? '' : longName(a, TAR_MODE_LONG);
    if (word) { mode = TAR_MODES[word] as string; continue; }
    if (!a.includes('=') && longName(a, TAR_EDIT_LONG)) { edits = true; continue; }
    if (!a.includes('=') && longName(a, TAR_ABSOLUTE_LONG)) { absolute = true; continue; }
    // only a few names count shortened: bsdtar reads `--check` and `--mod` as flags, where a GNU option of those letters takes a word
    const lv = longValue(argv, i, TAR_VALUE_LONG, TAR_SHORT_LONG);
    if (lv) {
      const opt = lv.name;
      if (opt === '--directory' || opt === '--cd') enter(lv.value);
      else if (opt === '--file') archive = lv.value;
      else if (opt === '--strip-components') strip = /^\d+$/.test(String(lv.value)) ? Number(lv.value) : -1;
      else if (opt === '--transform' || opt === '--xform') renamed = true;
      i += lv.skip;
      continue;
    }
    if (a.startsWith('--')) continue;
    // the first word may be an old-style cluster with no dash (`xzf`, `czf`)
    const cluster = a.startsWith('-') ? a.slice(1) : (i === 0 && /^[A-Za-z]+$/.test(a) ? a : null);
    if (cluster === null) continue;
    for (let k = 0; k < cluster.length; k++) {
      const ch = cluster[k] as string;
      if ('xcrutd'.includes(ch) && !mode) mode = ch === 'd' ? 't' : ch;
      if (ch === 'P') absolute = true;
      if (ch === 'A') edits = true;
      if (ch === 'f' || ch === 'C' || ch === 's') {
        const rest = cluster.slice(k + 1);
        const v = a.startsWith('-') && rest ? rest : argv[++i];
        if (ch === 'f') archive = v; else if (ch === 'C') enter(v); else renamed = true;
        break;
      }
    }
  }
  if (!mode && edits) mode = 'u';
  return { mode, archive: archive && archive !== '-' ? archive : null, dirs: dirs.filter(present), strip, renamed, absolute };
}
// unzip [opts] <archive> [members] [-x excluded] [-d dir]: { archive, dir, junk (`-j`: every entry lands by its last name),
// extracts (false for a listing, a test or a print to stdout) }.
export function unzipPlan(argv: string[]): UnzipPlan {
  let archive = null;
  let dir = null;
  let junk = false;
  let extracts = true;
  let excluding = false;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '-d') { dir = argv[++i] || null; excluding = false; continue; }
    if (/^-d./.test(a)) { dir = a.slice(2); continue; }
    if (a === '-x') { excluding = true; continue; }
    if (a === '-P') { i++; continue; }
    if (a.startsWith('-') && a.length > 1) {
      excluding = false;
      if (/[lvtzZpc]/.test(a.slice(1))) extracts = false;
      if (a.slice(1).includes('j')) junk = true;
      continue;
    }
    if (excluding) continue;
    if (archive === null) archive = a;
  }
  return { archive, dir, junk, extracts };
}
// An extract with no destination of its own writes into the working folder.
export function extractsHere(verb: string, argv: string[]): boolean {
  if (TAR_VERBS.has(verb)) { const t = tarPlan(argv); return t.mode === 'x' && !t.dirs.length; }
  if (verb === 'unzip') { const z = unzipPlan(argv); return z.extracts && !z.dir && Boolean(z.archive); }
  return false;
}
// One copy, move, link or install call's grammar (GNU and BSD): { sources, dest, intoDir (`-t` named the folder),
// fileDest (`-T`: the destination is the file itself), recursive, parents (`--parents`, rsync's `-R`: the source's
// path as written is kept under the folder), symbolic (`ln -s`) }. A value option's word is never an operand.
export function copyPlan(verb: string, argv: string[]): CopyPlan {
  const operands = [];
  let tdir = null;
  let fileDest = false;
  let recursive = verb === 'mv';
  let parents = false;
  let symbolic = false;
  const valueShort = COPY_VALUE_SHORT[verb] || '';
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '--') { for (const item of argv.slice(i + 1)) operands.push(item); break; }
    if (a.startsWith('--')) {
      // `--strip` is a whole flag of install, not the first letters of --strip-program
      const short = a === '--strip' ? [] : COPY_SHORT_LONG[verb] ?? [];
      const name = longName(a, short) || a.replace(/=.*$/, '');
      const inline = a.includes('=') ? a.slice(a.indexOf('=') + 1) : null;
      if (name === '--target-directory') tdir = inline !== null ? inline : argv[++i];
      else if (name === '--no-target-directory') fileDest = true;
      else if (name === '--recursive' || name === '--archive') recursive = true;
      // `ln --relative` writes the link's text relative; only rsync's keeps the source's folders
      else if (name === '--parents' || (name === '--relative' && verb === 'rsync')) parents = true;
      else if (name === '--symbolic') symbolic = true;
      else if (inline === null && COPY_VALUE_LONG[verb]?.includes(name)) i++;
      continue;
    }
    if (a.length < 2 || a[0] !== '-') { operands.push(a); continue; }
    for (let k = 1; k < a.length; k++) {
      const ch = a[k] as string;
      if (ch === 't' && verb !== 'rsync') { tdir = k < a.length - 1 ? a.slice(k + 1) : argv[++i]; break; }
      if (valueShort.includes(ch)) { if (k === a.length - 1) i++; break; }
      if (ch === 'T' && verb !== 'rsync') fileDest = true;
      if ('rRa'.includes(ch) && (verb === 'cp' || verb === 'rsync')) { recursive = true; if (ch === 'R' && verb === 'rsync') parents = true; }
      if (ch === 's' && verb === 'ln') symbolic = true;
    }
  }
  if (tdir) return { sources: operands, dest: tdir, intoDir: true, fileDest: false, recursive, parents, symbolic };
  const dest = operands.length >= 2 ? operands.pop() : (verb === 'ln' && operands.length === 1 ? '.' : null);
  return { sources: operands, dest, intoDir: operands.length > 1, fileDest, recursive, parents, symbolic };
}
// PowerShell's Copy-Item / Move-Item: -Path / -LiteralPath (a comma list) or the first positional is the source,
// -Destination or the second positional the destination; -Recurse copies a folder's contents.
export function psCopyPlan(verb: unknown, words: string[]): CopyPlan {
  const sources = [];
  let dest = null;
  let recursive = /^m/.test(String(verb).toLowerCase());
  const positional = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w) continue;
    if (!w.startsWith('-')) { positional.push(w); continue; }
    const colon = w.indexOf(':');
    const name = (colon === -1 ? w.slice(1) : w.slice(1, colon)).toLowerCase();
    const value = colon === -1 ? null : w.slice(colon + 1);
    const take = () => (value !== null ? value : words[++i]);
    if (['path', 'literalpath', 'lp', 'pspath'].includes(name)) { for (const part of String(take() || '').split(',')) if (part) sources.push(part); }
    else if (name === 'destination') dest = take() || null;
    else if (name === 'recurse') recursive = true;
    else if (PS_VALUE_PARAMS.has(name) && value === null) i++;
  }
  if (!sources.length && positional.length) for (const part of String(positional.shift()).split(',')) if (part) sources.push(part);
  if (dest === null && positional.length) dest = positional.shift();
  return { sources, dest, intoDir: false, fileDest: false, recursive, parents: false, symbolic: false };
}
// patch [options] [originalfile [patchfile]]: the file it patches, `-o <out>`, `-r <rejects>`, and `-d <dir>`, where
// every file the patch names is written.
function patchDestinations(argv: string[]): string[] {
  const out: (string | undefined)[] = [];
  const positional = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    const lv = longValue(argv, i, ['--output', '--reject-file', '--directory', '--input', '--strip', '--fuzz', '--ifdef', '--prefix', '--basename-prefix', '--suffix', '--version-control', '--get']);
    if (lv) { if (/^--(?:output|reject-file|directory)$/.test(lv.name ?? '')) out.push(lv.value); i += lv.skip; continue; }
    if (a === '--') { for (const word of argv.slice(i + 1)) positional.push(word); break; }
    if (a.startsWith('--')) continue;
    if (a.length > 1 && a[0] === '-') {
      for (let k = 1; k < a.length; k++) {
        if (!PATCH_VALUE.includes(a[k] as string)) continue;
        const v = k === a.length - 1 ? argv[++i] : a.slice(k + 1);
        if ('ord'.includes(a[k] as string)) out.push(v);
        break;
      }
      continue;
    }
    positional.push(a);
  }
  if (positional[0]) out.push(positional[0]);
  return out.filter((v): v is string => Boolean(v) && v !== '-');
}
// git: `init <dir>` (and `--separate-git-dir`), `clone <repo> <dir>`, `apply --directory=<root>`, `archive -o <file>`.
// The paths a git call WRITES by name: `restore <paths>`, `checkout -- <paths>`, `rm <paths>` and the sources of `mv`, as the call's own words spell them (the caller joins them to the
// `-C` folder or the work tree). Left unread, so the call names none: `checkout` with no `--` (a branch switch or a path - a bare word cannot be
// told apart), a pathspec with magic (`:(top)x`, `:!x`) or one fed from a file, a `reset` of any form and a `restore --staged` with no
// `--worktree`. A reset with paths, `--soft` or `--mixed` and that restore write the index only and change no file (the user's ruling, final fix
// wave): counting them held the docs-session stop on `git reset HEAD src/a.cs` and asked the rule-store question on `git reset HEAD <rule>`.
// `reset --hard`, `--keep` and `--merge` rewrite the tree but name no path, so they pass unread too; so does a `GIT_WORK_TREE=` assignment before
// the call (no base).
export function gitPathWrites(call: GitCall): string[] {
  const argv = call.argv;
  // `rm` deletes the pathspecs it names (none with --cached, which leaves the files, nor a dry run, nor a list read from a file); `mv` takes every word but its last
  // away (the last is the destination, or the folder the others go into), and a dry run moves nothing
  if (call.sub === 'rm' || call.sub === 'mv') {
    if (argv.some((a) => a === '--cached' || a === '--dry-run' || a === '--pathspec-from-file' || a.startsWith('--pathspec-from-file=') || /^-[A-Za-z]*n[A-Za-z]*$/.test(a))) return [];
    const cutAt = argv.indexOf('--');
    const words = [...(cutAt >= 0 ? argv.slice(0, cutAt) : argv).filter((a) => !a.startsWith('-')), ...(cutAt >= 0 ? argv.slice(cutAt + 1) : [])].filter(Boolean);
    if (call.sub === 'mv') return words.length >= 2 ? words.slice(0, -1) : [];
    return words.filter((w) => !w.startsWith(':'));
  }
  if (call.sub !== 'restore' && call.sub !== 'checkout') return [];
  if (argv.some((a) => a === '--pathspec-from-file' || a.startsWith('--pathspec-from-file='))) return [];
  const cut = argv.indexOf('--');
  const flags = cut >= 0 ? argv.slice(0, cut) : argv;
  const after = cut >= 0 ? argv.slice(cut + 1) : [];
  const before: string[] = [];
  if (call.sub === 'restore') {
    // the index only: -S / --staged with no -W / --worktree (a short flag may sit in a cluster, `-SW`)
    // `-s` takes the revision: what follows it in a cluster is its value (`-sRELEASE`), never flags, and a cluster that ends on it (`-Ss`) takes the next word
    const own = (a: string): string => { const m = /^-([A-Za-z]+)$/.exec(a); const l = m ? (m[1] as string) : ''; const at = l.indexOf('s'); return at < 0 ? l : l.slice(0, at); };
    const staged = flags.some((a) => a === '--staged' || own(a).includes('S'));
    // git takes an unambiguous abbreviation of a long option, and `--w` is only --worktree here: any `--w...` prefix of it counts
    const tree = flags.some((a) => (a.length >= 3 && '--worktree'.startsWith(a)) || own(a).includes('W'));
    if (staged && !tree) return [];
    for (let i = 0; i < flags.length; i++) {
      const a = flags[i] as string;
      if (RESTORE_VALUE.has(a) || /^-[A-Za-rt-z]*s$/.test(a)) { i++; continue; }
      if (!a.startsWith('-')) before.push(a);
    }
  }
  return [...before, ...after].filter((w) => w && !w.startsWith(':'));
}
export function gitDestinations(call: GitCall): string[] {
  const out: (string | undefined)[] = [];
  const argv = call.argv;
  const positional = (values: Set<string>) => {
    const pos = [];
    for (let i = 0; i < argv.length; i++) {
      const a = argv[i] as string;
      if (a === '--') { for (const word of argv.slice(i + 1)) pos.push(word); break; }
      if (longName(a, ['--separate-git-dir'])) { const at = a.indexOf('='); out.push(at < 0 ? argv[++i] : a.slice(at + 1)); continue; }
      if (!a.includes('=') && (values.has(a) || longName(a, [...values]))) { i++; continue; }
      if (a.startsWith('-')) continue;
      pos.push(a);
    }
    return pos;
  };
  if (call.sub === 'init') { const p = positional(INIT_VALUE); if (p[0]) out.push(p[0]); }
  else if (call.sub === 'clone') { const p = positional(CLONE_VALUE); if (p[1]) out.push(p[1]); }
  else if (call.sub === 'apply') { for (let i = 0; i < argv.length; i++) { const lv = longValue(argv, i, ['--directory']); if (lv) { out.push(lv.value); i += lv.skip; } } }
  else if (call.sub === 'archive') { for (let i = 0; i < argv.length; i++) { const v = longValue(argv, i, ['--output']) || flagValue(argv, i, 'o', 'vl'); if (v) { out.push(v.value); i += v.skip; } } }
  return out.filter(present);
}
