// guard-ungated-commit-findings.mts - the findings rule of a COMMIT-GATE and a PUSH-GATE receipt, as the writer enforces it.
// A part of guard-ungated-commit-command.mts. The writer is stack/skills/habits-commit-checkpoint/scripts/receipt-command.mts, and the
// two must agree: a count above 0 passes only on `answered:` equal to the exact label of its gate (a typed `authorized:` never waives a
// finding), and a push carries at least the open counts of the commits going out, which the writer keeps in the COMMIT-FINDINGS ledger
// (one `<ISO time> <blocker> <material>` row per commit, summed on a push). Known limit: this guard reads the ledger and never writes it,
// so a hand-written commit receipt leaves no row and a later push cannot see its count. Flat sibling file, since a hook copy carries named files only.
import fs from 'node:fs';

// The only consent that carries an open BLOCKER or MATERIAL, per gate - the writer's FINDINGS_LABEL.
export const COMMIT_LABEL = 'Commit with the findings named';
export const PUSH_LABEL = 'Push with the findings named';
const LEDGER_ROW = /^\S+ (\d+) (\d+)$/;

export interface OpenCounts { blocker: number; material: number }

// COPY of parseFindings in receipt-command.mts (a hook cannot import a skill script; tests/commit-findings-parity.test.mts runs both over
// one table of inputs). A findings value as counts: `none`, or each `<n> BLOCKER|MATERIAL|MINOR` read (case-insensitive, the number before
// the word). Null for free text, and for a digit the severities do not explain (`2 CRITICAL` is not 0 open).
export function parseFindings(v: string): OpenCounts | null {
  const text = String(v ?? '').trim();
  if (/^none$/i.test(text)) return { blocker: 0, material: 0 };
  const sum = { blocker: 0, material: 0 };
  let seen = false;
  const rest = text.replace(/(\d+)\s*(BLOCKER|MATERIAL|MINOR)S?\b/gi, (_all, n: string, word: string) => {
    seen = true;
    const w = word.toLowerCase();
    if (w === 'blocker' || w === 'material') sum[w] += Number(n);
    return ' ';
  });
  // a severity word left over (a count in words or other digits) is a count this parse missed: refuse, never read it as 0
  return seen && !/\d|BLOCKER|MATERIAL/i.test(rest) ? sum : null;
}

const openOf = (c: OpenCounts): string => `${c.blocker} BLOCKER, ${c.material} MATERIAL`;

// The ledger's sum. Only a file that is truly absent (ENOENT) reads as none; any other read error, or a row that does not parse, is a problem.
export function ledgerSum(file: string): OpenCounts | { problem: string } {
  let text: string;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === 'ENOENT') return { blocker: 0, material: 0 };
    return { problem: `COMMIT-FINDINGS cannot be read (${code ?? 'error'}) - fix or remove ${file}; the push cannot know the open findings` };
  }
  const sum = { blocker: 0, material: 0 };
  for (const row of text.split('\n').map((l) => l.trim()).filter(Boolean)) {
    const m = LEDGER_ROW.exec(row);
    if (!m) return { problem: `COMMIT-FINDINGS holds a row that does not read '<time> <blocker> <material>' - fix or remove ${file}; the push cannot know the open findings` };
    sum.blocker += Number(m[1]); sum.material += Number(m[2]);
  }
  return sum;
}

export interface FindingsCheck {
  gate: 'COMMIT-GATE' | 'PUSH-GATE';
  // the receipt's `findings:` value, null when it has no such line
  findings: string | null;
  // the receipt's `answered:` value, null when it has none
  answered: string | null;
  // the receipt carries an `authorized:` line (the writer takes one consent line: --authorized or --answered)
  authorized: boolean;
  // the user's quoted waiver stands in for the findings line (a commit only)
  waived: boolean;
  // where the COMMIT-FINDINGS ledger sits (the writer's path)
  ledgerFile: string;
}

// The refusal text, or null when the receipt keeps the findings rule. A receipt with `findings: none` and no ledger passes as it did.
export function findingsProblem(c: FindingsCheck): string | null {
  const commit = c.gate === 'COMMIT-GATE';
  const label = commit ? COMMIT_LABEL : PUSH_LABEL;
  const carried = commit ? { blocker: 0, material: 0 } : ledgerSum(c.ledgerFile);
  if ('problem' in carried) return carried.problem;
  const open = carried.blocker + carried.material;
  const counts = c.findings === null || c.waived ? null : parseFindings(c.findings);
  if (c.findings !== null && !c.waived && !counts)
    return `findings: ${c.findings.slice(0, 60)} is free text - copy the review's Findings field: 'none', or '<n> BLOCKER, <m> MATERIAL, <k> MINOR'`;
  if (!counts && open > 0) return `the receipt names no findings count, and the commits going out hold ${openOf(carried)} open (COMMIT-FINDINGS) - name at least those`;
  if (counts && (counts.blocker < carried.blocker || counts.material < carried.material))
    return `findings: ${openOf(counts)} is below the commits' open ${openOf(carried)} (COMMIT-FINDINGS) - name at least those`;
  const owes = (!!counts && counts.blocker + counts.material > 0) || open > 0;
  if (!owes) return null;
  const said = counts && counts.blocker + counts.material > 0 ? openOf(counts) : openOf(carried);
  if (c.authorized)
    return `${said} open - typed words (an authorized: line) never waive a finding; fix them, or put the findings ask and write the receipt with \`answered: ${label}\` alone`;
  if (c.answered === null)
    return `${said} open - a typed authorized: never waives a finding; put the findings ask and write the receipt with \`answered: ${label}\` (the user's pick of that option), exactly`;
  if (c.answered !== label) return `${said} open - answered: must be exactly '${label}' (the user's pick of that option); any other consent is refused`;
  return null;
}
