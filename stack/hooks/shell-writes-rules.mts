// shell-writes-rules.mts - the write rules (writesOf, sedTargets, psOutTargets, ...) and the git-call finder (gitCallOf, gitCalls).
// A part of shell-writes.mts, which re-exports every name it exported; it loads once beside it. What the module is for: see its head.
import path from 'node:path';
import type { Cmd, CommandWord, GitCall, Parsed, PsRow, Redir, WritesOpts, WriteTarget } from './shell-writes-constants.mts';
import { blankComments, blankHeredocs, isVar, joinContinuations, SED_SCRIPT, SED_SCRIPT_ARG } from './shell-writes-quote.mts';
import { FOLDS_CASE, parseShell, type Tok } from './shell-writes-walk.mts';
import type { Cand } from './shell-writes-words.mts';
import { extractsHere, gitDestinations, gitPathWrites, verbDestinations } from './shell-writes-verbs.mts';

// ---- the write rules ---------------------------------------------------------------------------------------------
// Only WRITE-shaped commands are considered, and only the paths they actually write to. Read-shaped commands (cat,
// grep, ls, find, git log/diff/show) are not listed at all. Each rule reads the words of its own command, found as a
// command word (so `tee` or `install` as a grep pattern or a folder name is no write, 2.1.6 review m1).
// A relative path joined to its base folder. A variable base is joined as written, never through path.join: that would resolve a `..` against
// the variable's NAME (`$R` + `../.claude/x` gives `.claude/x`), and the guards expand the variable first and normalise after.
const joinBase = (base: string, rel: string): string => (isVar(base) ? `${base}/${rel}` : path.join(base, rel));
const GIT_READ_STASH = new Set<string | undefined>(['list', 'show']);
// Does a git subcommand with these arguments change the checkout? `stash list` / `stash show` and the listing forms of
// `tag` (bare, -l, -n) are reads - flagging them as writes blocked honest investigation of the other repo.
export function gitMutates(sub: string | null, argv: string[]): boolean {
  switch (sub) {
    case 'commit': case 'add': case 'checkout': case 'switch': case 'merge': case 'rebase': case 'reset': case 'revert': case 'restore':
    case 'push': case 'pull': case 'apply': case 'am': case 'cherry-pick': case 'clean': case 'rm': case 'mv':
      return true;
    case 'stash': return !GIT_READ_STASH.has(argv[0]);
    // a listing (`--contains <sha>`, `--points-at`, `--merged`, `-l`, `-n<N>`, a `--sort`) reads; a delete, or a new name, writes
    // (audit 2026-10-10, session 5e550036: `git tag --contains <sha>` blocked a read-only seat)
    case 'tag':
      if (argv.some((a) => /^(?:-d|--delete)$/.test(a))) return true;
      if (argv.some((a) => /^(?:-l|--list|-n\d*|--(?:no-)?contains(?:=.*)?|--points-at(?:=.*)?|--(?:no-)?merged(?:=.*)?|--sort(?:=.*)?|--column(?:=.*)?|--format(?:=.*)?|-v|--verify)$/.test(a))) return false;
      return argv.length > 0 && argv.some((a) => !a.startsWith('-'));
    case 'branch': return argv.length > 0 && /^-[dDm]/.test(argv[0] as string);
    default: return false;
  }
}
// Remove-Item's family deletes (the done gate counts it as a removal, like `rm`); the rest write.
const PS_REMOVE = new Set(['remove-item', 'ri', 'del', 'erase', 'rd']);
const PS_WRITE = new Set(['set-content', 'add-content', 'out-file', 'clear-content', 'new-item', 'ni', ...PS_REMOVE, 'move-item', 'mi', 'move',
  'copy-item', 'cpi', 'copy', 'rename-item', 'rni', 'ren']);
const PS_PATH_PARAMS = new Set(['path', 'literalpath', 'lp', 'pspath', 'filepath', 'destination']);
export const PS_VALUE_PARAMS = new Set(['value', 'encoding', 'itemtype', 'type', 'filter', 'include', 'exclude', 'stream', 'credential',
  'delimiter', 'width', 'inputobject', 'newname', 'name', 'target', 'erroraction', 'ea', 'warningaction', 'wa', 'informationaction',
  'ia', 'errorvariable', 'ev', 'warningvariable', 'wv', 'outvariable', 'ov', 'outbuffer', 'ob', 'pipelinevariable', 'pv']);
// The paths one PowerShell write names: every -Path-like value and every positional argument.
function psTargets(words: string[]): string[] {
  const out: string[] = [];
  // a comma list (`-Path a,b`) is an array of paths: each member is a target, and the word whole stays one too (a quoted name may hold a comma)
  const add = (v: string) => { out.push(v); if (v.includes(',')) out.push(...v.split(',').filter(Boolean)); };
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (!w) continue;
    if (!w.startsWith('-')) { add(w); continue; }
    const colon = w.indexOf(':');
    const name = (colon === -1 ? w.slice(1) : w.slice(1, colon)).toLowerCase();
    const inline = colon === -1 ? null : w.slice(colon + 1);
    if (PS_PATH_PARAMS.has(name)) {
      if (inline !== null) { if (inline) add(inline); } else if (i + 1 < words.length) { add(words[i + 1] as string); i += 1; }
    } else if (PS_VALUE_PARAMS.has(name) && inline === null) {
      i += 1; // the parameter's value is data
    }
    // anything else is a switch (-Force, -Recurse, -Append, -Confirm:$false) and names no path
  }
  return out;
}
// Move-Item and Rename-Item take their SOURCE away as `mv` does: the -Path-like value, else the first positional word (a destination or a new name is no source).
const PS_MOVE = new Set(['move-item', 'mi', 'move', 'rename-item', 'rni', 'ren']);
function psSource(words: string[]): string | undefined {  // the word as written; the caller splits a comma list
  let first: string | undefined;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i] as string;
    if (!w) continue;
    if (!w.startsWith('-')) { first ??= w; continue; }
    const colon = w.indexOf(':');
    const name = (colon === -1 ? w.slice(1) : w.slice(1, colon)).toLowerCase();
    const inline = colon === -1 ? null : w.slice(colon + 1);
    if (name === 'path' || name === 'literalpath' || name === 'lp' || name === 'pspath') return (inline !== null ? inline : words[i + 1]) || first;
    if (PS_PATH_PARAMS.has(name)) { if (inline === null) i += 1; }
    else if (PS_VALUE_PARAMS.has(name) && inline === null) i += 1;
  }
  return first;
}
// PowerShell's own twins of `tee`, `curl -o`, `unzip -d` and tar's created archive (hooks audit 2026-11-29
// B14-RG1: each passed every guard while its Bash twin was judged). Per cmdlet: `out`, the parameters and aliases
// naming what it writes; `values`, its other parameters that take a value; `at`, the position the written path
// takes when no parameter names it (-1: none), one lower for each parameter of `before` the call names - an
// earlier positional one, or Tee-Object's -Variable, whose parameter set writes no file (each cmdlet's page on
// learn.microsoft.com, read 2026-11-29). A parameter is matched by its full name or an alias, as psTargets does.
const PS_TEE = Object.freeze({ out: ['filepath', 'path', 'literalpath', 'pspath', 'lp'], values: ['variable'], at: 0,
  before: ['variable'], what: 'a `tee` write' });
const PS_FETCH = Object.freeze({ out: ['outfile'], values: [], at: -1, before: [],
  what: 'a download, extract or patch destination' });
const PS_COMPRESS = Object.freeze({ out: ['destinationpath'], values: ['path', 'literalpath', 'pspath', 'compressionlevel'],
  at: 1, before: ['path', 'literalpath', 'pspath'], what: 'a download, extract or patch destination' });
const PS_EXPAND = Object.freeze({ ...PS_COMPRESS, extracts: true });
const PS_OUT = new Map<string, PsRow>([['tee-object', PS_TEE], ['invoke-webrequest', PS_FETCH], ['iwr', PS_FETCH],
  ['invoke-restmethod', PS_FETCH], ['irm', PS_FETCH], ['compress-archive', PS_COMPRESS], ['expand-archive', PS_EXPAND]]);
// The paths one of those cmdlets writes: each value its `out` parameters name, else the word at its position.
function psOutTargets(row: PsRow, words: string[]): string[] {
  const out: string[] = [];
  const positional = [];
  let at = row.at;
  for (let i = 0; i < words.length; i += 1) {
    const w = words[i];
    if (!w) continue;
    if (!w.startsWith('-')) { positional.push(w); continue; }
    const colon = w.indexOf(':');
    const name = (colon === -1 ? w.slice(1) : w.slice(1, colon)).toLowerCase();
    const inline = colon === -1 ? null : w.slice(colon + 1);
    if (row.before.includes(name)) at -= 1;
    if (row.out.includes(name)) {
      const value = inline !== null ? inline : words[++i];
      if (value) out.push(value);
    } else if (inline === null && (row.values.includes(name) || PS_VALUE_PARAMS.has(name))) i += 1;
  }
  if (!out.length && at >= 0 && positional[at]) out.push(positional[at] as string);
  return out;
}
// unlink, shred and the trash CLIs remove a file like rm (E1-2c): each operand is a target. shred's -n / -s values are counts.
const FS_CHANGE = new Set(['rm', 'rmdir', 'mkdir', 'touch', 'truncate', 'chmod', 'chown', 'rimraf', 'unlink', 'shred', 'trash', 'trash-put']);
const SHRED_VALUE = new Set(['-n', '--iterations', '-s', '--size']);
const COPY_VERBS = new Set(['cp', 'mv', 'ln', 'install', 'rsync']);
const IN_PLACE = /^-[A-Za-z]*i(?![A-Za-z0-9_])/;
// sed's own argument grammar (GNU and BSD): which words are its in-place TARGETS. The script is the first operand unless
// -e / -f (or --expression / --file) name it, so every other operand is a file, whatever its text looks like - reading
// the script by its SHAPE missed `/a/d;/b/d` and `/x/s/a/b/` and blocked 27 of 47 cross-project writes as an
// out-of-project path (hooks review 2026-10-16). `-i` / `-I` end their flag word (the rest is the backup suffix:
// `-i.bak`, `-ie`); a bare one takes the next word as BSD's suffix only when it is one (`''`, `.bak`), so GNU's
// `sed -i 's/a/b/' f` keeps its script. `--` ends the options.
const SED_SUFFIX = /^(?:\.[\w.~-]*)?$/;
function sedTargets(argv: string[]): string[] {
  let inPlace = false;
  let scripted = false;
  const operands = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '--') { operands.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const m = /^--([a-z-]+)(=?)/.exec(a) || ['', '', ''];
      if (m[1] === 'in-place') inPlace = true;
      else if (m[1] === 'expression' || m[1] === 'file') { scripted = true; if (!m[2]) i++; }
      else if (m[1] === 'line-length' && !m[2]) i++;
      continue;
    }
    if (a.length < 2 || a[0] !== '-') { operands.push(a); continue; }
    for (let k = 1; k < a.length; k++) {
      const flag = a[k];
      const last = k === a.length - 1;
      if (flag === 'e' || flag === 'f') { scripted = true; if (last) i++; break; }
      if (flag === 'i' || flag === 'I') { inPlace = true; if (last && i + 1 < argv.length && SED_SUFFIX.test(argv[i + 1] as string)) i++; break; }
      if (flag === 'l') { if (last && /^\d+$/.test(argv[i + 1] || '')) i++; break; }
    }
  }
  return inPlace ? (scripted ? operands : operands.slice(1)) : [];
}
const WRITE_REDIRS = new Set(['>', '>>', '>|', '&>', '&>>', '<>']);
// `>&word` is `&>word` unless the word is a descriptor (`>&2`, `>&-`).
export const isFileRedir = (r: Redir): r is Redir & { target: Tok } => !!r.target && (WRITE_REDIRS.has(r.op) || (r.op === '>&' && !/^(?:\d+|-)$/.test(r.target.raw)));
const FIND_VERBS = new Set(['find', 'gfind']);
// The options GNU and BSD `find` take before the start points; `-D` and BSD's `-f` take the next word, which for `-f` is one.
const FIND_LEADING = /^(?:-[HLPEXdsx]|-O\d*|--)$/;
// The folders a `find` searches: the words after its leading options up to the first expression word, `.` when none. Under
// `-L` or `-H` each takes a trailing slash, so a guard follows the link it names.
function findStarts(argv: string[]): string[] {
  const starts: string[] = [];
  let follow = argv.includes('-follow');
  let i = 0;
  for (; i < argv.length; i++) {
    const a = argv[i] as string;
    if (a === '-D') { i++; continue; }
    if (a === '-f') { if (i + 1 < argv.length) starts.push(argv[++i] as string); continue; }
    if (!FIND_LEADING.test(a)) break;
    if (a === '-L' || a === '-H') follow = true;
  }
  for (; i < argv.length && !/^[-()!]/.test(argv[i] as string); i++) starts.push(argv[i] as string);
  const all = starts.length ? starts : ['.'];
  return follow ? all.map((start) => (start.endsWith('/') ? start : `${start}/`)) : all;
}
// What a `find` writes that its command words do not name: `-delete` removes under each start point, and a `{}` in the
// targets of an exec action's command (from `first` on) is a path under one, so it is judged once per start point.
function findTargets(cmd: Cmd, c: Cand, out: WriteTarget[], first: number): void {
  if (FIND_VERBS.has(c.name) && c.argv.includes('-delete')) {
    for (const raw of findStarts(c.argv)) out.push({ raw, index: (cmd.words[c.at] as Tok).s, what: 'a filesystem change', verb: 'rm', argv: c.argv, found: true });
  }
  if (c.via !== 'find') return;
  const owner = cmd.cands.filter((other) => FIND_VERBS.has(other.name) && other.at < c.at).pop();
  if (!owner) return;
  const starts = findStarts(owner.argv);
  for (const target of out.splice(first)) {
    if (!target.raw.includes('{}')) out.push(target);
    else for (const start of starts) out.push({ ...target, raw: target.raw.split('{}').join(start), found: true });
  }
}

// The target words of one command word, as { raw, index, what, verb, argv }: `raw` dequoted, `index` where the command
// word (or the redirect) stands, `argv` the command's own words (a copy's sources, an extract's archive - the config
// guard reads what a copy or extract LANDS through `copyPlan` / `tarPlan` / `unzipPlan`). `opts.landing` also reports an
// extract with no destination as one into the working folder (`.`), which only a caller asking for it reads. `opts.finds`
// reads what a `find` deletes or edits under its start points (`findTargets`), for the caller that asks for it.
export function writesOf(cmd: Cmd, c: Cand, out: WriteTarget[], opts: WritesOpts = {}): void {
  const before = out.length;
  const index = (cmd.words[c.at] as Tok).s;
  const name = c.name;
  const lower = name.toLowerCase();
  const verb = name === 'rimraf' ? 'rm' : name;
  const push = (raw: string, what: string, v: string = verb): number => out.push({ raw, index, what, verb: v, argv: c.argv });
  const plain = (a: string) => a && !a.startsWith('-');
  if (name === 'tee') {
    for (const a of c.argv) if (plain(a)) push(a, 'a `tee` write');
  } else if (name === 'sponge') {
    // moreutils' `sponge [-a] <file>` soaks its stdin and writes the file (review fix pass run B M1: `jq ... f | sponge f`)
    for (const a of c.argv) if (plain(a)) push(a, 'a `sponge` write');
  } else if (name === 'sed') {
    // in-place edits: every file operand, not just the last - `sed -i 's/a/b/' ../other/f x`
    for (const a of sedTargets(c.argv)) if (a) push(a, 'an in-place edit');
  } else if (name === 'perl' && c.argv.some((a) => IN_PLACE.test(a))) {
    for (const a of c.argv) if (plain(a) && !SED_SCRIPT.test(a) && !SED_SCRIPT_ARG.test(a)) push(a, 'an in-place edit');
  } else if (FS_CHANGE.has(name)) {
    // every argument counts: `rm -f a ../other/b`, `chmod +x ../other/x` - but chmod's MODE and chown's OWNER are the
    // first operand, never a path (`+x`, `755`, `u+x,g-w`, `user:group`), unless --reference names the file to copy
    // them from (audit 2026-10-10, session 5e550101: COMPACT-STATE listed '+x' as a file written)
    let skip = (name === 'chmod' || name === 'chown') && !c.argv.some((a) => a.startsWith('--reference'));
    let count = false;
    for (const a of c.argv) {
      if (count) { count = false; continue; }
      if (name === 'shred' && SHRED_VALUE.has(a)) { count = true; continue; }
      // `chmod -x f` / `chmod -w f`: a mode spelled like a flag
      if (skip && name === 'chmod' && /^-[rwxXst]+$/.test(a)) { skip = false; continue; }
      if (!plain(a) || SED_SCRIPT.test(a)) continue;
      if (skip) { skip = false; continue; }
      push(a, 'a filesystem change');
    }
  } else if (COPY_VERBS.has(name)) {
    const args = c.argv;
    // the destination ends the argument list; with `-t <dir>` / `--target-directory` it is named first (review M3)
    if (args.length >= 2 && plain(args[args.length - 1] as string)) push((args[args.length - 1] as string), 'a copy/move destination');
    if (name !== 'rsync') {
      for (let i = 0; i < args.length; i++) {
        const a = args[i] as string;
        const long = /^--target-directory(?:=(.*))?$/.exec(a);
        if (long) { const v = long[1] !== undefined ? long[1] : args[i + 1]; if (v) push(v, 'a copy/move destination'); continue; }
        const short = /^-([A-Za-z]*?)t(.*)$/.exec(a);
        if (short && !a.startsWith('--') && /^[A-Za-z]*$/.test(short[1] as string)) { const v = short[2] || args[i + 1]; if (v) push(v, 'a copy/move destination'); }
      }
    }
    // `mv` REMOVES its source, so an out-of-tree source is a write to that tree even when the destination is local
    if (name === 'mv') { const src = args.find(plain); if (src) push(src, 'a move OUT of another project'); }
  } else if (PS_OUT.has(lower)) {
    const row = PS_OUT.get(lower) as PsRow;
    const outs = psOutTargets(row, c.argv);
    for (const t of outs) push(t, row.what);
    if (opts.landing && !outs.length && row.extracts) push('.', 'an extract into the working folder');
  } else if (PS_WRITE.has(lower)) {
    const v = PS_REMOVE.has(lower) ? 'rm' : c.word.slice(c.word.lastIndexOf('/') + 1);
    const first = out.length;
    for (const t of psTargets(c.argv)) push(t, 'a PowerShell write', v);
    // the source of a move takes its whole tree away, as a git path or an `rm` does
    if (PS_MOVE.has(lower)) {
      const src = psSource(c.argv);
      const sources = src === undefined ? [] : [src, ...(src.includes(',') ? src.split(',') : [])];
      for (const t of out.slice(first)) if (sources.includes(t.raw)) t.covers = true;
    }
  } else if (name === 'git') {
    // `git -C <dir> <mutating subcommand>` is a write to that dir even with no path argument; a `--work-tree` is the checkout it writes
    // (resolved against -C, as git does) and the base of the paths below. A path target `covers` what lies under it: `restore .`
    // writes every folder below the dir (the cross-project guard's deny-rule ask reads the flag).
    const call = gitCallOf(cmd, c);
    if (call.sub && gitMutates(call.sub, call.argv)) {
      const dir = call.dirs.length ? call.dirs.reduce<string | null>((acc, d) => (acc === null || path.isAbsolute(d) || isVar(d) ? d : joinBase(acc, d)), null) : null;
      if (dir !== null) push(dir, 'a git write in another checkout', 'git');
      let base = dir;
      if (call.workTree) {
        base = base === null || path.isAbsolute(call.workTree) || isVar(call.workTree) ? call.workTree : joinBase(base, call.workTree);
        push(base, 'a git write in another checkout', 'git');
      }
      // the paths a restore or a `checkout --` names are written too, each beside its base folder; a variable base is joined as the -C push above
      // joins it (judgeTarget expands an assigned one and leaves an unassigned one unjudged); with no base they are plain targets, judged where the shell stands
      for (const spec of gitPathWrites(call)) {
        const raw = base === null || path.isAbsolute(spec) || isVar(spec) ? spec : joinBase(base, spec);
        out.push({ raw, index, what: 'a git write in another checkout', verb: 'git', argv: c.argv, covers: true });
      }
    }
    for (const t of gitDestinations(call)) push(t, 'a git write in another checkout', 'git');
  } else {
    const dests = verbDestinations(lower, c.argv);
    for (const t of dests) push(t, 'a download, extract or patch destination');
    if (opts.landing && !dests.length && extractsHere(lower, c.argv)) push('.', 'an extract into the working folder');
  }
  if (opts.finds) findTargets(cmd, c, out, before);
}

// ---- git calls: the ONE finder both guards read ------------------------------------------------------------------
// A git call is a command word that is git (normalised as above), and its global options are WALKED, one word at a
// time: `-C <dir>` / `-C<dir>`, `-c <key=value>`, `--git-dir` / `--work-tree` / `--namespace` with `=` or the next word,
// `--config-env=<key>=<var>`, and any other flag alone. The first word past them is the subcommand. Matching them with
// one regex let every option-like word be an option or the previous option's value, and every such word doubled the
// work (re-verify 3 R3-M4). A git word in an argument position - an echo, a file name, a grep pattern - is no call
// (R3-m7). Each call: { at (the git word), end (its list element's end), sub (normalised; null when none), subAt,
// subRaw, opaque (the subcommand is an expansion: `$C`, `$(...)`, a backtick, a brace), argv (the dequoted words after the
// subcommand), args (their tokens), dirs (-C values, in order), config (-c values), gitDir, workTree, configEnv,
// via (the wrapper before git: `xargs` makes the subcommand the input's), words (the tokens before the subcommand) }.
const GIT_VALUE_LONG = new Set(['--git-dir', '--work-tree', '--namespace', '--super-prefix']);
export function gitCallOf(cmd: Cmd, c: Cand): GitCall {
  const w = c.args;
  const argv = c.argv;
  const last = cmd.words[cmd.words.length - 1];
  const call: GitCall = { at: (cmd.words[c.at] as Tok).s, cmd, cand: c, end: cmd.elem ? cmd.elem.to : undefined, stop: last ? last.e : (cmd.words[c.at] as Tok).e,
    sub: null, subAt: -1, subRaw: '', subEnd: -1, opaque: false, argv: [], args: [], dirs: [], config: [], configEnv: [], gitDir: null,
    workTree: null, via: c.via, xargs: c.chain.includes('xargs') };
  let k = 0;
  for (; k < argv.length; k++) {
    const a = argv[k] as string;
    if (a === '-C') { if (k + 1 < argv.length) call.dirs.push(argv[++k] as string); continue; }
    if (a.startsWith('-C') && a.length > 2 && !a.startsWith('--')) { call.dirs.push(a.slice(2)); continue; }
    if (a === '-c') { if (k + 1 < argv.length) call.config.push(argv[++k] as string); continue; }
    if (a.startsWith('-c') && a.length > 2 && !a.startsWith('--')) { call.config.push(a.slice(2)); continue; }
    if (a.startsWith('--config-env=')) { call.configEnv.push(a.slice(13)); continue; }
    const eq = a.indexOf('=');
    const long = eq < 0 ? a : a.slice(0, eq);
    if (GIT_VALUE_LONG.has(long)) {
      const v = eq < 0 ? (k + 1 < argv.length ? (argv[++k] as string) : '') : a.slice(eq + 1);
      if (long === '--git-dir') call.gitDir = v; else if (long === '--work-tree') call.workTree = v;
      continue;
    }
    if (a.startsWith('-')) continue;
    break;
  }
  if (k < argv.length) {
    const raw = (w[k] as Tok).raw;
    call.subRaw = raw;
    call.subAt = (w[k] as Tok).s;
    call.subEnd = (w[k] as Tok).e;
    // a brace builds the word in the shell (`git {commit,-m,x}`, `git c{ommi,}t`): the reader cannot place the subcommand
    call.opaque = /[$`{]/.test(raw);
    call.sub = FOLDS_CASE ? (argv[k] as string).toLowerCase() : (argv[k] as string);
    call.argv = argv.slice(k + 1);
    call.args = w.slice(k + 1);
  }
  return call;
}
// Every git call of a command, in order. `text` is parsed the way scanShell parses it (heredoc bodies and comments
// blanked); `P` reuses a parse. The text may carry scripts appended after it (the commit guard's `withCarried`).
export function gitCalls(text: unknown, P?: Parsed | null): GitCall[] {
  const parsed = P || parseShell(joinContinuations(blankComments(blankHeredocs(String(text || '')))));
  const out = [];
  for (const cmd of parsed.cmds) for (const c of cmd.cands) if (c.name === 'git') out.push(gitCallOf(cmd, c));
  return out.sort((a, b) => a.at - b.at);
}
// Every command word of a command, in order - { at, name, argv, via, cmd } - for a caller that looks for one verb
// (the commit guard's `gh pr merge`, the cross guard's probe).
export function commandWords(text: unknown, P?: Parsed | null): CommandWord[] {
  const parsed = P || parseShell(joinContinuations(blankComments(blankHeredocs(String(text || '')))));
  const out = [];
  for (const cmd of parsed.cmds) for (const c of cmd.cands) out.push({ at: (cmd.words[c.at] as Tok).s, name: c.name, argv: c.argv, via: c.via, chain: c.chain, cmd, cand: c });
  return out.sort((a, b) => a.at - b.at);
}
