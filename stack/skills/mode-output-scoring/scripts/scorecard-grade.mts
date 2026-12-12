// scorecard-grade.mts - the arithmetic of `grade`: the rubric, the seal, the check rows and the findings of a score file, and its total and verdict.
import crypto from 'node:crypto';
import type { BadGrade, CheckRow, Finding, GradeInput, GradeResult, Rubric, RubricCheck } from './scorecard-types.mts';
import { BLOCKER_CAP, FIELDS, ITEM_RE, LABEL_RE, LEAD_RE, NEEDS_RE, TAG_RE } from './scorecard-constants.mts';
import { present } from './scorecard-values.mts';

// The rubric's first fenced json block: { output, checks: { <id>: { points, na } } }, the points summing to 100 (within
// a double's rounding, so twelve checks of 8.34 and 8.33 pass).
export function parseRubric(text: unknown): Rubric {
  const m = /```json[^\n]*\n([\s\S]*?)\n```/.exec(String(text));
  if (!m) throw new Error('no fenced json block');
  const data: { output?: unknown; checks?: Record<string, { points?: unknown; na?: unknown } | null> } | null = JSON.parse(m[1] ?? '');
  if (!data || typeof data.checks !== 'object' || data.checks === null || !Object.keys(data.checks).length) throw new Error('no checks');
  const checks: Record<string, RubricCheck> = {};
  let sum = 0;
  for (const [id, c] of Object.entries(data.checks)) {
    if (!c || typeof c.points !== 'number' || !(c.points > 0)) throw new Error(`check ${id} has no points`);
    checks[id] = { points: c.points, na: typeof c.na === 'string' && c.na.trim() ? c.na : null };
    sum += c.points;
  }
  if (Math.abs(sum - 100) >= 1e-9) throw new Error(`the points sum to ${sum}, not 100`);
  return { output: data.output, checks };
}

export const sealOf = (body: unknown): string => crypto.createHash('sha256').update(String(body), 'utf8').digest('hex');

// Line 1 is the seal or the self line; the body is everything after line 1's newline, the bytes the seal covers.
function readScoreFile(text: unknown): { seal: string | null; self: string | null; body: string } {
  const s = String(text);
  const nl = s.indexOf('\n');
  const first = (nl < 0 ? s : s.slice(0, nl)).replace(/\r$/, '');
  const seal = /^seal: sha256 ([0-9a-f]{64})$/.exec(first);
  const self = /^self: (.*\S.*)$/.exec(first);
  return { seal: seal?.[1] ?? null, self: self?.[1]?.trim() ?? null, body: nl < 0 ? '' : s.slice(nl + 1) };
}

// The lines of the `## <name>` section, up to the next heading of level one or two; null when there is none.
function section(body: string, name: string): string[] | null {
  const lines = body.split(/\r?\n/);
  const head = new RegExp(`^##\\s+${name}\\b`, 'i');
  const start = lines.findIndex((l) => head.test(l.trim()));
  if (start < 0) return null;
  const end = lines.findIndex((l, i) => i > start && /^#{1,2}\s/.test(l));
  return lines.slice(start + 1, end < 0 ? lines.length : end);
}

// The `## Checks` rows: the id (cell 1), the result (cell 2) and the evidence - the rest re-joined with `|`, the
// trailing pipe dropped - so a quote holding a pipe stays one cell.
function readRows(lines: string[] | null): CheckRow[] {
  const rows: CheckRow[] = [];
  for (const raw of lines || []) {
    const line = raw.trim();
    if (!line.startsWith('|')) continue;
    const cells = line.slice(1).replace(/\|$/, '').split('|');
    if (cells.length < 2 || cells.every((c) => /^\s*:?-+:?\s*$/.test(c))) continue;
    const [firstCell = '', secondCell = ''] = cells;
    const id = firstCell.replace(/[*`]/g, '').trim();
    if (/^id$/i.test(id)) continue;
    rows.push({ id, result: secondCell.replace(/[*`]/g, '').trim().toLowerCase(), evidence: cells.slice(2).join('|').trim() });
  }
  return rows;
}

const fieldOf = (label: string): string => (/^failure/i.test(label) ? 'Failure' : label.charAt(0).toUpperCase() + label.slice(1).toLowerCase());

// The `## Findings` items: one runs from its `- [<SEVERITY>]` line to the next item or heading, so sub-bullets count.
// `stray` holds the lines that read as a BLOCKER or MATERIAL no item took, so the grade can refuse them (exit 2).
function readFindings(lines: string[]): { stray: string[]; items: Finding[] } {
  const items: { severity: string; head: string; text: string }[] = [];
  const stray: string[] = [];
  let current: { severity: string; head: string; text: string } | null = null;
  for (const line of lines) {
    const m = ITEM_RE.exec(line);
    if (m) { current = { severity: (m[1] ?? '').toUpperCase(), head: m[2] ?? '', text: m[2] ?? '' }; items.push(current); continue; }
    if (LEAD_RE.test(line) || (!current && TAG_RE.test(line))) stray.push(line.trim());
    if (/^#{1,6}\s/.test(line)) { current = null; continue; }
    if (current) current.text += `\n${line}`;
  }
  return { stray, items: items.map((item, i) => {
    const labels = [...item.text.matchAll(LABEL_RE)];
    const have = new Set(labels.map((l) => fieldOf(l[1] ?? '')));
    const idm = /^\**([A-Za-z]{1,3}\d+)\**[.:)]?\s*/.exec(item.head);
    const rest = idm ? item.head.slice(idm[0].length) : item.head;
    const cut = rest.search(LABEL_RE);
    const fix = labels.filter((l) => fieldOf(l[1] ?? '') === 'Fix').pop();
    return {
      id: idm?.[1] ?? `${item.severity.charAt(0)}${i + 1}`,
      severity: item.severity,
      title: (cut < 0 ? rest : rest.slice(0, cut)).replace(/\*\*/g, '').replace(/[\s.:;,-]+$/, '').trim(),
      missing: FIELDS.filter((f) => !have.has(f)),
      needs: fix ? [...item.text.slice(fix.index).matchAll(NEEDS_RE)].map((n) => n[1]).filter((n): n is string => Boolean(n)) : [],
      closable: fix ? /\[closable\]/i.test(item.text.slice(fix.index)) : false,
    };
  }) };
}

export function grade({ scoreText, rubric, level = 80, self = false }: GradeInput): GradeResult {
  const bad = (exit: 2 | 3, why: string): BadGrade => ({ exit, why, total: null, verdict: null, blockers: 0, open: [], fixable: [], flipped: [], ceiling: null, needs: [], discarded: [], findings: [] });
  const file = readScoreFile(scoreText);
  if (self) {
    if (file.self === null) return bad(3, '--self needs a score file whose first line is `self: <reason>`');
  } else if (file.self !== null) return bad(3, 'a self grade - grade it with --self');
  else if (file.seal === null) return bad(3, 'no seal line - the grade did not come through the seat\'s hand-back');
  else if (sealOf(file.body) !== file.seal) return bad(3, 'the seal does not match the body - the score file was edited after the seat returned it');

  const ids = Object.keys(rubric.checks);
  const rows = new Map<string, CheckRow>();
  for (const r of readRows(section(file.body, 'Checks'))) {
    if (!Object.hasOwn(rubric.checks, r.id)) return bad(2, `unknown check id ${r.id}`);
    if (rows.has(r.id)) return bad(2, `two rows for ${r.id}`);
    rows.set(r.id, r);
  }
  const absent = ids.filter((id) => !rows.has(id));
  if (absent.length) return bad(2, `no row for ${absent.join(', ')}`);
  const findingLines = section(file.body, 'Findings');
  if (findingLines === null) return bad(2, 'no ## Findings section');

  let met = 0;
  let closable = 0;
  const flipped: string[] = [];
  const rowNeeds: string[] = [];
  for (const id of ids) {
    const { result, evidence } = present(rows.get(id));
    const check = present(rubric.checks[id]);
    let ok = false;
    if (result === 'yes') { if (/[\p{L}\p{N}]/u.test(evidence)) ok = true; else flipped.push(id); }
    else if (result === 'n/a' || result === 'na') { if (check.na) ok = true; else flipped.push(id); }
    if (ok) { met += check.points; continue; }
    if (/\[closable\]/i.test(evidence)) closable += check.points;
    for (const n of evidence.matchAll(NEEDS_RE)) if (n[1]) rowNeeds.push(n[1]);
  }

  const { items: findings, stray } = readFindings(findingLines);
  if (stray.length) return bad(2, `a severity no finding item carries - write it as \`- [<SEVERITY>] <id> <title>. Failure: ...\`: ${stray[0]?.slice(0, 80)}`);
  const kept = findings.filter((f) => !f.missing.length);
  const blockers = kept.filter((f) => f.severity === 'BLOCKER');
  let total = Math.round(met);
  let ceiling = Math.round(met + closable);
  if (blockers.length) total = Math.min(total, BLOCKER_CAP);
  if (blockers.some((f) => f.needs.length)) ceiling = Math.min(ceiling, BLOCKER_CAP);
  // The user's pick of 2026-12-09: a SELF grade never passes. Its total stops at level - 1, so the verdict is always fail
  // and the draft waits for the user's approval or an independent grade. The ceiling stays as computed, so a low SELF
  // grade with room keeps its fix offer; only a held one (its uncapped total reached the level) has nothing to climb.
  const selfHeld = self && total >= level && !blockers.length;
  if (self) total = Math.min(total, level - 1);
  if (selfHeld) ceiling = Math.min(ceiling, level - 1);
  const verdict = total >= level && !blockers.length ? 'pass' : 'fail';
  return {
    exit: verdict === 'pass' ? 0 : 1,
    total,
    verdict,
    blockers: blockers.length,
    blocked: blockers.map((f) => f.title),
    open: kept.filter((f) => f.severity === 'MATERIAL').map((f) => f.title),
    // the MATERIALs whose Fix the author can close from what the seat had - what the fix-on-pass offer names
    fixable: kept.filter((f) => f.severity === 'MATERIAL' && f.closable).map((f) => f.title),
    flipped,
    ceiling,
    selfHeld,
    needs: [...new Set([...rowNeeds, ...kept.flatMap((f) => f.needs)])],
    discarded: findings.filter((f) => f.missing.length).map(({ id, severity, missing }) => ({ id, severity, missing })),
    // PF1 D2: every finding the score file lists, in file order, with its disposition - discarded (a field missing),
    // needs-human (only the user's answer closes it), closable, else open; `needs` only under needs-human
    findings: findings.map((f) => {
      const disposition = f.missing.length ? 'discarded' : f.needs.length ? 'needs-human' : f.closable ? 'closable' : 'open';
      return { severity: f.severity, title: f.title, disposition, needs: disposition === 'needs-human' ? f.needs : [] };
    }),
  };
}

const listed = (items: string[], sep: string): string => (items.length ? items.join(sep) : 'none');
export const gradeLines = (r: GradeResult): string[] => [
  `total: ${r.total}`,
  `verdict: ${r.verdict}`,
  `blockers: ${r.blockers}`,
  `open: ${listed(r.open, '; ')}`,
  `flipped: ${listed(r.flipped, ', ')}`,
  `ceiling: ${r.ceiling}`,
  `needs: ${listed(r.needs, '; ')}`,
  `discarded: ${listed(r.discarded.map((d) => `${d.id} ${d.severity} (no ${d.missing.join(', ')})`), '; ')}`,
];

// A grade the seal or the rubric refused (exit 2 or 3), never scored.
export const failed = (r: GradeResult): r is BadGrade => r.exit > 1;
