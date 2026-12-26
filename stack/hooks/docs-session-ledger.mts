// docs-session-ledger.mts - the untracked-at-start records, the subagent start and the section ledger: what was asked, what was rewritten, which section covers a file.
// A part of docs-session-command.mts.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'path';
import type { HookInput, Prelude, Docs, Hit, Resolved, AskRow, WarnRow } from './docs-session-types.mts';
import { layout } from './docs-session-base.mts';
import { createRequire } from 'node:module';
import { ASK_SECTIONS, SWEEP_MS } from './docs-session-constants.mts';
import { agentKey, docsOff, docsRootEnv, gitAnswered, gitSafe, gitTimeout, loadAgent, saveState, toPosix } from './docs-session-store.mts';
import { docsLogFile, emit, orientation } from './docs-session-record.mts';
import { integrityLine } from './docs-session-start.mts';
const require = createRequire(import.meta.url);
// What was untracked before the session began is not the session's change (pilot 3: ~150 files the harness left
// untracked drove 19 commit-gate denials, and one close committed them). The list is keyed by HEAD and written ONCE
// per HEAD: a resume, a compact start, a fresh-session hand-off and a /clear all find it and keep it, so the files an
// earlier session of the same change created stay that change's own; a commit moves HEAD and the next session takes a
// fresh snapshot. guard-ungated-commit.js reads the same key: out of the receipt's count, and a git add that would
// sweep one in is blocked unless the user names it. Root-relative, spelled as git lists them with core.quotePath=false,
// at most UNTRACKED_CAP paths (past it a path reads as the change's own), and a record past SWEEP_MS goes when the
// next one is written. Only a session's FIRST start (`source` startup, clear, or none) may take a snapshot, and it
// names the record it used in `untracked-session-<sid>`: a compact, resume or fork start (a fork carries the conversation
// it was made from, under a new id) reuses that record, or the one of this HEAD, and never
// snapshots, since a HEAD the session itself moved has no record yet and a snapshot then lists the session's own new
// files as pre-existing (audit 2026-10-10 C09, session 5e550025: 7 of its own files, and the commit guard would have
// blocked their git add). guard-ungated-commit.js reads the session's pointer first.
const UNTRACKED_CAP = 20000;
// workspace.json design, Section 1: each workspace record the chain read as not valid JSON - this project's own, a parent's,
// or the main checkout's for a linked worktree - named once at the main session's start, its path from this project.
// Fail-open: no layout, the switch off or any read error says nothing.
export function garbageRecordLines(input: HookInput, root: string): string[] {
  if (input.agent_id || !layout || typeof layout.workspaceOn !== 'function') return [];
  try {
    if (!layout.workspaceOn({ env: process.env, projectRoot: root })) return [];
    const start = layout.chainProjectOf(root);
    return (layout.workspaceChain(start).garbage || []).map((rel) => {
      const shown = path.relative(root, path.resolve(start, ...rel.split('/'))).split(path.sep).join('/');
      return `!! workspace: ${shown} is not valid JSON - this project's workspace links (inherited variables, the members' secret stores, the member-memory deny) are off until it is fixed by hand`;
    });
  } catch { return []; }
}
// 2.8.0: the untracked records and pointers are session scratch, <data root>/state/sessions/ (layout.mts); one an older hook
// left in the pre-2.8.0 <docs-path>/flow/ is still read, so a session it started keeps its record.
export function recordUntracked(input: HookInput, root: string): string {
  let file: string | undefined;
  let list: string[] | undefined;
  try {
    const legacyFlow = path.resolve(root, docsRootEnv(), 'flow');
    const find = (name: string): string => (layout ? layout.findState(root, 'sessions', name) : path.join(legacyFlow, name));
    const sid = String(input.session_id || '').replace(/[^\w.-]/g, '_');
    const pointer = sid ? `untracked-session-${sid}` : '';
    const later = input.source === 'compact' || input.source === 'resume' || input.source === 'fork';
    if (later && pointer) {
      try {
        const named = path.basename(fs.readFileSync(find(pointer), 'utf8').trim());
        if (named.startsWith('untracked-at-start-') && fs.existsSync(find(named))) file = find(named);
      } catch { /* no pointer - an older start, or none */ }
    }
    if (!file) {
      let head = '';
      try { head = execFileSync(...gitSafe(['rev-parse', '--verify', '-q', 'HEAD'], { cwd: root, timeout: gitTimeout() || 1, stdio: ['ignore', 'pipe', 'ignore'] })).toString().trim(); }
      catch (error) { if (!gitAnswered(error)) return ''; /* no commit yet, or no repo - ls-files below tells them apart */ }
      file = find(`untracked-at-start-${/^[0-9a-f]{7,64}$/.test(head) ? head : 'unborn'}`);
    }
    if (fs.existsSync(file)) list = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean);
    else if (later) return '';
    else {
      const out = execFileSync(...gitSafe(['-c', 'core.quotePath=false', 'ls-files', '--others', '--exclude-standard', '-z'],
        { cwd: root, timeout: gitTimeout() || 1, maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'ignore'] })).toString('utf8');
      // The stack's own files are never the change: the docs root, and the data root's state/ and statistics/.
      const own = [docsRootEnv(), ...(layout ? ['state', 'statistics'].map((d) => path.join(layout!.dataRoot(), d)) : [])]
        .map((d) => toPosix(path.relative(root, path.resolve(root, d)))).filter((d) => d && !d.startsWith('..'));
      const inDocs = (f: string): boolean => own.some((d) => f === d || f.startsWith(`${d}/`));
      list = out.split('\0').filter((f) => f && !f.includes('\n') && !inDocs(f)).slice(0, UNTRACKED_CAP);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, list.map((f) => `${f}\n`).join(''));
      sweepRecords(path.dirname(file));
    }
    if (pointer && !later) {
      const at = layout ? layout.statePath(root, 'sessions', pointer) : path.join(legacyFlow, pointer);
      fs.mkdirSync(path.dirname(at), { recursive: true });
      fs.writeFileSync(at, `${path.basename(file)}\n`);
    }
  } catch { return ''; }
  if (!list.length) return '';
  const rel = toPosix(path.relative(root, file));
  return `${list.length} path${list.length === 1 ? ' was' : 's were'} untracked when this change started (at this HEAD) - not its change: a commit stages ${list.length === 1 ? 'it' : 'them'} only when the user names ${list.length === 1 ? 'it' : 'them'} (${rel}).`;
}
export function sweepRecords(dir: string, now: number = Date.now(), { project = process.env.CLAUDE_PROJECT_DIR }: { project?: string | undefined } = {}) {
  try {
    // a state folder inside the project that a link takes outside it is never swept (hook-prelude.mts sweepStale)
    try { if ((require('./hook-prelude.mts') as Prelude).leavesProject(dir, project)) return; } catch { /* no prelude: swept as before */ }
    for (const f of fs.readdirSync(dir)) {
      if (!f.startsWith('untracked-at-start-') && !f.startsWith('untracked-session-')) continue;
      const full = path.join(dir, f);
      if (now - fs.statSync(full).mtimeMs > SWEEP_MS) fs.rmSync(full, { force: true });
    }
  } catch { /* a sweep never fails the start */ }
}
// Claude Code's own seats that write no project code: the orientation block is ~1-4KB they never use and the snapshot
// feeds an ask they never earn (deep hooks review 2026-10-16). A stack seat or general-purpose still gets both. The built-in
// `web-fetch` seat needs no entry: Claude Code runs SubagentStart hooks for it from managed settings only
// (code.claude.com/docs/en/hooks, 'SubagentStart').
const NO_DOCS_SEATS = new Set((['Explore', 'Plan', 'claude-code-guide', 'statusline-setup'] as (string | undefined)[]));
export function subagentStart(input: HookInput, root: string, docs: Docs) {
  if (NO_DOCS_SEATS.has(input.agent_type)) return;
  // The snapshot is what makes the finish ask possible, and it is NOT the orientation block: the block's switch
  // must not blind the ask, and the ask's switch must not cost a snapshot nobody will read.
  if (!docsOff('ask')) {
    const key = agentKey(input);
    const a = loadAgent(input.session_id, key);
    // Only the first start writes it: where two seats fold onto one key, the earlier snapshot keeps both their
    // changes in view instead of hiding the first agent's work behind the second's start.
    if (!a.snapshot) { try { a.snapshot = docs.snapshot(); } catch {} saveState(input.session_id, a, key); }
  }
  // A seat reads the same docs, so it is told the same repair line the session start carries (loading audit G8).
  if (!docsOff('block')) emit('SubagentStart', [...orientation(root, docs), integrityLine(docs)].filter(Boolean).join('\n'));
}
// A section ref is spelled three ways on the CLI ('patterns#orders', 'references/patterns#orders',
// 'patterns.md#orders'), all resolving to the same section, so the ledger and the ask are compared in one spelling.
const normRef = (ref: unknown): string => {
  const i = String(ref).indexOf('#');
  return i < 0 ? '' : `${path.basename(String(ref).slice(0, i), '.md')}#${String(ref).slice(i + 1)}`;
};
// The rows we are looking for were appended seconds ago, by the agent we just blocked, so the END of the file is
// where they are - and a ledger that has run for months is not read into memory to answer that.
const LEDGER_TAIL = 256 * 1024;
// One window of the ledger, newest rows last. Returns whether it reached back PAST the ask: a window that did not is
// a window that may have cut the answer off, which is the only reason to read more.
function scanLedger(file: string, size: number, len: number, since: string, want: Set<string>, done: Set<string>): boolean {
  let reachedOlder = len >= size;
  const buf = Buffer.alloc(len);
  const fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, buf, 0, len, size - len); } finally { fs.closeSync(fd); }
  for (const line of buf.toString('utf8').split('\n')) {
    if (!line) continue;
    // The first line of a tail is usually the back half of a row - it parses as nothing and is skipped.
    let row; try { row = JSON.parse(line); } catch { continue; }
    if (String(row.at) < since) { reachedOlder = true; continue; }
    if (row.event === 'doc-set' && want.has(normRef(row.ref))) done.add(normRef(row.ref));
  }
  return reachedOlder;
}
// What the agent DID about the ask is a fact the engine already records: `docs.js set` writes a doc-set row naming
// the section it wrote. That is read here instead of the agent's prose, which says what it MEANT and can say the
// opposite of what happened - a refusal quoting the phrase it is declining, a finished rewrite closing in its own
// words. Only a set at or after the ask counts: a rewrite from before it answers a different question.
export function setsSince(root: string, since: string, ids: string[]): string[] {
  const want = new Set(ids.map(normRef));
  if (!want.size || !since) return [];
  const done: Set<string> = new Set();
  // statistics/ first, then the pre-2.8.0 log under the docs root, which an older docs.js copy still writes until the
  // update moves the folders - a set logged in either answers the ask
  for (const file of new Set([docsLogFile(root), path.join(path.resolve(root, docsRootEnv()), 'docs-log.jsonl')])) {
    try {
      const size = fs.statSync(file).size;
      const len = Math.min(size, LEDGER_TAIL);
      // The tail is read first, and widened to the whole file only when every row in it was NEWER than the ask - the
      // one case where the set can still lie further back, and the one case where a window would otherwise report a
      // rewrite that happened as a section nobody touched.
      if (!scanLedger(file, size, len, since, want, done) && len < size) scanLedger(file, size, size, since, want, done);
    } catch {}
  }
  return ids.filter((id) => done.has(normRef(id)));
}
// U27-1 (usage audit 2026-11-03): a section `docs.js set` rewrote AFTER the change that hits it, this session, is already
// answered - the Stop ask named one the model had just rewritten. The newest doc-set row per section, from the ledger
// tail (a set further back is no answer to this change); compared with the newest write of the files the ask is about,
// so a set made between two changes leaves the section asked, the safe direction.
export function setAfter(root: string, files: string[]): (id: string) => boolean {
  let changedAt = 0;
  for (const f of files) { try { changedAt = Math.max(changedAt, fs.statSync(path.join(root, f)).mtimeMs); } catch { /* gone */ } }
  if (!changedAt) return () => false;
  const newest: Map<string, number> = new Map();
  for (const file of new Set([docsLogFile(root), path.join(path.resolve(root, docsRootEnv()), 'docs-log.jsonl')])) {
    try {
      const size = fs.statSync(file).size;
      const len = Math.min(size, LEDGER_TAIL);
      const buf = Buffer.alloc(len);
      const fd = fs.openSync(file, 'r');
      try { fs.readSync(fd, buf, 0, len, size - len); } finally { fs.closeSync(fd); }
      for (const line of buf.toString('utf8').split('\n')) {
        let row; try { row = JSON.parse(line); } catch { continue; }
        const at = Date.parse(row && row.event === 'doc-set' ? row.at : '');
        if (Number.isFinite(at) && at > (newest.get(normRef(row.ref)) || 0)) newest.set(normRef(row.ref), at);
      }
    } catch { /* no ledger */ }
  }
  return (id) => (newest.get(normRef(id)) || 0) >= changedAt;
}
// A SEPARATE signal, never the outcome: whether the agent gave the ask's own words as its answer. The phrase has to
// BE the reply - a line of its own, bare or quoted or bulleted - so a sentence that merely contains it, which is how
// an agent declines ("I cannot truthfully reply 'docs ok'"), is not read as saying it.
const DOCS_OK_LINE = /^[\s>*_`'"-]*docs ok[\s.!*_`'"]*$/i;
export const saidDocsOk = (text: unknown): boolean => String(text == null ? '' : text).split(/\r?\n/).some((l) => DOCS_OK_LINE.test(l));
// A watch.json entry's sections are stored verbatim, and watchHits tags every hit with the domain that entry
// came from. Two domains can declare the exact same bare spelling ('patterns#orders'), each meaning its OWN
// file - so resolving is done per hit, never by flattening every hit's ids into one Set first (that dedupe is
// what used to let one domain's watch entry collapse onto another's, or drop an id neither of them meant).
// docs.protectedRef is tried FIRST, scoped to the hit's OWN domain: a domain's own notOwned file drops out of
// domainFiles entirely, so a bare id that names it can resolve UNIQUELY to a different domain's same-named
// file instead of being flagged ambiguous - the qualified fallback below never even runs in that case,
// because the bare form already (wrongly) succeeds. Checking the hit's own domain for a protected match before
// any bare resolution runs closes that hole: a hit is never answered by a different domain's file. Only once
// protectedRef says no does the ordinary bare-then-qualified resolution run, unchanged from before - bare
// first is still safe there, since a bare key that is genuinely ambiguous between two ordinary (non-protected)
// files still throws in parseRef and askRef still catches it, same as always.
function resolveHit(docs: Pick<Docs, 'askRef' | 'protectedRef'>, h: Hit, id: string): Resolved {
  // Guarded like askRef's own callers below: an older docs.js copy beside this hook has no protectedRef
  // at all, and the safe degradation there is the resolution this file already had, not a thrown error.
  const warn = typeof docs.protectedRef === 'function' ? docs.protectedRef(h.domain, id) : null;
  if (warn) return { warn };
  const ask = docs.askRef(id) || docs.askRef(`${h.domain}/${id}`);
  return ask ? { ask } : null;
}
// Two pools, not one: an ask offers a rewrite, a warning offers none, and they must never compete for the
// same slots - a warning that lost its place to an ask which merely sorted earlier would be the exact
// silence this task exists to end. Filled by ROUND-ROBIN across hits (one id per hit per pass) rather than
// the straight walk this replaced, which let the first hit - hits arrive in domain-alphabetical order - fill
// every slot in a pool before a later domain's hit was ever tried; measured with four domains, only the
// first plus one more ever got named. Round-robin means no domain is starved purely by where its name
// sorts. Each pool is still capped at `limit` on its own. Deduped on the RESOLVED ref's id, not the raw
// watch.json spelling, since two domains' identical bare spellings resolve to two different final refs.
// A queue is one watch ENTRY, not one domain, so this also reorders sections within a single domain once
// it has more than one matching entry - deliberately kept, not a side effect to undo: breadth across
// entries (naming more DIFFERENT decisions) is worth more at the cap than depth into the one that sorted
// first. A project with only one matching entry per hit sees no change at all.
// A section whose own text names a file a watch entry hit, verbatim, answers before the entries' sections (audit
// 2026-10-10 C23, session 5e550023): each is a queue of its own ahead of theirs, so the round-robin below takes it
// first. Only the files already hit are matched, so the ask fires exactly when it did before.
export function namedFirst(docs: Docs, hits: Hit[], keep: (hit: { id: string, domain: string, files: string[] }) => boolean = () => true): Hit[] {
  if (typeof docs.namingSections !== 'function') return hits;
  let named = [];
  try { named = docs.namingSections(hits.flatMap((h) => h.files), ASK_SECTIONS, keep); } catch { return hits; }
  return [...named.map((n) => ({ kind: 'names the file', files: n.files, sections: [n.id], domain: n.domain })), ...hits];
}
// A RECOMPUTED domain's sections (docs.js recomputed: rewritten from the code at each capture, so reading one is no
// orientation and a seat never answers for one). Each reader is guarded, so an older engine reads every domain durable.
export const isRecomputedDomain = (docs: Docs, d: string): boolean => { try { return typeof docs.recomputed === 'function' && docs.recomputed(d); } catch { return false; } };
export const isRecomputedRef = (docs: Docs, ref: string): boolean => { try { return typeof docs.refRecomputed === 'function' && docs.refRecomputed(ref); } catch { return false; } };
export const durableOf = (docs: Docs): string[] => (typeof docs.durableDomains === 'function' ? docs.durableDomains() : docs.domains());
export function durableDocFiles(docs: Docs): string[] {
  const dirs = durableOf(docs).map((d) => docs.domainDir(d));
  return docs.docFiles().filter((f) => dirs.some((d) => !path.relative(d, f).startsWith('..')));
}
// The close ask's two pools: the durable sections first, up to the cap, then the recomputed ones in the slots left -
// a weakness section never takes a durable section's place, whichever names the file. `rcHits` is the recomputed
// pool's own hit list (the close adds the seats' files to it); a section is placed by the domain its ref resolves to.
export function askPools(docs: Docs, hits: Hit[], limit: number, exclude: (id: string) => boolean = () => false, rcHits: Hit[] = hits): { asks: AskRow[], warnings: WarnRow[] } {
  const durable = sectionRefs(docs, namedFirst(docs, hits, (n) => !isRecomputedDomain(docs, n.domain)), limit, (id) => exclude(id) || isRecomputedRef(docs, id));
  const left = limit - durable.asks.length;
  if (left <= 0 || !rcHits.length) return durable;
  const rc = sectionRefs(docs, namedFirst(docs, rcHits, (n) => isRecomputedDomain(docs, n.domain)), left, (id) => exclude(id) || !isRecomputedRef(docs, id));
  return { asks: [...durable.asks, ...rc.asks], warnings: [...durable.warnings, ...rc.warnings].slice(0, limit) };
}
export function sectionRefs(docs: Pick<Docs, 'askRef' | 'protectedRef' | 'notOwnedOf' | 'unowned'>, hits: Hit[], limit: number, exclude: (id: string) => boolean = () => false): { asks: AskRow[], warnings: WarnRow[] } {
  const seenAsk: Set<string> = new Set();
  const seenWarn: Set<string> = new Set();
  const asks: AskRow[] = [];
  const warnings: WarnRow[] = [];
  const queues = hits.map((h) => ({ h, ids: [...h.sections] }));
  // Almost no install declares notOwned anywhere, so almost no run can ever fill the warning pool - and
  // resolveHit's fallback, askRef, walks allSections() (every doc file, re-read and re-parsed) on every
  // call. Without knowing that up front, `warnings.length < limit` never goes false when warnings stay 0
  // forever, so the loop below keeps draining every remaining id - one full walk each - just to keep
  // confirming what this one cheap check (one domain's declared list, not a file read) already knows.
  // Measured in isolation (30 doc files x 15 sections, 30 watch ids offered, cap 3, no domain declaring
  // notOwned): the old shape called resolveHit all 30 times (42.6ms median); this one stops at 3, the same
  // 3 asks it always found (4.2ms median) - a ~10x cut, growing with corpus size since each stopped call
  // was its own full walk.
  // notOwnedOf, not unowned: the cheap pre-check must read the SAME list the warning itself matches on
  // (protectedRef -> notOwnedOf), which is what a domain DECLARED plus the defaults (NOT_OWNED_DEFAULTS: the map's orientation block).
  // Reading the declared list alone made this say 'no domain can warn' where the effective list still can,
  // and the loop then stops before a warning the expensive path would have produced - one idea spelled twice,
  // with the optimisation holding the shorter spelling. Guarded like resolveHit above: an older docs.js copy
  // beside this hook exports no notOwnedOf, and the safe degradation there is the declared list it does have.
  const effectiveNotOwned = (d: string): string[] => (typeof docs.notOwnedOf === 'function' ? docs.notOwnedOf(d) : docs.unowned(d));
  const canWarn = [...new Set(queues.map((q) => q.h.domain))].some((d) => { try { return effectiveNotOwned(d).length > 0; } catch { return true; } });
  let more = true;
  while (more && (asks.length < limit || (canWarn && warnings.length < limit))) {
    more = false;
    for (const q of queues) {
      // the round stops at the cap too: it resolved every hit's next id first, so ~300 hits cost the Stop ask its
      // timeout (137 / 738 / 2,261ms at 1 / 30 / 100 hits, audit 2026-10-08)
      if (asks.length >= limit && !(canWarn && warnings.length < limit)) break;
      if (!q.ids.length) continue;
      more = true;
      const resolved = resolveHit(docs, q.h, (q.ids.shift() as string));
      if (!resolved) continue;
      if (resolved.warn) {
        if (warnings.length >= limit || seenWarn.has(resolved.warn.id) || exclude(resolved.warn.id)) continue;
        seenWarn.add(resolved.warn.id);
        warnings.push(resolved.warn);
      } else {
        if (asks.length >= limit || seenAsk.has(resolved.ask.id) || exclude(resolved.ask.id)) continue;
        seenAsk.add(resolved.ask.id);
        asks.push(resolved.ask);
      }
    }
  }
  return { asks, warnings };
}
