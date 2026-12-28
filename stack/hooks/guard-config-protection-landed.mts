// guard-config-protection-landed.mts - what a write LANDS: a copy, move, link, extract or sed that leaves a watched file, the archive readers, and THE PLUGIN SWITCH-OFF (the CLI's own acts and the core left off).
// Every value it reads is a field of the per-run cell (guard-config-protection-state.mts); the part keeps no state of its own.
import fs from 'node:fs';
import path from 'node:path';
import { reader, zlib } from './guard-config-protection-base.mts';
import { ARCHIVE_ENTRIES_MAX, ARCHIVE_MAX, CLAUDE_BIN, CLAUDE_DIR, COMMAND_SWITCH, DROP_INS_MAX, FIND_EXEC, FIND_EXPRESSION, FIND_HOMES, FIND_NAME, FIND_NOT, FIND_OPTION, FIND_OR, FIND_PATH, HERE_HEAD, HERE_WORD, MOVE_COMMAND, PLUGIN_OFF_VERBS, PLUGIN_ON_VERBS, PLUGIN_RM_VERB, PLUGIN_SCOPE_ORDER, REMOVE_COMMAND, ROBOCOPY_LISTS, ROBOCOPY_REMOVES, ROBOCOPY_SWITCH, SCRIPT_DEPTH, STORE_DIR, TRAILING_SLASHES, WATCHED_NAMES } from './guard-config-protection-constants.mts';
import { archiveBytes, endsOff, entryKey, findGlob, findTakes, foldCase, folderNumbers, real, sourcesOf } from './guard-config-protection-helpers.mts';
import { guardConfigProtectionState } from './guard-config-protection-state.mts';
import { NOTHING_OFF, accountDir, fsPath, guardOffAppend, guardOffFile, isCoreId, isDirAt, merged, offState, readOr, settingsAt, shownAs, stateOf, switchedOff, twinAt, under, watchList, wholeState } from './guard-config-protection-switches.mts';
import type { ArchiveEntry, CopyPlan, Hit, Landing, LandingContext, PluginAct, Resolver, Watched } from './guard-config-protection-types.mts';

export function guardOffFs(): Hit | null {
  const ti = guardConfigProtectionState.payload.tool_input || {};
  const verb = String(guardConfigProtectionState.payload.tool_name).replace(/^mcp__.+__/, '');
  if (verb === 'move_file') {
    // a rename: the source becomes the destination, a folder with everything under it
    const dest = fsPath(ti.destination);
    if (!dest) return null;
    const source = fsPath(ti.source);
    const gone = source && removedCore(source);
    if (gone) return gone;
    for (const l of landedAt(dest, source || null)) { const hit = judgeLanded(l, { how: 'a move' }); if (hit) return hit; }
    return null;
  }
  if (verb === 'copy_file') {
    // a copy lands its source's text on the destination and removes nothing: the source is read, never judged as gone
    const dest = fsPath(ti.destination);
    if (!dest) return null;
    for (const l of landedAt(dest, fsPath(ti.source) || null)) { const hit = judgeLanded(l, { how: 'a copy' }); if (hit) return hit; }
    return null;
  }
  const abs = fsPath(ti.path);
  if (!abs) return null;
  if (verb === 'append_file') return typeof ti.content === 'string' ? guardOffAppend(abs, ti.content) : null;
  if (verb === 'write_file') return typeof ti.content === 'string' ? guardOffFile({ file_path: abs, content: ti.content }) : null;
  if (ti.dryRun === true || !Array.isArray(ti.edits) || !ti.edits.length) return null;
  return guardOffFile({ file_path: abs, edits: ti.edits.map((e) => ({ old_string: e && typeof e.oldText === 'string' ? e.oldText : '', new_string: e && typeof e.newText === 'string' ? e.newText : '' })) });
}
// ---- WHAT A COPY, MOVE, LINK, EXTRACT OR DOWNLOAD LANDS (review fix pass run B M1) ------------------------------------
// Only a target spelled `*.json` was judged, so a switch-off copied INTO a watched folder passed: `cp <f> .claude/`,
// `cp -t .claude <f>`, `cd .claude && cp <f> .`, `mv <f> .claude`, `rsync <dir>/ .claude/`, `ln -sf <f> .claude/`,
// `tar -C .claude -xf x.tar`, and `jq ... f | sponge f` (sponge was no known writer). Now every watched path - each
// settings file settingsAt reads, a managed drop-in, and while the plugin route is live each guarded hook's twin path -
// that a call would land is judged on what lands there: a copy by its source as the verb lays it out (a folder
// destination takes the source's last name, rsync's trailing slash and cp's `/.` its contents, `--parents` its path, a
// glob in the last name expanded, `ln -s` the file its link points at), an extract by the archive's own entry (tar,
// gzipped or not, and zip, read here - `--strip-components` followed, `-j` by last name), a move by its source. When
// the content CANNOT be read - a source the shell computes, a missing file no step of the command writes, an archive
// in another compressor, a link inside an archive, a download - the call asks. A source the command itself writes first
// is judged on what the command carries (carriedState), with whatever is on disk now.
// Each watched path at or under `base` (where `src` lands, as a file or a folder), with the source file that lands on
// it (Landing, -types.mts) - `from` null when the source is unknown. `any` (an unknown source into a folder): a watched
// file directly in `base`, or anywhere under it for a recursive call.
export function landedAt(base: string, src: string | null, { any = false, recursive = false }: { any?: boolean, recursive?: boolean } = {}): Landing[] {
  const onDisk = real(base);
  const b = foldCase(onDisk);
  const out: Landing[] = [];
  // The part of a watched path below `base`, spelled as `at` holds it: `rel` comes from the folded keys and names no file on a case-sensitive volume.
  const tailOf = (at: string, rel: string): string => path.join(...at.split(path.sep).slice(-rel.split('/').length));
  for (const { w, at, kind } of watchList()) {
    if (any) { const rel = under(b, w); if (rel && (recursive || !rel.includes('/'))) out.push({ w, at, kind, from: null }); continue; }
    if (w === b) { out.push({ w, at, kind, from: src }); continue; }
    const rel = under(b, w);
    if (rel) out.push({ w, at, kind, from: src ? path.join(src, tailOf(at, rel)) : null, deep: true, src });
  }
  const { dropIns: d, dropInsAt: dAt } = guardConfigProtectionState.watched as Watched;
  if (d) {
    if (any) { if (b === d || (recursive && under(b, d) !== null)) out.push({ w: d, at: dAt, kind: 'dropins', from: null }); }
    else if (foldCase(path.dirname(b)) === d && /\.json$/i.test(b)) out.push({ w: b, at: onDisk, kind: 'settings', from: src });
    else if (b === d || under(b, d)) {
      const dir = src ? path.join(src, b === d ? '' : tailOf(dAt, under(b, d) as string)) : null;
      if (!dir) out.push({ w: d, at: dAt, kind: 'dropins', from: null });
      else if (isDirAt(dir)) for (const n of fs.readdirSync(dir).filter((x) => /\.json$/i.test(x)).slice(0, DROP_INS_MAX)) out.push({ w: path.join(d, n), at: path.join(dAt, n), kind: 'settings', from: path.join(dir, n) });
    }
  }
  return out;
}
// Whether nothing stands at `from` in the folder `src`. A link that points nowhere still lands, and what cannot be read may be there.
function noneAt(from: string, src: string): boolean {
  const top = path.resolve(src).length;
  for (let at = path.resolve(from); at.length > top; at = path.dirname(at)) {
    try { fs.lstatSync(at); return at !== path.resolve(from) && isDirAt(at); }
    catch (e) { if (!/^(?:ENOENT|ENOTDIR)$/.test(String((e as NodeJS.ErrnoException).code))) return false; }
  }
  return true;
}
// The hit a landing makes, or null. `ctx.carried(src)` says whether the command writes `src` itself (then it is judged
// on what the command carries), `ctx.how` names the route for an unread ask.
export function judgeLanded(l: Landing, ctx: LandingContext = {}): Hit | null {
  // a source folder that is there, that this command does not write into and that holds no such file lands no twin (`cp -r dist/. .`)
  // - unless the copy may also remove (a sync that deletes takes the file the source lacks) or has a word nobody read
  if (l.kind === 'twin') return !ctx.unsure && l.deep && l.src && l.from && isDirAt(l.src) && noneAt(l.from, l.src) && !ctx.carried?.(l.src) ? null : twinAt(l.at);
  const unread = (why: string) => ({ abs: l.at, shown: l.kind === 'dropins' ? l.at : shownAs(l.at), added: [], twins: [], all: false, unread: why });
  if (l.kind === 'dropins') return unread(`${ctx.how || 'a write'} whose files this hook cannot read`);
  const file = settingsAt(l.at);
  if (!file) return null;
  const before = stateOf(readOr(file.abs));
  let afterText;
  if (Object.hasOwn(l, 'text')) afterText = l.text;
  else if (!l.from) return unread(`${ctx.how || 'a write'} from a source this hook cannot read`);
  else {
    const carried = ctx.carried && (ctx.carried(l.from) || (l.src && ctx.carried(l.src)));
    let st = null;
    try { st = fs.statSync(l.from); } catch { st = null; }
    // the command rewrites the source first, so what the core's enable keys will be there is unknown: no dropped-key read
    if (carried) return switchedOff(file, before, { ...merged([carried, st && st.isFile() ? stateOf(readOr(l.from)) : NOTHING_OFF]), coreOn: undefined })
      // no settings text and no key in the command: what it makes of a saved presence word is unknown
      // on the mode file a made file is unread: a filter or a generator may write the typed words with none of them in the command
      || ((before.presence && carried.presence === undefined) || (!l.deep && !ctx.ownInput && path.basename(file.abs) === 'settings.local.json') ? unread(`${ctx.how || 'a write'} of a file this command makes`) : null);
    if (st && st.isDirectory()) return null; // a folder lands where the file was: nothing to read as settings
    if (!st) {
      // under a source folder that exists, a name it does not hold lands nothing
      if (l.deep && l.src && isDirAt(l.src)) return null;
      return unread(`${ctx.how || 'a write'} from ${l.from}, which does not exist yet, so this hook cannot read it`);
    }
    afterText = readOr(l.from);
    if (afterText == null) return unread(`${ctx.how || 'a write'} from ${l.from}, which this hook cannot read`);
  }
  if (afterText == null) return unread(`${ctx.how || 'an extract'} whose entry this hook cannot read`);
  return switchedOff(file, before, wholeState(afterText));
}
// `robocopy <source> <dest> /MIR` or `/PURGE` deletes what the source lacks and overwrites the rest, so every watched
// path under the destination is one it can take, whatever the source holds. Read as a command word of the text, or of
// the text `cmd /c` or `powershell -c` is handed; `/L` only lists. A destination the shell builds stays unread.
export function robocopyMirror(command: string, cwd: string, depth = 0): Hit | null {
  if (!/robocopy/i.test(command)) return null;
  const norm = (t: string) => guardConfigProtectionState.nativePath(reader().unquote(t));
  const cds = reader().scanShell(command, { cwd, landing: true }).cds;
  for (const call of reader().commandWords(command)) {
    const name = call.name.toLowerCase();
    const at = reader().anchorAt(cds, call.at, cwd, norm);
    const textAt = call.argv.findIndex((word) => COMMAND_SWITCH[name]?.test(word));
    if (textAt >= 0 && depth < SCRIPT_DEPTH) {
      const hit = robocopyMirror(call.argv.slice(textAt + 1).join(' '), at || cwd, depth + 1);
      if (hit) return hit;
    }
    if (name !== 'robocopy' || !call.argv.some((word) => ROBOCOPY_REMOVES.test(word)) || call.argv.some((word) => ROBOCOPY_LISTS.test(word))) continue;
    // the destination is the second word that is no switch, wherever the switches stand
    const dest = (call.argv.filter((word) => !ROBOCOPY_SWITCH.test(word))[1] || '').replace(HERE_HEAD, '.');
    if (!dest || /[$%`]/.test(dest) || (at === null && !path.isAbsolute(dest))) continue;
    for (const l of landedAt(path.resolve(at || cwd, norm(dest)), null, { any: true, recursive: true })) {
      const hit = judgeLanded(l, { how: 'a robocopy mirror' });
      if (hit) return hit;
    }
  }
  return null;
}
// `find . -name settings.json -delete` (or `-exec mv` / `rm`) takes every protected file of that name: the pattern is the
// file, and no path in the text names it. Read where the pattern is a protected name itself (a leading `*` aside) and a
// start folder is the project root, a folder above it, or a config folder, and no `-path` test keeps the file out. A
// removal that starts in a config folder asks too, unless its `-name` tests match no protected name.
export function findOverGuards(command: string, cwd: string): Hit | null {
  if (!/\bfind\b/.test(command)) return null;
  const norm = (t: string) => guardConfigProtectionState.nativePath(reader().unquote(t));
  const cds = reader().scanShell(command, { cwd, landing: true }).cds;
  const root = foldCase(real(guardConfigProtectionState.ROOT));
  for (const call of reader().commandWords(command)) {
    if (call.name !== 'find') continue;
    const words = call.argv;
    const runs = (verb: RegExp) => words.some((w, i) => FIND_EXEC.test(w) && (verb.test(words[i + 1] || '') || (words[i + 1] === 'git' && verb.test(words[i + 2] || ''))));
    const removes = words.includes('-delete') || runs(REMOVE_COMMAND);
    if (!removes && !runs(MOVE_COMMAND)) continue;
    const names = words.filter((_, i) => FIND_NAME.test(words[i - 1] || '') && !FIND_NOT.test(words[i - 2] || ''));
    const named = names.map((n) => n.replace(/^\*|\*$/g, '')).find((n) => FIND_HOMES.has(n.toLowerCase()));
    const tests = words.flatMap((glob, i) => (FIND_PATH.test(words[i - 1] || '') ? [{ glob, isOut: FIND_NOT.test(words[i - 2] || '') || words[i + 1] === '-prune', isPruned: words[i + 1] === '-prune' }] : []));
    // behind an `-o` a path test binds one branch alone, so only a pruned folder is surely left out
    const paths = words.some((w) => FIND_OR.test(w)) ? tests.filter((t) => t.isPruned) : tests;
    const isAnyGuard = !words.includes('-empty') && (!names.length || names.some((n) => [...FIND_HOMES.keys()].some((guard) => findGlob(n, guard))));
    const at = reader().anchorAt(cds, call.at, cwd, norm);
    const first = words.findIndex((w) => FIND_EXPRESSION.test(w));
    const starts = words.slice(0, first < 0 ? words.length : first).filter((w) => !FIND_OPTION.test(w));
    for (const start of starts.length ? starts : ['.']) {
      const spelled = start.replace(HERE_WORD, '.').replace(TRAILING_SLASHES, '');
      if (/[$`]/.test(spelled) || (at === null && !path.isAbsolute(spelled))) continue;
      const abs = foldCase(real(path.resolve(at || cwd, norm(spelled))));
      const parts = (under(root, abs) ?? abs).split('/');
      const isConfig = parts.includes(CLAUDE_DIR) || parts.includes(STORE_DIR);
      const hit = (file: string, shown: string): Hit => ({ abs: file, shown, added: [], twins: [], all: false, unread: `a find that ${removes ? 'removes' : 'renames'} every match` });
      if (named && (abs === root || under(abs, root) !== null || isConfig)) {
        const home = under(abs, path.join(root, FIND_HOMES.get(named.toLowerCase()) as string));
        if (findTakes(paths, `${spelled}/${home ?? named}`)) return hit(path.join(abs, named), named);
      }
      // the store's own folder holds the variables file; what stands below it is scratch
      else if (!named && removes && isAnyGuard && (parts.includes(CLAUDE_DIR) || parts.at(-1) === STORE_DIR)) return hit(abs, spelled);
    }
  }
  return null;
}
// What one copy / move / link / install / rsync / Copy-Item lands.
export function copyLanded(verb: string, plan: CopyPlan, resolveWord: Resolver): Landing[] {
  if (!plan.dest) return [];
  const destAbs = resolveWord(plan.dest);
  if (!destAbs) return []; // a destination the shell computes: the stated ceiling
  const intoFolder = !plan.fileDest && (plan.intoDir || /[\\/]$/.test(plan.dest) || isDirAt(destAbs));
  const out: Landing[] = [];
  for (const raw of plan.sources) {
    const srcs = sourcesOf(raw, resolveWord);
    if (srcs === null) { out.push(...landedAt(destAbs, null, { any: intoFolder, recursive: plan.recursive })); continue; }
    const contents = (verb === 'rsync' && /[\\/]$/.test(raw)) || (verb === 'cp' && (raw === '.' || /[\\/]\.$/.test(raw)));
    const both = verb === 'cp' && /[\\/]$/.test(raw); // BSD cp lays a slashed folder's contents down, GNU the folder
    for (const s of srcs) {
      const bases: string[] = [];
      if (intoFolder) {
        if (!contents) bases.push(path.join(destAbs, plan.parents ? String(raw).replace(/^.*[\\/]\.[\\/]/, '').replace(/^[\\/]+/, '') : path.basename(s)));
        if (contents || both) bases.push(destAbs);
        if (!isDirAt(destAbs) && plan.sources.length === 1 && !plan.intoDir) bases.push(destAbs); // a new folder IS the copy
      } else bases.push(destAbs);
      for (const base of new Set(bases)) {
        // `ln -s` points at its source from the link's own folder
        const from = plan.symbolic && !path.isAbsolute(guardConfigProtectionState.nativePath(raw)) ? path.resolve(path.dirname(base), guardConfigProtectionState.nativePath(raw)) : s;
        // THE NULL DEVICE copies nothing in: `cp /dev/null f` empties f. Node on Windows reads `/dev/null` as C:\dev\null,
        // which is missing, so the empty text is stated, never read (3.7.1, the windows-2025 job); NUL is its Windows name.
        const empty = !plan.symbolic && (raw === '/dev/null' || (process.platform === 'win32' && /^nul$/i.test(String(raw))));
        out.push(...landedAt(base, from).map((l) => (empty && !l.deep ? { ...l, text: '' } : l)));
      }
    }
  }
  return out;
}
// An archive's entries by the name the archive gives each, or null when the archive cannot be read.
function tarEntries(file: string): Map<string, ArchiveEntry> | null {
  let buf = archiveBytes(file);
  if (!buf) return null;
  if (buf[0] === 0x1f && buf[1] === 0x8b) {
    if (!zlib) return null;
    try { buf = zlib.gunzipSync(buf, { maxOutputLength: ARCHIVE_MAX * 4 }); } catch { return null; }
  }
  const out = new Map();
  let longName = null;
  let paxPath = null;
  for (let off = 0; off + 512 <= buf.length;) {
    const h = buf.subarray(off, off + 512);
    if (h.every((x) => x === 0)) return out;
    const str = (a: number, n: number) => { const s = h.subarray(a, a + n); const z = s.indexOf(0); return s.subarray(0, z < 0 ? n : z).toString('utf8'); };
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : (h[i] as number);
    if (parseInt(str(148, 8).trim(), 8) !== sum || ((h[124] as number) & 0x80)) return null;
    const size = parseInt(str(124, 12).trim() || '0', 8);
    if (!Number.isFinite(size) || size < 0 || off + 512 + size > buf.length) return null;
    const type = h[156] === 0 ? '0' : String.fromCharCode(h[156] as number);
    const data = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === 'L') { longName = data.toString('utf8').replace(/\0[\s\S]*$/, ''); continue; }
    if (type === 'x') { const m = /(?:^|\n)\d+ path=([^\n]*)\n/.exec(data.toString('utf8')); paxPath = m ? m[1] : null; continue; }
    if (type === 'g' || type === 'K') continue;
    const name = longName || paxPath || (str(257, 5) === 'ustar' && str(345, 155) ? `${str(345, 155)}/${str(0, 100)}` : str(0, 100));
    longName = null;
    paxPath = null;
    const isFile = type === '0' || type === '7';
    out.set(name, { type: isFile ? 'file' : type === '5' ? 'dir' : 'other', read: () => (isFile ? data.toString('utf8') : null) });
    if (out.size > ARCHIVE_ENTRIES_MAX) return null;
  }
  return null; // no end marker: a cut archive
}
function zipEntries(file: string): Map<string, ArchiveEntry> | null {
  const buf = archiveBytes(file);
  if (!buf || buf.length < 22 || !zlib) return null;
  let e = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { e = i; break; }
  if (e < 0) return null;
  const count = buf.readUInt16LE(e + 10);
  let p = buf.readUInt32LE(e + 16);
  if (count === 0xffff || p === 0xffffffff) return null; // zip64
  const out = new Map();
  for (let n = 0; n < count; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return null;
    const method = buf.readUInt16LE(p + 10);
    const comp = buf.readUInt32LE(p + 20);
    const nl = buf.readUInt16LE(p + 28);
    const local = buf.readUInt32LE(p + 42);
    const isLink = ((buf.readUInt32LE(p + 38) >>> 16) & 0o170000) === 0o120000;
    const name = buf.toString('utf8', p + 46, p + 46 + nl);
    p += 46 + nl + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    if (/[\\/]$/.test(name)) { out.set(name, { type: 'dir', read: () => null }); continue; }
    const read = () => {
      if (local + 30 > buf.length || buf.readUInt32LE(local) !== 0x04034b50) return null;
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + comp);
      try { return method === 0 ? data.toString('utf8') : method === 8 ? (zlib as typeof import('zlib')).inflateRawSync(data, { maxOutputLength: ARCHIVE_MAX }).toString('utf8') : null; } catch { return null; }
    };
    out.set(name, { type: isLink ? 'other' : 'file', read });
  }
  return out;
}
// What one extract lands - `text` null for an entry this hook cannot read; every watched path under a
// destination when the archive itself cannot be read.
export function extractLanded(verb: string, argv: string[], resolveWord: Resolver, dests: Array<string | undefined>): Landing[] {
  const isTar = verb === 'tar' || verb === 'bsdtar' || verb === 'gtar';
  const plan = isTar ? reader().tarPlan(argv) : reader().unzipPlan(argv);
  if (isTar ? plan.mode !== 'x' : !plan.extracts) return [];
  const archive = plan.archive ? resolveWord(plan.archive) : null;
  let entries = archive && !(isTar && (plan.renamed || plan.strip < 0)) ? (isTar ? tarEntries(archive) : zipEntries(archive)) : null;
  const byKey: Map<string, ArchiveEntry> = new Map();
  const byAbs: Map<string, ArchiveEntry> = new Map();
  const named: Map<string, string> = new Map(); // each key's entry name as the archive spells it
  for (const [name, entry] of entries || []) {
    if (isTar && plan.absolute && /^[\\/]/.test(name)) byAbs.set(foldCase(path.resolve(name)), entry);
    const k = entryKey(name, isTar ? plan.strip : 0, !isTar && plan.junk);
    if (k) { byKey.set(k, entry); named.set(k, String(name).replace(/\\/g, '/')); }
  }
  const out: Landing[] = [];
  const pick = (w: string, at: string, kind: string, entry: ArchiveEntry | undefined) => {
    if (!entry) return;
    if (kind === 'twin') { out.push({ w, at, kind }); return; }
    out.push({ w, at, kind, text: entry.type === 'file' ? entry.read() : null });
  };
  for (const dest of dests) {
    const d = resolveWord(dest);
    if (!d) continue;
    const base = foldCase(real(d));
    for (const { w, at, kind } of watchList()) {
      if (entries && plan.absolute && byAbs.has(w)) { pick(w, at, kind, byAbs.get(w)); continue; }
      const rel = under(base, w);
      if (!rel) continue;
      if (!entries) { out.push(kind === 'twin' ? { w, at, kind } : { w, at, kind, text: null }); continue; }
      pick(w, at, kind, byKey.get(foldCase(rel)));
    }
    const { dropIns, dropInsAt } = guardConfigProtectionState.watched as Watched;
    const relD = dropIns ? (base === dropIns ? '' : under(base, dropIns)) : null;
    if (relD !== null) {
      if (!entries) out.push({ w: (dropIns as string), at: dropInsAt, kind: 'dropins' });
      else for (const [k, entry] of byKey) {
        if (!/\.json$/i.test(k) || path.posix.dirname(k) !== (relD || '.')) continue;
        const name = path.posix.basename(named.get(k) as string);
        pick(path.join((dropIns as string), path.posix.basename(k)), path.join(dropInsAt, name), 'settings', entry);
      }
    }
  }
  return out;
}
// `claude plugin disable|uninstall|remove|rm` of the core, or `disable --all` (SYS-01b): read in the command and in every
// script it carries (`bash -c '...'`), at a command position only (`shell-writes.mts` `commandIndex`, past `sudo`, `env`
// and the rest of the wrapper list; the binary by its path too), with heredoc bodies, comments and quoted text blanked
// first - a commit message, a PR body or an `echo` naming the act is prose (the fresh review of 2026-11-03: a commit
// message quoting the command asked). A later `claude plugin install|enable` of the core joined by `&&` alone, at the
// same scope, is a reinstall to this first judgment - `||`, `;` or a newline runs it whatever the removal did. `lostIn` then
// runs the acts in order, and asks after an `uninstall` that only an `enable` follows. Returns
// the off record, its receipt line the act with its options dropped (`claude plugin disable alfred-code@envoydev`).
// B1 (session audit 2026-11-27): a removal at one `--scope` leaves the core on when, with the act applied to the settings
// files the guard already reads, the highest scope (local, then project, then user: Claude Code's precedence) that still
// names the core holds it true. An uninstall or remove drops the core key at its scope, a disable sets it false there, so
// a disable at a scope beats a true below it. The act then passes with a note. The managed settings file is not read.
const PLUGIN_SCOPE_FILES = Object.freeze({
  user: () => { const dir = accountDir(); return dir ? path.join(dir, WATCHED_NAMES.settings) : null; },
  project: () => path.join(guardConfigProtectionState.ROOT, CLAUDE_DIR, WATCHED_NAMES.settings),
  local: () => path.join(guardConfigProtectionState.ROOT, CLAUDE_DIR, WATCHED_NAMES.local),
});
// `cut` parts the line at `(`, `)` and a backtick too, so the act in `(...)`, `$(...)` or `if ($?) { ... }` is read. Only `lostIn` asks for
// it: the first judgment would find more acts that give the core back, and drop asks.
function pluginActs(text: unknown, cut = false): { acts: PluginAct[], seps: string[] } {
  const src = reader().blankComments(reader().blankHeredocs(String(text || '')));
  const chars = src.split('');
  for (const [a, b] of reader().quotedSpans(src)) for (let i = a; i < b; i += 1) chars[i] = 'x';
  const masked = chars.join('');
  const acts: PluginAct[] = [];
  const seps: string[] = [];
  let from = 0;
  const folderOf = folderNumbers();
  const read = (seg: string, at: number) => {
    const folder = folderOf(masked.slice(from, from + seg.length));
    const words = reader().shellWords(seg);
    const k = reader().commandIndex(words);
    if (!CLAUDE_BIN.test(String(words[k] || '').replace(/^.*[\\/]/, '')) || !/^plugins?$/.test(String(words[k + 1] || ''))) return;
    const verb = String(words[k + 2] || '');
    if (!PLUGIN_OFF_VERBS.has(verb) && !PLUGIN_ON_VERBS.has(verb)) return;
    const args = words.slice(k + 3);
    if (args.some((w) => /^(?:-h|--help)$/.test(w))) return;
    let scope = 'user';
    let given: string | null = null;
    const ids: string[] = [];
    for (let i = 0; i < args.length; i += 1) {
      const w = (args[i] as string);
      if (/^(?:--scope|-s)$/.test(w)) { scope = given = String(args[i + 1] || '').toLowerCase(); i += 1; continue; }
      if (w.startsWith('--scope=')) { scope = given = w.slice(8).toLowerCase(); continue; }
      // `-slocal`, which the CLI takes (measured on 2.1.358, 2026-12-27). `scope` stays user: the first judgment read it so, and would drop asks.
      if (/^-s./.test(w)) { given = w.slice(2).toLowerCase(); continue; }
      if (!w.startsWith('-')) ids.push(w);
    }
    const named = ids.find(isCoreId);
    const all = verb === 'disable' && args.some((w) => /^(?:-a|--all)$/.test(w));
    if (named || all) acts.push({ verb: verb === 'i' ? 'install' : verb, id: named || '--all', scope, given, folder, at });
  };
  // a lone `&` cuts, never the `&` of `2>&1` / `&>`
  for (const m of masked.matchAll(/&&|\|\||(?<![<>&])&(?![>&])|[;\n|()`]/g)) {
    const paren = /[()`]/.test(m[0]);
    if (paren && !cut) continue;
    // nothing stands before it: PowerShell's call `&`, or a line break after an operator, which a `||` outlives
    const opens = cut && /^[&\n]$/.test(m[0]) && !masked.slice(from, m.index).trim() && !/[)`]/.test(masked[from - 1] ?? '');
    read(src.slice(from, m.index), seps.length);
    if (paren) folderOf(m[0]);
    else seps.push(opens ? (seps.at(-1) === '||' ? '||' : ';') : m[0]);
    from = m.index + m[0].length;
  }
  read(src.slice(from), seps.length);
  return { acts, seps };
}
// The same plugin: one id, or a bare name beside any core id.
const sameCore = (a: string, b: string) => a.toLowerCase() === b.toLowerCase() || !a.includes('@') || !b.includes('@');
// What one scope's settings file says of the core named by `id` (any core for `--all`): true, false, undefined when it
// names none or the file is absent, null when the file is there and is no settings object.
function coreValueAt(scope: string, id: string): boolean | null | undefined {
  const file = PLUGIN_SCOPE_FILES[(scope as keyof typeof PLUGIN_SCOPE_FILES)]();
  const text = file ? readOr(file) : null;
  if (text == null) return undefined;
  const state = offState(text);
  if (!state) return null;
  const names = (keys: Iterable<string>) => [...keys].some((key) => id === '--all' || sameCore(id, key));
  if (names(state.coreOn)) return true;
  return names(state.coreOff) ? false : undefined;
}
// The scope whose true value decides once every removal of the command is applied, or null where the core ends off, or
// where a removed scope's file cannot be read.
function scopeKeepingCore(act: PluginAct, removals: PluginAct[]): string | null {
  const applied: Map<string, string> = new Map();
  for (const r of removals) if (Object.hasOwn(PLUGIN_SCOPE_FILES, r.scope) && applied.get(r.scope) !== 'off') applied.set(r.scope, r.verb === 'disable' ? 'off' : 'dropped');
  for (const scope of PLUGIN_SCOPE_ORDER) {
    let value;
    try { value = coreValueAt(scope, act.id); } catch { value = null; }
    if (applied.has(scope)) {
      if (value === null) return null;
      value = applied.get(scope) === 'off' ? false : undefined;
    } else if (value === null) value = undefined;
    if (value !== undefined) return value ? scope : null;
  }
  return null;
}
// The removal of one command line that can leave the core off where the settings files have it on, or null.
function lostIn(text: string): PluginAct | null {
  const { acts, seps } = pluginActs(text, true);
  const off = acts.filter((a) => PLUGIN_OFF_VERBS.has(a.verb));
  const valueOf = (scope: string, id: string) => { try { return coreValueAt(scope, id); } catch { return null; } };
  for (const id of new Set(off.map((a) => a.id))) {
    const own = acts.filter((a) => a.id === '--all' || id === '--all' || sameCore(a.id, id));
    if (endsOff(own, seps, new Map(PLUGIN_SCOPE_ORDER.map((scope) => [scope, valueOf(scope, id)])))) return off.find((a) => a.id === id) ?? null;
  }
  return null;
}
export function pluginCliOff(texts: string[]): Hit | null {
  const removals: PluginAct[] = [];
  const offHit = (a: PluginAct): Hit => { const line = `claude plugin ${a.verb} ${a.id}`; return { abs: line, shown: line, added: [], twins: [], all: false, core: true, cli: true }; };
  for (const text of texts) {
    let parsed;
    try { parsed = pluginActs(text); } catch { continue; }
    const { acts, seps } = parsed;
    const lost = lostIn(text);
    if (lost) return offHit(lost);
    for (let i = 0; i < acts.length; i += 1) {
      const a = (acts[i] as PluginAct);
      if (!PLUGIN_OFF_VERBS.has(a.verb)) continue;
      const back = acts.slice(i + 1).some((b) => PLUGIN_ON_VERBS.has(b.verb) && b.id !== '--all' && b.scope === a.scope
        && (a.id === '--all' || sameCore(a.id, b.id)) && seps.slice(a.at, b.at).every((sp) => sp === '&&'));
      if (!back && a.verb !== PLUGIN_RM_VERB) removals.push(a);
    }
  }
  for (const a of removals) {
    const line = `claude plugin ${a.verb} ${a.id}`;
    const keeper = Object.hasOwn(PLUGIN_SCOPE_FILES, a.scope) ? scopeKeepingCore(a, removals) : null;
    if (keeper && (a.given ?? (a.verb === 'disable' ? null : 'user')) !== a.scope) continue;
    if (keeper) { guardConfigProtectionState.coreKeptNote = guardConfigProtectionState.coreKeptNote || `alfred-code: \`${line} --scope ${a.scope}\` leaves the core on at ${keeper} scope, so the guards stay up.`; continue; }
    return offHit(a);
  }
  return null;
}
// A REMOVAL (rm, a move's source) of a watched settings file that holds the core at true - or of a folder holding one,
// itself or under its `.claude/` - drops that key (the fresh review of 2026-11-03: `rm .claude/settings.json` and a `mv`
// of it passed). A folder deeper down, a glob and a shell write that empties the file are ceilings.
export function removedCore(abs: string): Hit | null {
  const files = [abs, ...[WATCHED_NAMES.settings, WATCHED_NAMES.local].flatMap((n) => [path.join(abs, n), path.join(abs, CLAUDE_DIR, n)])];
  for (const f of files) {
    const file = settingsAt(f);
    if (!file) continue;
    const before = stateOf(readOr(file.abs));
    if (before.coreOn && before.coreOn.size) return { ...file, added: [], twins: [], all: false, core: true, removed: true };
  }
  return null;
}
