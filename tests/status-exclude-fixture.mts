// The exclude pairs an older release wrote beside its status files, made again so the tests can prove `removeStatus` takes them
// back. No shipped code adds one since the status file moved to the data root.
import fs from 'node:fs';
import path from 'node:path';
import { depsOf } from '../stack/hooks/session-status-base.mts';
import { EXCLUDE_COMMENT, EXCLUDE_DEADLINE_MS } from '../stack/hooks/session-status-constants.mts';
import { excludeFileOf, excludeLine } from '../stack/hooks/session-status-exclude.mts';
import type { DepsInput } from '../stack/hooks/session-status-types.mts';

interface StatusItem { i: number; base: string; top: string }
function excludeOne(file: string, top: string, base: string): string {
  try {
    const line = excludeLine(top, base);
    if (!line) return 'skipped';
    let text = '';
    try { text = fs.readFileSync(file, 'utf8'); } catch { text = ''; }
    if (text.split(/\r?\n/).some((l) => l.trim() === line)) return 'present';
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    fs.appendFileSync(file, `${text && !text.endsWith('\n') ? eol : ''}${EXCLUDE_COMMENT}${eol}${line}${eol}`);
    return 'added';
  } catch { return 'failed'; }
}
export function ensureExcluded(bases: unknown, deps?: DepsInput | null): string[] {
  const d = depsOf(deps);
  const list: string[] = Array.isArray(bases) ? bases : [];
  const out = list.map(() => 'skipped');
  try {
    const L = d.layout;
    if (!L) return out;
    const uptime = d.uptime || (() => process.uptime() * 1000);
    const groups = new Map<string, [StatusItem, ...StatusItem[]]>();
    list.forEach((base, i) => {
      const top = L.gitTopOf(base);
      if (!top) return;
      const key = L.dirKey(L.worktreeMain(top) || top);
      const item = { i, base, top };
      const group = groups.get(key);
      if (group) group.push(item); else groups.set(key, [item]);
    });
    let late = false;
    for (const items of groups.values()) {
      if (late || uptime() > EXCLUDE_DEADLINE_MS) { late = true; for (const it of items) out[it.i] = 'late'; continue; }
      const file = excludeFileOf(items[0].top, d);
      for (const it of items) out[it.i] = file ? excludeOne(file, it.top, it.base) : 'failed';
    }
  } catch { /* what was decided */ }
  return out;
}
