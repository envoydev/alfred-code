// guard-stop-contract-machine.mts - what the stop contract asks of the machine: git, a file's time, the temp folder, the scoring level.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import type { Edit } from './guard-stop-contract-types.mts';
import { SCORING_LEVEL_FALLBACK } from './guard-stop-contract-grade-constants.mts';
import { gradeUnderLevel } from './guard-stop-contract-grade.mts';
import { GIT_TIMEOUT_MS, NO_SOURCE_FOLDER_RE, PROSE_FILE_RE, TEMP_TREE_RE } from './guard-stop-contract-work-constants.mts';
const require = createRequire(import.meta.url);

// Whether the project root is a git work tree; no git, no repository and a timeout are none.
export const insideGitWorkTree = (root: string) => {
  try {
    const run = spawnSync(...(require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe(['rev-parse', '--is-inside-work-tree'], {
      cwd: root, encoding: 'utf8', timeout: GIT_TIMEOUT_MS, windowsHide: true,
    }));
    return !run.error && run.status === 0 && String(run.stdout).trim() === 'true';
  } catch { return false; }
};

// The time a typed stop is judged against: the later of the stamp FILE's mtime and this session's run marker's (a typed run start
// writes its marker, never a newer stamp, so a stop typed before it ends there: 'stop', then '/task-solve next', answers again).
// The standing switch's stamp is made in memory with no file and a time of now (hook-prelude.mts approvalStamp), which no typed
// prompt is newer than, so it reads 0 where no file is there: a stop typed in this session holds the answers, and a real stamp the
// mode command writes later, or a run marker, is newer and resumes.
export function mtimeOf(file: string | null | undefined) {
  try { return file ? fs.statSync(file).mtimeMs : 0; } catch { return 0; }
}

// The pass a grade meets when no sentence names one: the scoring level the prelude reads, else 90.
function defaultPassLevel()
{
    try { return (require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).scoringLevel(); } catch { return SCORING_LEVEL_FALLBACK; }
}

// A source file for the cycle's build: no prose, no stack state, nothing under the temp tree. Judged without the project
// root, which a replayed transcript does not share.
export function cycleSourceFile(file: unknown) {
  const f = String(file).replace(/\\/g, '/');
  if (PROSE_FILE_RE.test(f) || NO_SOURCE_FOLDER_RE.test(f)) return false;
  const tmp = os.tmpdir().replace(/\\/g, '/');
  return !(f.startsWith(`${tmp}/`) || TEMP_TREE_RE.test(f));
}

// C2: the edits git ignores, asked ONCE for every candidate. A deleted directory no longer says it was
// one, and `node_modules/` matches only the slash form, so a removal is asked both ways (a deleted
// TRACKED file an ignore pattern also matches answers to the slash form too - the one miss, accepted).
// Git echoes each ignored path as asked. No git, no repo (exit 128) or a timeout ignores nothing,
// which is the gate as it was.
export function ignoredEdits(root: string, edits: Edit[]): Set<Edit> {
  const byQuery = new Map<string, Edit[]>();
  const ask = (q: string, e: Edit) => { const list = byQuery.get(q); if (list) list.push(e); else byQuery.set(q, [e]); };
  for (const e of edits) {
    const q = e.rel.split(/[\\/]/).join('/');
    ask(q, e);
    if (e.del) ask(`${q}/`, e);
  }
  let out = '';
  try {
    const r = spawnSync(...(require('./hook-prelude.mts') as typeof import('./hook-prelude.mts')).gitSafe(['check-ignore', '-z', '--stdin'], {
      cwd: root, input: [...byQuery.keys()].join('\0') + '\0', encoding: 'utf8', timeout: GIT_TIMEOUT_MS, windowsHide: true,
    }));
    if (!r.error && r.status === 0) out = String(r.stdout || '');
  } catch { /* no git: nothing is ignored */ }
  const hit = new Set<Edit>();
  for (const q of out.split('\0')) for (const e of byQuery.get(q) || []) hit.add(e);
  return hit;
}

// A draft's grade under its pass level, against the machine's own scoring level where the question names none.
export const gradeUnderPass = (question: unknown): boolean => gradeUnderLevel(question, defaultPassLevel);
