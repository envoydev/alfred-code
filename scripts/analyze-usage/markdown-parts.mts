// the pieces the markdown report is built from.

import path from 'node:path';
import * as conformanceLib from '../conformance.mts';
import * as skillComplyLib from '../skill-comply.mts';
import { errorText } from '../core/values.mts';
import { cell } from './format.mts';
import { installedDuring } from './inventory-disk.mts';
import { installedCell, inventoryLayers, type InventoryUse, onDiskNote, usedCell } from './inventory-use.mts';
import type { Conformance, HookLog, Stats, TimeWindow } from './types.mts';

// ---------- markdown report skeleton ----------
// --report-md emits the per-session report SKELETON: every table is machine-written,
// so a report author cannot misquote the numbers (measured: 5 wrong claims across 4
// hand-written session reports, each a prose restatement of tool output). The FILL IN
// sections at the end are the only judgment surface.

// The versions the tool-usage ledger's rows name, in the order they ran: `v2.2.2 on 40 of 40 rows`, a mid-session update
// as two spans. Null when no row carries one (no ledger, or a hook older than the field).
export function ledgerVersionText(hookLog: HookLog | null | undefined): string | null {
  const vs = Object.entries((hookLog && hookLog.versions) || {}).sort((a, b) => String(a[1].firstTs || '').localeCompare(String(b[1].firstTs || '')));
  if (!vs.length) return null;
  const span = (r: { firstTs: string | null; lastTs: string | null }): string => (vs.length > 1 && r.firstTs && r.lastTs ? ` (${r.firstTs} → ${r.lastTs})` : '');
  return vs.map(([ver, r]) => `v${ver} on ${r.rows} of ${hookLog?.rows} rows${span(r)}`).join(', ');
}

// The vintage block: machine-written, so 'the session broke rule X' is checked against the text
// the session LOADED instead of the text on disk today.
export function vintageMarkdown(invUse: InventoryUse | null | undefined, main: Stats, out: string[], hookLog: HookLog | null | undefined): void {
  const v = invUse && invUse.vintage;
  const ledgerVer = ledgerVersionText(hookLog);
  out.push('## Session vintage', '');
  out.push('_The install this session ran on, not the one on disk today. Every claim that the session broke a rule, skipped a step or ignored a clause is checked against THESE rows: a `DIFFERS` row means the current source is not what the session read, and the claim must quote the loaded body instead._', '');
  out.push('| | |', '|---|---|');
  out.push(`| Session ran | ${main.firstTs || '?'} → ${main.lastTs || '?'}${main.ccVersion ? ` (Claude Code ${main.ccVersion}, the transcript's own \`version\`)` : ''} |`);
  const st = v && v.stamp;
  if (st) {
    const when = st.installed || '?';
    const rel = st.installed && main.lastTs ? (st.installed > main.lastTs ? 'INSTALLED AFTER this session - what is on disk was never what this session loaded'
      : installedDuring(st.installed, main.firstTs, main.lastTs) ? `INSTALLED DURING this session at ${st.installed} - rows before it ran on the prior install` : 'installed before this session ran') : 'install date unknown';
    out.push(`| Stack install | v${st.version || '?'} (${st.sha ? st.sha.slice(0, 12) : 'sha unknown'}), stamped ${when} - ${rel} |`);
  } else if (ledgerVer) {
    out.push('| Stack install | no `alfred-code.stamp` reachable - the Stack loaded row names the version this session\'s hooks ran from |');
  } else {
    out.push('| Stack install | no `alfred-code.stamp` reachable - the install version this session loaded is UNKNOWN, do not assume today\'s |');
  }
  // Written by the instrumentation hook on each call, from the plugin it ran from - so it holds when the stamp is gone
  // or post-dates the session (audit 2026-10-11 SD14, session 5e550026).
  if (ledgerVer) out.push(`| Stack loaded | ${ledgerVer} - the tool-usage ledger's \`version\`, read by the hook from the install it ran from |`);
  out.push(`| Inventory source | ${(v && v.inventoryWhy) || (invUse && invUse.source.skills_agents_rules) || '-'} |`, '');
  const rows = (v && v.rows) || [];
  if (!rows.length) {
    out.push('_No skill or slash-command run in this session, so there is no body to compare._', '');
    return;
  }
  out.push('| skill / command run | how | body the session loaded | current source | verdict |', '|---|---|---|---|---|');
  for (const r of rows) {
    out.push(`| ${r.name} | ${r.how} | ${r.loadedChars != null ? `${r.loadedChars} chars` : '-'} | ${r.currentChars != null ? `${r.currentChars} chars` : (r.file || '-')} | ${r.verdict} |`);
  }
  out.push('');
}

export function inventoryMarkdown(invUse: InventoryUse | null | undefined, out: string[]): void {
  if (!invUse) return;
  const many = invUse.source.sessions > 1;
  out.push('## Inventory vs use', '');
  out.push(`_Inventory source: skills/agents/rules from ${invUse.source.skills_agents_rules}; plugins from ${invUse.source.plugins}; MCP from ${invUse.source.mcps}._`, '');
  out.push(`_The installed set is resolved PER SESSION from that session's own \`cwd\`, so \`installed\` reads K of the ${invUse.source.sessions} session(s) this run covered and a name nothing installed is never reported as unused._`, '');
  out.push('_Every row is an artifact an install HAS. A path-scoped rule is scored from the transcript records that name it (a `nested_memory` attach, guard-read-whole-file\'s shell-route notice) and by a glob proxy over the files the session touched; an always-on rule is in every prompt, so its use is not observable at all. A plugin counts as installed only in the sessions a registry record reaches (its scope, project, install date and enable) or that loaded or used it; a hook scores from the rows naming its command, so one that only adds context is not observable; and a catalog-sourced row proves the stack ships the artifact, never that this project installed it._', '');
  for (const L of inventoryLayers(invUse)) {
    if (!L.rows) continue;
    out.push(`### ${L.label.charAt(0).toUpperCase()}${L.label.slice(1)} (used ${L.usedInstalled} of ${L.total} installed${onDiskNote(L, true)}${L.observedOnly ? `, +${L.observedOnly} used but in no inventory the run could read` : ''})`, '');
    if (L.used.length) {
      out.push('| name | source | installed | used | how | first use |', '|---|---|---|---|---|---|');
      for (const r of L.used) out.push(`| ${r.name} | ${r.source} | ${installedCell(r)} | ${usedCell(r)} | ${r.how.join(', ')} | ${r.firstUse || ''} |`);
      out.push('');
    }
    if (L.notObservable.length) out.push(`> always-on - in every prompt, use not observable (${L.notObservable.length}): ${L.notObservable.join(', ')}`, '');
    if (L.unused.length) out.push(`> ${many ? 'never used' : 'unused'} (${L.unused.length}): ${L.unused.join(', ')}`, '');
  }
}
// The Conformance section: each claim the stack makes, graded by conformance.mts. The verdict cites these rows; it never
// recounts them. One parse of the session, its seats and the state the claims read (data/ beside the transcript, else
// --data-root), graded against meta/conformance.json and every expect.json.
export function conformanceOf(transcript: string, { dataRoot, hookBlocks, window }: { dataRoot?: string | null | undefined; hookBlocks?: string | null | undefined; window?: TimeWindow | null | undefined } = {}): Conformance {
  const started = Date.now();
  try {
    const whole = conformanceLib.loadBundle(transcript, { ...(dataRoot ? { dataRoot } : {}), ...(hookBlocks ? { hookBlocks } : {}) });
    // a windowed report grades the span it reports, never the whole session around it
    const bundle = window ? conformanceLib.windowBundle(whole, window.from, window.to) : whole;
    const claims = conformanceLib.loadClaims();
    const rows = conformanceLib.gradeClaims(bundle, claims).flatMap((g, i) => { const cl = claims[i]; return cl ? [{ ...g, claim: cl.claim, source: cl.source.file, evidence: conformanceLib.evidenceOf(cl) }] : []; });
    const steps: { skill: string; step: string; windows: number; pass: number; fail: number; skip: number }[] = [];
    for (const skill of skillComplyLib.listSkills()) {
      let expect: import('../conformance.mts').Expectation;
      try { expect = skillComplyLib.loadExpectation(skill).data; } catch { continue; }   // check 52 reports a broken file; the report skips it
      const graded = conformanceLib.gradeSession(bundle.session.main, expect);
      if (!graded.length) continue;
      for (const s of expect.steps) {
        const vs = graded.map((w) => w.result.steps.find((x) => x.id === s.id)?.verdict);
        const pass = vs.filter((v) => v === 'PASS').length, fail = vs.filter((v) => v === 'FAIL').length;
        steps.push({ skill, step: s.id, windows: graded.length, pass, fail, skip: vs.length - pass - fail });
      }
    }
    return { rows, steps, dataRoot: bundle.dataRoot, hookBlocks: hookBlocks ? path.resolve(hookBlocks) : null, ...(window ? { window: { from: window.fromStr || null, to: window.toStr || null } } : {}), ms: Date.now() - started };
  } catch (err) {
    return { error: errorText(err), ms: Date.now() - started };
  }
}
export function conformanceSection(c: Conformance): string[] {
  const out = ['## Conformance - expected vs observed (machine-written)', ''];
  if (c.error !== undefined) return [...out, `_Not computed: ${cell(c.error)} - no claim is graded, so none may be cited as held._`, ''];
  out.push('_Each claim the stack makes, graded over this session by `scripts/conformance.mts`: `applied` counts the windows it opened, each `held`, `violated` or `not visible` (its evidence absent - never read as held). The verdict cites these rows; it never recounts them._', '');
  out.push('| id | area | claim | source | applied | held | violated | not visible | missing | locators |', '|---|---|---|---|---|---|---|---|---|---|');
  for (const r of c.rows) {
    const src = `\`${r.source}\`${Array.isArray(r.evidence) ? ` (state: ${r.evidence.join(', ')})` : ''}`;
    out.push(`| ${r.id} | ${r.area} | ${cell(r.claim)} | ${cell(src)} | ${r.applied}${r.partial ? ` (${r.partial} across a compaction)` : ''} | ${r.held} | ${r.violated} | ${r.notVisible} | ${cell(r.missing)} | ${cell(r.locators.join('; '))} |`);
  }
  out.push('');
  if (c.steps.length) {
    out.push('| skill | step | windows | pass | fail | skip |', '|---|---|---|---|---|---|');
    for (const s of c.steps) out.push(`| ${s.skill} | ${s.step} | ${s.windows} | ${s.pass} | ${s.fail} | ${s.skip} |`);
    out.push('');
  } else out.push('_No skill with a `meta/skill-comply/` expectation opened a window in this session._', '');
  const root = c.dataRoot ? `data root \`${c.dataRoot}\`` : 'no data root (no `--data-root`, no `data/` beside the transcript) - every state claim reads not visible';
  const span = c.window ? `; windowed: ${c.window.from || 'start'} → ${c.window.to || 'end'}` : '';
  out.push(`_Graded in ${c.ms} ms; ${root}${c.hookBlocks ? `; hook-blocks \`${c.hookBlocks}\`` : ''}${span}._`, '');
  return out;
}
