// docs-lint.mts - the full check of the doc files: the map, the orientation block, every section, the watch entries and this branch's overrides. Part of the docs engine, copied beside docs-command.mts (the 350-line cap).
// lint takes the instance's state as its first parameter (ctx): this part holds no state of its own.
import fs from 'node:fs';
import path from 'node:path';
import { BLOCK_BYTES, CAPTURE_STAMP, CONFLICT_MARKERS, COVERLESS_DOMAINS, HEAD_SNIFF_CHARS, HOOK_FOOTER, KNOWN_CEILINGS, MAP_KEYS, MAX_SECTION_CHARS, WRITE_PASS_MS } from './docs-constants.mts';
import { key, mapNames, overrideFiles, parseJson, slug } from './docs-base.mts';
import type { DocsCtx } from './docs-ctx.mts';
import { conflictRow, duplicateRow } from './docs-sections.mts';
import { domainDir, domains, mapDomain } from './docs-repo.mts';
import { docFiles, domainFiles, fileDomain, isMapFile, loadWatch, overlayDir, relKey, watchOf } from './docs-versioning.mts';
import { notOwnedOverride } from './docs-watch.mts';
import { shown } from './docs-write.mts';
import { isHistory, parse, sections } from './docs-read.mts';
import { orientationState, verifyBlock } from './docs-files.mts';
import { askRef, protectedRef } from './docs-refs.mts';

// A domain (a top-level folder under the docs root) limits every row to that domain: a capture told to fix its PROBLEM
// lines before its report could never meet that while another domain's row printed on every run. No domain keeps the
// whole-root answer. `part` splits the domain the map shares with the run book for the same reason: 'map' keeps the map's
// files (isMapFile), the ORIENTATION rows and the watch rows of 'architecture: ' entries - and the map's domain's newModule,
// which only the architecture part writes - 'no-map' every other row; a watch row naming no entry (a file that is not
// JSON, a top-level key) prints under both.
export function lint(ctx: DocsCtx, domain?: string | undefined, { part = null }: { part?: string | null } = {}): { problems: string[], notes: string[] } {
  const problems: string[] = [];
  const notes: string[] = [];
  if (domain && !domains(ctx).includes(domain)) return { problems: [`no domain '${domain}' under the docs root (domains: ${domains(ctx).join(', ') || 'none'})`], notes };
  const inScope = (d: string) => !domain || d === domain;
  const side = (isMap: boolean) => !part || (part === 'map') === isMap;
  const mtime = (p: string) => { try { return fs.statSync(p).mtimeMs; } catch { return NaN; } };
  const mapAt = mtime(path.join(ctx.DOCS, mapNames(mapDomain(ctx)).map));
  const sameWritePass = (f: string) => Math.abs(mtime(f) - mapAt) <= WRITE_PASS_MS;
  for (const f of docFiles(ctx)) {
    if (!inScope(fileDomain(ctx, f)) || !side(isMapFile(ctx, f))) continue;
    const raw = fs.readFileSync(f, 'utf8');
    if (CONFLICT_MARKERS.test(raw)) problems.push(conflictRow(relKey(ctx, f)));
    const hist = isHistory(ctx, f);
    const seen = new Map<string, number>();
    const secs = parse(ctx, f, raw);
    for (const s of secs) {
      if (!s.declaredId) problems.push(`section without an id: ${relKey(ctx, f)} '${s.heading}' - run docs.js seed-ids`);
      else if (seen.has(s.declaredId)) problems.push(duplicateRow(key(f), s.declaredId, seen.get(s.declaredId) as number, s.start));
      else seen.set(s.declaredId, s.start);
      if (!hist && s.ownChars > MAX_SECTION_CHARS) {
        // The map's Known ceilings is a register the build closes append rows to and the capture carries row for row
        // (capture-awareness references/architecture-doc-shapes.md): no run may split it, so the cap would be a PROBLEM row nothing can close (audit 2026-10-20
        // C27, 5e550027 / 5e550093: 7,858 then 10,171 chars, red on every capture). Its size stays visible as a note.
        if (s.declaredId === KNOWN_CEILINGS && isMapFile(ctx, f) && MAP_KEYS.includes(relKey(ctx, f))) notes.push(`${key(f)}#${KNOWN_CEILINGS} is ${s.ownChars} chars (a row register: carried row for row, exempt from the ${MAX_SECTION_CHARS} cap; 'docs.js ceilings --prune' moves its closed rows to history)`);
        else problems.push(`oversized section (${s.ownChars} chars, cap ${MAX_SECTION_CHARS}): ${key(f)}#${s.declaredId || slug(s.heading)} - split it`);
      }
    }
    // A file the architecture capture wrote in its latest pass (its `Captured:` stamp, written within WRITE_PASS_MS of the
    // map) owes `covers` lines by its shape, so a rewrite that dropped them is a PROBLEM that run can fix; a file it did
    // not touch, a human-authored one or another domain's keeps the note, since the capture may not rewrite it (audit
    // 2026-10-20 C27, 5e550091: five rewritten reference files closed on the note alone).
    if (!hist && secs.length && !COVERLESS_DOMAINS.has(fileDomain(ctx, f)) && !secs.some((s) => s.covers.length)) {
      if (isMapFile(ctx, f) && CAPTURE_STAMP.test(raw.slice(0, HEAD_SNIFF_CHARS)) && sameWritePass(f)) problems.push(`no section declares covers: ${relKey(ctx, f)} - the capture's shape gives every section a <!-- covers: --> line`);
      else notes.push(`no section declares covers: ${relKey(ctx, f)}`);
    }
  }
  // The ORIENTATION block is the map's own file (BLOCK_FILE, at the map's home), so another domain's scope never reads it.
  if (inScope(mapDomain(ctx)) && side(true)) {
    const name = path.basename(ctx.BLOCK_FILE);
    if (fs.existsSync(ctx.BLOCK_FILE)) {
      const bytes = fs.statSync(ctx.BLOCK_FILE).size;
      if (bytes > BLOCK_BYTES) problems.push(`${name} is ${bytes} bytes, cap ${BLOCK_BYTES} - every session pays for it`);
      for (const p of verifyBlock(ctx)) problems.push(`${name} ${p}`);
      const footer = fs.readFileSync(ctx.BLOCK_FILE, 'utf8').split('\n').filter((l) => HOOK_FOOTER.test(l)).length;
      if (footer) notes.push(`${name} repeats ${footer} line(s) of the session hook's own footer - delete them, the hook adds them`);
      if (orientationState(ctx) === 'provisional') notes.push(`${name} is provisional - a first-look scan the architecture capture replaces`);
    } else notes.push(`no ${name}: sessions start with no map`);
  }
  const w = loadWatch(ctx);
  // a bad entry is named by its index (watch[i]); its own kind says whose it is
  const rawEntries = (() => {
    if (domain === undefined) return [];
    try { const j = parseJson(fs.readFileSync(path.join(domainDir(ctx, domain), 'watch.json'), 'utf8')); return Array.isArray(j && j.watch) ? j.watch : []; }
    catch { return []; }
  })();
  const archKind = (k: unknown) => typeof k === 'string' && k.startsWith('architecture: ');
  const entryRow = (p: string) => { const m = /watch\[(\d+)\]/.exec(p); return !m || !part || side(archKind((rawEntries[Number(m[1])] || {}).kind)); };
  problems.push(...(domain ? watchOf(ctx, domain).problems.filter(entryRow) : w.problems));
  // Resolved through ALL THREE attempts the session hook makes (docs-session-ledger.mts resolveHit), in its order,
  // because lint is the arbiter three shipped skills tell an agent to obey: a PROBLEM line here gets a
  // watch entry edited or deleted, so an entry the hook resolves and lint calls missing instructs the repair
  // of correct configuration and silently ends the finish ask for that section.
  //   protectedRef(e.domain, id) - askRef can never see a section of a file the entry's OWN domain declares
  //     notOwned (that file is excluded from domainFiles, which is what makes the write refusal hold), so a
  //     watch entry naming one - the intended shape for a decisions domain - resolves only here.
  //   askRef(id) - the bare spelling, resolved the same way every reader does, through parseRef, rather
  //     than a bare-id Set membership check that would false-flag a qualified entry as missing.
  //   askRef(`${e.domain}/${id}`) - the domain-qualified fallback. A bare 'patterns#orders' is what every
  //     watch.json written before domains existed holds, and it turns AMBIGUOUS (parseRef throws, askRef
  //     catches and returns null) the moment a second domain owns a references/patterns.md of its own -
  //     which is ordinary, since every domain owns a references/ folder. The entry's own domain is what
  //     disambiguates it, exactly as it does at the hook.
  for (const e of [...w.watch, ...w.newModule.map((nm) => ({ kind: 'newModule', sections: nm.sections, domain: nm.domain }))]) {
    if (!inScope(e.domain) || !side(e.kind === 'newModule' ? e.domain === mapDomain(ctx) : archKind(e.kind))) continue;
    for (const id of e.sections) {
      if (protectedRef(ctx, e.domain, id) || askRef(ctx, id) || askRef(ctx, `${e.domain}/${id}`)) continue;
      problems.push(`${e.domain}/watch.json '${e.kind}' names a section that does not exist: ${id}`);
    }
  }
  const dir = overlayDir(ctx);
  if (dir) {
    // Declaring a file notOwned while this branch already overrides a section of it orphans that override
    // silently otherwise: the file drops out of domainFiles, so show/status/lint all go quiet about it and
    // nothing on this branch says the text left the corpus. A note, not a problem - nothing is broken or
    // lost, promote's own refusal (with working advice) is what actually stops the fold.
    for (const over of overrideFiles(dir)) {
      const orphan = notOwnedOverride(ctx, dir, over);
      if (orphan && inScope(orphan.domain)) notes.push(`this branch overrides a section of ${orphan.target}, which ${orphan.domain}/watch.json now declares notOwned - it will never fold; recover it by hand from ${shown(ctx, over)}`);
    }
    const own = (domain ? domainFiles(ctx, domain).filter((f) => side(isMapFile(ctx, f))) : docFiles(ctx)).flatMap((f) => sections(ctx, f).filter((s) => s.overrideOf));
    for (const { id } of own.filter((s) => s.conflict)) problems.push(`this branch's version of ${id} conflicts with mainline's newer text - docs.js show ${id} --conflict`);
    for (const { id } of own.filter((s) => s.orphan)) problems.push(`this branch overrides ${id}, which mainline removed`);
  }
  return { problems, notes };
}
