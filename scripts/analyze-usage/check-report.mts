// the report check: every judgment number against the machine tables.

import fs from 'node:fs';
import path from 'node:path';
import { AVOIDABLE_SHARE_RE, EMPTY_CLAIM_RE, JUDGMENT_HEAD_RE, LEDGER_FILE_RE, LOCATOR_G, LOCATOR_RE, MACHINE_TABLE_SECTION_RE, NUMBER_TOKEN_RE } from './constants.mts';
import { pad } from './format.mts';
import type { CheckResult, Dict } from './types.mts';

const numValue = (tok: unknown): number | null => {
  const m = /^(\d[\d,]*(?:\.\d+)?)([kKmMbB]?)%?$/.exec(String(tok).trim());
  if (!m) return null;
  const n = Number((m[1] ?? '').replace(/,/g, ''));
  if (!Number.isFinite(n)) return null;
  const multipliers: Dict<number> = { k: 1e3, K: 1e3, m: 1e6, M: 1e6, b: 1e9, B: 1e9 };
  const mult = multipliers[m[2] ?? ''] || 1;
  return n * mult;
};
// Dates, clock times and locators are not judgment numbers - strip them before tokenizing. The locator check strips
// the dates and times alone.
const stripDates = (line: unknown): string => String(line)
  .replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z?/g, ' ')
  .replace(/\d{4}-\d{2}-\d{2}/g, ' ')
  .replace(/\b\d{1,2}:\d{2}(?::\d{2})?\b/g, ' ');
// A UUID (every session id) and a hex hash name a thing; the digits in them are no printed count (a CI flake of
// 2026-11-04: `...-af39-...` lent the check a machine 39).
const stripNonClaims = (line: unknown): string => stripDates(line)
  .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, ' ')
  .replace(/\b(?=[0-9a-f]*[a-f])(?=[0-9a-f]*\d)[0-9a-f]{7,}\b/gi, ' ')
  .replace(/\bL\d+(?:-L?\d+)?\b/g, ' ')
  .replace(/\b(?:turns?|lines?|rows?)\s+\d+(?:\s*-\s*\d+)?\b/gi, ' ');
const numbersIn = (line: unknown): { tok: string; value: number }[] => {
  const out: { tok: string; value: number }[] = [];
  for (const m of stripNonClaims(line).matchAll(NUMBER_TOKEN_RE)) {
    const v = numValue(m[0]);
    if (v != null) out.push({ tok: m[0].trim(), value: v });
  }
  return out;
};
export function checkReport(file: string): CheckResult {
  const text = fs.readFileSync(file, 'utf8');
  const lines = text.split(/\r?\n/);
  // The bundle's own transcript, when it sits beside the report: it is what makes an `L<n>`
  // locator RESOLVABLE rather than merely well-shaped.
  let transcriptLines: number | null = null;
  let transcript: string | null = null;
  try {
    const dir = path.dirname(path.resolve(file));
    const cand = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl') && !LEDGER_FILE_RE.test(f))
      .map((f) => path.join(dir, f)).sort((a, b) => fs.statSync(b).size - fs.statSync(a).size)[0];
    if (cand) { transcript = cand; transcriptLines = fs.readFileSync(cand, 'utf8').split('\n').filter((l) => l.trim()).length; }
  } catch { /* no transcript beside the report - locators stay unverified, and the footer says so */ }

  const machine = { values: new Set<number>(), tokens: new Set<string>() };
  const judgment: CheckResult['rows'] = [];      // { section, line, n }
  const authored: number[] = [];      // the judgment lines an author wrote - the only ones whose locators are citations
  let section = '(preamble)';
  let isJudgment = false;
  let machineTables = false;
  lines.forEach((line, i) => {
    const h = /^#{2,6}\s+(.*)$/.exec(line);
    if (h) { section = (h[1] ?? '').trim(); isJudgment = JUDGMENT_HEAD_RE.test(line); machineTables = MACHINE_TABLE_SECTION_RE.test(line); return; }
    const t = line.trim();
    if (!t) return;
    if (!isJudgment || (machineTables && t.startsWith('|'))) {
      for (const n of numbersIn(line)) { machine.values.add(n.value); machine.tokens.add(n.tok.toLowerCase()); }
      return;
    }
    // Skeleton text is not an authored claim: the italic instruction lines and the blockquotes the
    // skeleton itself prints carry numbers of their own.
    if (/^[_>]/.test(t) || /^\|\s*-+/.test(t) || /^-{3,}$/.test(t)) return;
    authored.push(i);
    const hasLocator = LOCATOR_RE.test(stripDates(line));
    for (const n of numbersIn(line)) {
      if (hasLocator) continue;
      if (machine.values.has(n.value) || machine.tokens.has(n.tok.toLowerCase())) continue;
      // The tables print ROUNDED values (`8.0k`), so a claim restating one as `8,000` is the same
      // number and not a finding. 1% - wide enough for the printer's own rounding, far too narrow
      // for a total the author summed by hand (measured on a real report: a hand-summed 995k sits
      // 9% from every row it came from, and is exactly the kind of number that drifted).
      if ([...machine.values].some((m) => Math.abs(m - n.value) <= Math.max(0.5, 0.01 * m))) continue;
      judgment.push({ section, line: i + 1, tok: n.tok, text: t.replace(/\s+/g, ' ').slice(0, 120) });
    }
  });
  // An out-of-range locator is not a citation either. Only an authored judgment line cites: a machine section's own
  // text ('... AFTER this session's last row 2026-10-05T10:55:30.735Z') locates nothing.
  const badLocators: CheckResult['badLocators'] = [];
  if (transcriptLines) {
    authored.forEach((i) => {
      const line = lines[i];
      for (const m of stripDates(line).matchAll(LOCATOR_G)) {
        const n = Number(m[1] || m[2] || m[3] || m[4]);
        if (n > transcriptLines) badLocators.push({ line: i + 1, locator: m[0].trim(), text: String(line).trim().replace(/\s+/g, ' ').slice(0, 120) });
      }
    });
  }
  // The skeleton's TOKEN VERDICT asks for `avoidable <N of M tok, P%>`, a measured share; a verdict that says 'small' or
  // 'none' with no number printed clean (audit 2026-10-10, 5e550061 and 5e550035: the measured share was 1.7%).
  const verdicts: CheckResult['verdicts'] = [];
  lines.forEach((line, i) => {
    if (!/TOKEN VERDICT/.test(line) || /^\s*[_>]/.test(line)) return;
    const after = (/\bavoidable\b([\s\S]*)$/i.exec(line) || [])[1];
    const share = after != null && AVOIDABLE_SHARE_RE.test(after) && /\d(?:[\d.,]*)\s*%/.test(after);
    if (!share) verdicts.push({ line: i + 1, text: line.trim().replace(/\s+/g, ' ').slice(0, 120) });
  });
  return { file, rows: judgment, badLocators, verdicts, emptyClaims: emptyTableClaims(lines, authored), transcript, transcriptLines };
}
const normName = (s: unknown): string => String(s).toLowerCase().replace(/[`*_]/g, '').replace(/[-\s]+/g, ' ').trim();
function emptyTableClaims(lines: string[], authored: number[]): CheckResult['emptyClaims'] {
  type Table = { name: string; rows: number; line: number; key?: boolean };
  const tables: Table[] = [];   // { name, rows, line }
  let section: Table | null = null;
  let judgmentSection = false;
  let header: string[] | null = null;   // the current table's header cells, null outside a table
  let kv = false;
  lines.forEach((line, i) => {
    const h = /^#{2,6}\s+(.*)$/.exec(line);
    if (h) {
      judgmentSection = JUDGMENT_HEAD_RE.test(line) && !MACHINE_TABLE_SECTION_RE.test(line);
      // 'Tokens (deduped ...)' and 'Guard blocks - FILL IN (...)' are named by their words before the qualifier.
      section = judgmentSection ? null : { name: (((h[1] ?? '').split(/\s+[-(:]\s*|\s*\(/)[0]) ?? '').trim(), rows: 0, line: i + 1 };
      if (section) tables.push(section);
      header = null;
      return;
    }
    const t = line.trim();
    if (!t.startsWith('|')) { header = null; return; }
    if (!section) return;
    const cells = t.replace(/^\||\|$/g, '').split('|').map((c) => c.trim());
    if (!header) { header = cells; kv = cells.every((c) => !c); return; }
    if (cells.every((c) => /^:?-+:?$/.test(c))) return;
    // A key row is a subject only when its value opens on a count above 0 ('| Unheld-stop candidates | 6 (...) |'); a
    // row that always prints ('| Hook ledger | absent - ... |', opening on a word) states no rows to contradict.
    if (kv) {
      const n = /^~?(\d[\d,]*)(?![\d.,]*[kKmM%])/.exec(cells[1] || '');
      const count = n ? Number((n[1] ?? '').replace(/,/g, '')) : 0;
      if (cells[0] && count > 0) tables.push({ name: cells[0], rows: count, line: i + 1, key: true });
      return;
    }
    section.rows++;
  });
  // A key-value table's section counts no rows of its own (its rows are the keys), so its heading is never a subject:
  // 'none printed in the Environment table' is judged by the key row it names, or not at all.
  const named = tables.filter((tb) => tb.rows > 0 && normName(tb.name).length > 2);
  const out: CheckResult['emptyClaims'] = [];
  for (const i of authored) {
    const text = String(lines[i]);
    if (!EMPTY_CLAIM_RE.test(text)) continue;
    const said = normName(text);
    const hit = named.find((tb) => tb.key && said.includes(normName(tb.name)))
      || named.find((tb) => !tb.key && said.includes(normName(tb.name)));
    if (hit) out.push({ line: i + 1, name: hit.name, rows: hit.rows, at: hit.line, text: text.trim().replace(/\s+/g, ' ').slice(0, 120) });
  }
  return out;
}

export function printCheckReport(res: CheckResult): number {
  console.log(`CHECK-REPORT ${res.file}`);
  console.log(`  locators checked against ${res.transcript ? `${res.transcript} (${res.transcriptLines} rows)` : 'nothing - no transcript beside the report, so an L<n> is accepted on shape alone'}`);
  if (res.rows.length) {
    console.log(`  ${pad('section', 28)} ${pad('line', 6)} ${pad('number', 10)} the claim`);
    for (const r of res.rows) console.log(`  ${pad(r.section.slice(0, 28), 28)} ${pad(r.line, 6)} ${pad(r.tok, 10)} ${r.text}`);
  }
  for (const b of res.badLocators) console.log(`  locator out of range  line ${b.line}  ${b.locator} - the transcript has ${res.transcriptLines} rows: ${b.text}`);
  for (const v of res.verdicts || []) console.log(`  TOKEN VERDICT without a share  line ${v.line} - needs 'avoidable <N> of <M> tok, <P>%' from the rows above: ${v.text}`);
  for (const e of res.emptyClaims || []) console.log(`  says nothing printed  line ${e.line} - this report's '${e.name}' (line ${e.at}) prints ${e.rows}; judge each one: ${e.text}`);
  const n = res.rows.length + res.badLocators.length + (res.verdicts || []).length + (res.emptyClaims || []).length;
  if (!n) { console.log('  clean - every number in a judgment section traces to a machine row of this report or carries a resolvable L<n>, and the TOKEN VERDICT states its avoidable share'); return 0; }
  console.log(`  ${n} finding(s) - each number must quote a machine table row of THIS report or carry an L<n> locator that resolves, the TOKEN VERDICT must state 'avoidable <N> of <M> tok, <P>%', and a 'nothing printed' line must agree with the table it names. The run is not done while this prints a row.`);
  return 1;
}
