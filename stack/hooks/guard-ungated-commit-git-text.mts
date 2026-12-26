// guard-ungated-commit-git-text.mts - the commit gate's readers of git's own text: a `--numstat -z` listing and a refspec. Pure: text in, values out.
// What the hook is for: see guard-ungated-commit-command.mts.
import type { NumstatRow, Refspec } from './guard-ungated-commit-types.mts';
import { NUMSTAT_LINE } from './guard-ungated-commit-gate-constants.mts';

// The rows of a `--numstat -z` output, each with its path and its churn (added and removed lines; a binary file counts none).
// A rename spells its row with no path, its old path next and then the new one, which names the row.
export function numstatRows(text: string): NumstatRow[] {
  const fields = text.split('\0');
  const rows: NumstatRow[] = [];
  for (let i = 0; i < fields.length; i++) {
    const m = NUMSTAT_LINE.exec(fields[i] ?? '');
    if (!m) continue;
    const file = m[3] || fields[i += 2];
    if (file) rows.push({ path: file, churn: lineCount(m[1]) + lineCount(m[2]), binary: m[1] === '-' });
  }
  return rows;
}

const lineCount = (field: string | undefined): number => parseInt(field ?? '', 10) || 0;

// A refspec's two sides, its force mark dropped. `dst` is null where the spec names no destination.
export function splitRefspec(spec: string): Refspec {
  const body = spec.replace(/^\+/, '');
  const cut = body.indexOf(':');
  return cut < 0 ? { src: body, dst: null } : { src: body.slice(0, cut), dst: body.slice(cut + 1) };
}
