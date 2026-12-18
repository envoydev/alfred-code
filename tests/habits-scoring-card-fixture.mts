// TEST HELPER (not shipped): the scorecard runner, the temp root and the rubric and card builders the habits-scoring-card-*.test.mts suites share.
// The mode-output-scoring card: the grader seat, the skill, its rubrics, the outputs table and the producers' one line - the files the
// scoring's behaviour is written in, held to the spec's text.
import test from 'node:test';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync, type SpawnSyncReturns } from 'node:child_process';
import { sealOf } from '../stack/skills/mode-output-scoring/scripts/scorecard-command.mts';
import { navigationGrants } from '../scripts/seat-tools.mts';

// The output-scoring seat's tools: line: read-only built-ins, with serena's navigation grants after LSP (2026-12-10).
export const SCORING_TOOLS = new RegExp(`^tools: LSP, ${navigationGrants().join(', ')}, Read, Grep, Glob, WebFetch$`, 'm');

export const REPO = path.join(import.meta.dirname, '..');
export const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), 'utf8');
export const split = (text: string): { front: string; body: string } => { const m = /^---\n([\s\S]*?)\n---\n([\s\S]*)$/.exec(text); return m ? { front: m[1] ?? '', body: m[2] ?? '' } : { front: '', body: text }; };
export const squash = (s: string) => s.replace(/\s+/g, ' ');

// scorecard.js grade - the arithmetic the model never does. `R` is a 4-check rubric (40/30/20/10, `d` allows n/a) and
// `card(rows, findings)` a sealed score file over it; `R100` has 100 one-point checks and `card100(total, findings, opts)`
// marks its first `total` yes with a quote and the rest no, each no tagged by `opts.tags[id]` - `findings: null` drops
// the Findings section, `opts.drop` / `opts.extra` remove or add a row id, `opts.evidence` replaces every quote.
export const SCORECARD = path.join(REPO, 'stack', 'skills', 'mode-output-scoring', 'scripts', 'scorecard.js');
// Every CLI run and score file sits in a throwaway project; the CLI env drops the stack's keys and the session's project
// and session ids, so no setting of the machine running the suite reaches a case.
export const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'scoring-card-'));
test.after(() => fs.rmSync(ROOT, { recursive: true, force: true }));
export const BASE_ENV = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('ALFRED_CODE_') && k !== 'CLAUDE_PROJECT_DIR' && k !== 'CLAUDE_CODE_SESSION_ID'));
export const cli = (args: string[], env: Record<string, string> = {}, cwd = ROOT) => spawnSync(process.execPath, [SCORECARD, ...args], { cwd, env: { ...BASE_ENV, ...env }, encoding: 'utf8' });

export type Row = [string, string, string];
export const cardBody = (rows: Row[], findings: string[] | null) => [
    'score-file: /p/x.score.md', '', '## Checks', '| ID | Result | Evidence or reason |', '|---|---|---|',
    ...rows.map(([id, result, evidence]: Row) => `| ${id} | ${result} | ${evidence} |`), '',
    ...(findings === null ? [] : ['## Findings', ...(findings.length ? findings : ['None']), '']),
    '## Positives', 'None', '',
].join('\n');
export const sealed = (body: string) => `seal: sha256 ${sealOf(body)}\n${body}`;
export const card = (rows: Row[], findings: string[] = []) => sealed(cardBody(rows, findings));
export const R100_TEXT = `# r100\n\n\`\`\`json\n${JSON.stringify({ output: 'r100', checks: Object.fromEntries(Array.from({ length: 100 }, (_, i) => [`c${i + 1}`, { points: 1, na: null }])) })}\n\`\`\`\n`;
export const R100_FILE = path.join(ROOT, 'rubric-r100.md');
fs.writeFileSync(R100_FILE, R100_TEXT);
export interface Rows100Options { drop?: string; extra?: string; tags?: Record<string, string>; evidence?: string }
export function rows100(total: number, opts: Rows100Options = {}): Row[] {
    const ids = Array.from({ length: 100 }, (_, i) => `c${i + 1}`).filter((id) => id !== opts.drop);
    if (opts.extra) ids.push(opts.extra);
    const tag = (id: string) => (opts.tags && opts.tags[id] ? ` ${opts.tags[id]}` : '');
    return ids.map((id) => (!/^c\d+$/.test(id) || Number(id.slice(1)) <= total ? [id, 'yes', opts.evidence || '"quoted"'] : [id, 'no', `not met${tag(id)}`]));
}
export const card100 = (total: number, findings: string[] | null = [], opts: Rows100Options = {}) => sealed(cardBody(rows100(total, opts), findings));
export const selfCard = (total: number) => `self: test\n${cardBody(rows100(total), [])}`;
export let scoreFiles = 0;
export const scoreFile = (text: string) => { const f = path.join(ROOT, `card-${++scoreFiles}.score.md`); fs.writeFileSync(f, text); return f; };

// scorecard.js start, next and decide - the loop's next move, read from rounds.log by a script. kv(r) reads a result's
// `key: value` lines; dir(slug) is ROOT's session-S folder for the slug, log(slug) / answers(slug) its rounds.log / answers.md;
// gitRepo() a temp folder after `git init`; doc(rel) writes ROOT/.alfred/docs/<rel> (the CLI env strips ALFRED_CODE_*,
// so the docs root is .alfred/docs).
export interface KeyValues { id: string; draft: string; task: string; inputs: string; attempt: string; round: string; session: string; total: string; flipped: string; kind?: string; 'score-file': string; [key: string]: string | undefined }
export const kv = (r: SpawnSyncReturns<string>): KeyValues => Object.fromEntries(r.stdout.split('\n').map((l) => /^([\w-]+): (.*)$/.exec(l)).filter((m): m is RegExpExecArray => m !== null).map((m) => [m[1] ?? '', m[2]])) as KeyValues;
export const SCORING_DIR = path.join(ROOT, '.alfred', 'state', 'sessions', 'scoring');
export const dir = (slug: string) => path.join(SCORING_DIR, 'S', slug);
export const log = (slug: string) => path.join(dir(slug), 'rounds.log');
export const answers = (slug: string) => path.join(dir(slug), 'answers.md');
export const at = (slug: string) => ['--root', ROOT, '--session', 'S', '--slug', slug];
export const start = (slug: string, extra: string[] = [], output = 'designer-plan') => kv(cli(['start', ...at(slug), '--output', output, ...extra]));
export const doc = (rel: string) => { const f = path.join(ROOT, '.alfred', 'docs', rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, 'x\n'); };
// R100 / card100 as the grade tests define them, passed as --rubric. graded(slug, opts) runs `start`, then writes the
// printed score-file as a card100 with `total` yes rows, the next `ceiling - total` no rows tagged [closable], one more
// [needs: the retention period] when ceiling < 100, `findings` (plus a BLOCKER or a MATERIAL) in its Findings, sealed
// unless unsealed; it returns the id. next(slug, extra) returns the printed lines of `next ... --level 80 --rounds 3
// --rubric R100_FILE ...extra`; decide(slug, choice) returns the spawn result.
export interface GradedOptions { total: number; ceiling?: number; blocker?: boolean; material?: string; regradeOf?: string; retryOf?: string; unsealed?: boolean; output?: string; findings?: string[]; target?: string; at?: string; startExtra?: string[] }
export function graded(slug: string, { total, ceiling = 100, blocker, material, regradeOf, retryOf, unsealed, output = 'designer-plan', findings = [], target, at: when, startExtra = [] }: GradedOptions): string {
    const s = start(slug, [...(regradeOf ? ['--regrade-of', regradeOf] : retryOf ? ['--retry-of', retryOf] : []), ...(target ? ['--target', target] : []), ...startExtra], output);
    const tags: Record<string, string> = {};
    for (let n = total + 1; n <= ceiling; n++) tags[`c${n}`] = '[closable]';
    if (ceiling < 100) tags[`c${ceiling + 1}`] = '[needs: the retention period]';
    const items = [...findings];
    if (blocker) items.push('- [BLOCKER] B1 Drops rows. Failure: f Trigger: t Cost: c Evidence: e Fix: x [closable]');
    if (material) items.push(`- [MATERIAL] M1 ${material}. Failure: f Trigger: t Cost: c Evidence: e Fix: x [closable]`);
    const text = card100(total, items, { tags });
    fs.writeFileSync(s['score-file'], unsealed ? text.split('\n').slice(1).join('\n') : text);
    if (when) fs.utimesSync(s['score-file'], new Date(when), new Date(when));
    return s.id;
}
export const next = (slug: string, extra: string[] = [], env: Record<string, string> = {}) => cli(['next', ...at(slug), '--level', '80', '--rounds', '3', '--rubric', R100_FILE, ...extra], env).stdout.split('\n').filter(Boolean);
export const decide = (slug: string, choice: string) => cli(['decide', ...at(slug), '--choice', choice, '--rubric', R100_FILE, '--level', '80']);

// --- scoring.json (PF1 D11): written by scorecard.js alone, into the plan folder, from the call that releases
export const PLAN_DIR = path.join(ROOT, '.alfred', 'docs', 'work', 'plans');
fs.mkdirSync(PLAN_DIR, { recursive: true });
