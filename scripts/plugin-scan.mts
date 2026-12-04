#!/usr/bin/env node
// The one filter setup/configure/validate all need over `claude plugin list --json`: collapse the
// CLI's machine-global listing to the plugins that apply to THIS project (project scope at this
// cwd, or user scope), one row per name. Read `claude plugin list --json` from stdin -
// `claude plugin list --json 2>/dev/null | node scripts/plugin-scan.mts` - and print
// `name<TAB>version<TAB>scope<TAB>enabled`, the four fields the installers' own scan reads.
// Extracted from configure.md's one-liner so every caller runs the SAME filter instead of
// re-deriving it - measured: one hand-rolled re-derive re-sent ~110k tokens and misread 6 enabled
// project-scope plugins as disabled.
import fs from 'fs';

interface PluginRow { id?: string; projectPath?: string; version?: string; scope?: string; enabled?: boolean }
type BestRow = [number, string, string, string];

let input = '';
process.stdin.on('data', (d: Buffer | string) => { input += d; });
process.stdin.on('end', () => {
  const real = (p: string): string => { try { return fs.realpathSync(p); } catch { return p; } };
  const here = real('.');
  let data: PluginRow[] | { installed?: PluginRow[] };
  try { data = JSON.parse(input); } catch { return; }
  const rows: PluginRow[] = Array.isArray(data) ? data : (data.installed || []);
  const best: Record<string, BestRow> = {};
  for (const e of rows) {
    const name = String(e.id || '').split('@')[0];
    if (!name) continue;
    const projectPath = e.projectPath ? real(String(e.projectPath)) : null;
    if (projectPath && projectPath !== here) continue;
    const rank = projectPath ? 0 : 1;
    if (!(name in best) || rank < (best[name] as BestRow)[0]) {
      best[name] = [rank, e.version || '?', e.scope || '', e.enabled === false ? 'no' : 'yes'];
    }
  }
  for (const name of Object.keys(best).sort()) console.log([name, ...(best[name] as BestRow).slice(1)].join('\t'));
});
