// scripts/hook-test-env.mts - the containment every hook suite applies before it spawns a hook (2.1.5 M5).
// A suite run from a Claude Code session inherits that session's stack settings (an installed checkout seeds
// ALFRED_CODE_DOCS_PATH and the rest into every tool call), its CLAUDE_CODE_ENTRYPOINT and possibly its
// project dir. A hook that reads one of them judges the RUNNER's install - 8 commit-gate cases failed on an
// inherited docs path - and a hook that writes lands in the runner's tree, or, with CLAUDE_PROJECT_DIR pointed
// at os.tmpdir(), in `$TMPDIR/<data root>/statistics/hook-blocks`: a stray folder that broke the benchmark isolation checks.
// One call at the top of each hook suite, after its `node:test` import and before any env value is set or
// copied: every inherited stack key, the entrypoint, the plugin root and profile and the project dir go, a
// fresh project dir comes back for the suite's own spawns, and the suite FAILS if anything it ran wrote under
// os.tmpdir()'s own docs root, or into the checkout's own hook-blocks ledger, while it ran.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { POLICY_OFF_KEY, POLICY_OFF_VALUE } from '../stack/hooks/session-status-constants.mts';

type Verdict = 0 | 2 | 'ask' | 'deny';
interface HookRun { status?: number | null; code?: number | null; stdout?: unknown; stderr?: unknown }
export interface HookOutput { permissionDecision?: unknown; additionalContext?: unknown; permissionDecisionReason?: unknown; updatedInput?: unknown }

const STACK_KEY = /^ALFRED_CODE_/;
const SESSION_KEYS = ['CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_PLUGIN_ROOT', 'CLAUDE_PLUGIN_OPTION_HOOK_PROFILE', 'CLAUDE_PROJECT_DIR'];

// The docs roots a hook falls back to under a project dir of os.tmpdir(): the default and the old one - plus the
// RUNNER's own ledger: a hook spawned with no project dir and no cwd writes its block row under process.cwd(), the
// checkout itself (audit 2026-10-08: layer-table-gate.test.mts left 494 rows in the repo's nosession.jsonl unseen).
// Only the ledger folder is watched there, never the whole docs root, which a person edits while a suite runs. Since
// 2.8.0 the hooks' state and ledgers sit beside the docs root, in the data root's state/ and statistics/
// (stack/hooks/layout.mts) - the checkout's own ledger with them.
// The checkout's two hook-blocks ledger folders: the data root's (2.8.0+) and the docs root's (before it).
export const checkoutLedgers = (root: string): string[] => [path.join(root, '.alfred', 'statistics', 'hook-blocks'), path.join(root, '.alfred', 'docs', 'hook-blocks')];
export const strayRoots = (): string[] => [...['.alfred', '.claude'].map((d) => path.join(os.tmpdir(), d, 'docs')),
    ...['state', 'statistics'].map((d) => path.join(os.tmpdir(), '.alfred', d)),
    ...checkoutLedgers(process.cwd()),
    // the session status file (2026-10-29): a hook whose cwd is os.tmpdir() would publish under it
    path.join(os.tmpdir(), '.claude', 'session-inspector')];

// Every file under the stray roots written at or after `since` (ms), as paths.
export function strayWrites(since: number, roots: string[] = strayRoots()): string[]
{
    const out: string[] = [];
    const walk = (dir: string): void =>
    {
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries)
        {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else { try { if (fs.statSync(p).mtimeMs >= since) out.push(p); } catch { /* gone */ } }
        }
    };
    for (const root of roots) walk(root);
    return out;
}

// The whole-run check (bug 2 of the complexity audit, 2026-11-10): a suite that skips isolateHookSuite, or a probe
// spawned outside one, wrote 213 rows into the checkout's own nosession.jsonl, which a folder-wide tally reads as
// sessions. run-tests.mts snapshots the two ledger folders before the run and fails it on any file new or grown after,
// except a live session's own file - named after its session id, a UUID, which no test spells.
export const LIVE_SESSION_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;

// Every file under `dirs` mapped to its size; a missing folder adds nothing.
export function ledgerSnapshot(dirs: string[]): Map<string, number>
{
    const sizes = new Map<string, number>();
    const walk = (dir: string): void =>
    {
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
        for (const e of entries)
        {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) walk(p);
            else { try { sizes.set(p, fs.statSync(p).size); } catch { /* gone */ } }
        }
    };
    for (const dir of dirs) walk(dir);
    return sizes;
}

// The files `after` holds that are new or larger than in `before`, sorted, a live session's own file left out.
export const ledgerGrowth = (before: Map<string, number>, after: Map<string, number>): string[] => [...after]
    .filter(([file, size]) => !LIVE_SESSION_FILE.test(path.basename(file)) && size > (before.get(file) ?? -1))
    .map(([file]) => file)
    .sort();

// A copy of `env` with none of the keys a runner's session hands down.
export function scrubbed(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv
{
    const out = { ...env };
    for (const k of Object.keys(out)) if (STACK_KEY.test(k) || SESSION_KEYS.includes(k)) delete out[k];
    return out;
}

// The env a suite's git runs under (scripts/run-tests.mts hands it to every test file). A git hook that runs the suite
// sets GIT_DIR, and a worktree GIT_WORK_TREE, so a test's `git init` in a temp folder would re-init the repository they
// name; a caller's GIT_CONFIG_* pins reach every git call, and a global commit.gpgsign=true fails a seed commit with no
// usable key. The repository variables and the config pins go, and the one pin set here outranks the global and system
// files (git-config, ENVIRONMENT). GIT_CONFIG_GLOBAL and GIT_CONFIG_NOSYSTEM name files and stay.
const GIT_REPO_KEYS = new Set(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_OBJECT_DIRECTORY', 'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_COMMON_DIR', 'GIT_CONFIG', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT']);
const GIT_CONFIG_PIN = /^GIT_CONFIG_(?:KEY|VALUE)_\d+$/;
export function testGitEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv
{
    const out: NodeJS.ProcessEnv = {};
    for (const [key, value] of Object.entries(env)) if (!GIT_REPO_KEYS.has(key) && !GIT_CONFIG_PIN.test(key)) out[key] = value;
    return { ...out, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'commit.gpgsign', GIT_CONFIG_VALUE_0: 'false', [POLICY_OFF_KEY]: POLICY_OFF_VALUE };
}

// `ownTmp`: the suite and every hook it spawns get a temp dir of their own (TMPDIR, TEMP and TMP), removed after
// the run - the read and stop hooks keep per-session state files under os.tmpdir(), and the suites left thousands of
// them in the machine's temp dir (audit 2026-10-08: 5,910 `guard-read-*.json`). The stray check reads both temp dirs.
export function isolateHookSuite(options: { ownTmp: true }): { project: string; tmp: string };
export function isolateHookSuite(options?: { ownTmp?: boolean }): { project: string; tmp: string | null };
export function isolateHookSuite({ ownTmp = false }: { ownTmp?: boolean } = {}): { project: string; tmp: string | null }
{
    for (const k of Object.keys(process.env)) if (STACK_KEY.test(k) || SESSION_KEYS.includes(k)) delete process.env[k];
    const machineRoots = strayRoots();
    let tmp: string | null = null;
    if (ownTmp)
    {
        tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hook-suite-tmp-')));
        for (const k of ['TMPDIR', 'TEMP', 'TMP']) process.env[k] = tmp;
    }
    const project = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hook-suite-project-')));
    const since = Date.now() - 1000;   // a coarse filesystem clock never hides a write made this second
    test.after(() =>
    {
        fs.rmSync(project, { recursive: true, force: true });
        const stray = [...new Set([...strayWrites(since), ...strayWrites(since, machineRoots)])];
        if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
        if (stray.length) throw new Error(`this suite wrote under os.tmpdir()'s own docs root or the checkout's ledger - a hook ran with the temp dir or the runner's cwd as its project: ${stray.join(', ')}`);
    });
    return { project, tmp };
}

// A review run the commit guard reads - the model's Skill call of review-code, then its result line (a review counts
// once its `Findings:` line follows the call, 2026-10-22). Since 2026-10-22 a commit receipt's VERIFIED line needs one in
// the session whatever it names, so a suite judging another line of the receipt hands the guard a transcript holding
// it. No timestamp: the guard's answered-before-review check reads it as no time at all.
export const REVIEW_ROW = JSON.stringify({ type: 'assistant', message: { id: 'm-review', content: [{ type: 'tool_use', id: 't-review', name: 'Skill', input: { skill: 'review-code' } },
    { type: 'text', text: 'Findings: none\nReviewed: 1 files, 1 changed lines, depth standard' }] } });
let reviewedCount = 0;
export function reviewedTranscript(dir: string, rows: string[] = []): string
{
    const file = path.join(dir, `reviewed-${process.pid}-${++reviewedCount}.jsonl`);
    fs.writeFileSync(file, [REVIEW_ROW, ...rows].join('\n') + '\n');
    return file;
}

// Text in another script, for a suite judging a reply the hooks cannot read as English (the user's ruling of 2026-11-03:
// no non-English words in plugin code or its tests). `count` pseudo-words of lower-case Cyrillic letters (U+0430 to
// U+044F), built from code points on a fixed seed: a run repeats, and no word of any language sits in the source.
export function foreignWords(count: number, seed = 1): string
{
    let s = (seed >>> 0) || 1;
    const next = (): number => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return s >>> 16; };
    const words: string[] = [];
    for (let i = 0; i < count; i += 1)
        words.push(String.fromCodePoint(...Array.from({ length: 3 + (next() % 6) }, () => 0x0430 + (next() % 32))));
    return words.join(' ');
}

// Who gave an ask's answer, as Claude Code 2.1.323 writes it on the answer row (meta/probes/answer-source.mts measured
// `permissionDecision.source`: `user_temporary` for a pick, `hook` for a hook's answer). Spread into an answer row;
// `null` writes no field (an older client's row).
export const userPick = (source: string | null = 'user_temporary'): { permissionDecision?: { decision: string; source: string; grantScope: string; reasonCode: string } } =>
    (source === null ? {} : { permissionDecision: { decision: 'accept', source, grantScope: 'once', reasonCode: 'unknown' } });

// The account folder a suite hands a hook as CLAUDE_CONFIG_DIR when the hook must read the status-file gate as open: a
// settings.json enabling `alfred-mods@test`, the one thing that opens it (session-status.mts readerOn). One per process,
// made on first use and removed when the suite ends.
const STATUS_ACCOUNT_SETTINGS = { enabledPlugins: { 'alfred-mods@test': true } };
let statusAccountDir: string | null = null;
export function statusAccount(): string
{
    if (statusAccountDir) return statusAccountDir;
    statusAccountDir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hook-suite-status-account-')));
    fs.writeFileSync(path.join(statusAccountDir, 'settings.json'), JSON.stringify(STATUS_ACCOUNT_SETTINGS));
    const dir = statusAccountDir;
    process.once('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ } });
    return statusAccountDir;
}

// An empty account folder a suite hands a hook as CLAUDE_CONFIG_DIR when the case sets none of its own, so no hook reads the
// machine's real account file (`.claude.json`, which the tool order's reach now reads at every start). One per process.
let emptyAccountDir: string | null = null;
export function emptyAccount(): string
{
    if (emptyAccountDir) return emptyAccountDir;
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'hook-suite-empty-account-')));
    emptyAccountDir = dir;
    process.once('exit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* gone */ } });
    return dir;
}

// What a hook run decided, as one word. `r` is a spawnSync result (`status`) or a dispatcher result (`code`): a raw exit 2
// is 2; any other non-zero exit is a crash and throws with the stderr text; else stdout read as ONE JSON object gives its
// permissionDecision when `ask` or `deny`; else 0. Non-empty stdout that opens with `{` and does not parse as one object
// throws - two JSON objects read as no decision in Claude Code.
export function hookOutputOf(r: HookRun): HookOutput
{
    const out = String(r.stdout ?? '').trim();
    if (out === '' || out[0] !== '{') return {};
    let parsed: { hookSpecificOutput?: HookOutput } | null;
    try { parsed = JSON.parse(out); } catch { throw new Error('stdout is not one JSON object'); }
    return (parsed && parsed.hookSpecificOutput) || {};
}
export function verdictOf(r: HookRun): Verdict
{
    const exit = r.status ?? r.code;
    if (exit === 2) return 2;
    if (typeof exit === 'number' && exit !== 0) throw new Error(`the hook exited ${exit}, neither an answer nor a block: ${String(r.stderr ?? '')}`);
    const decision = hookOutputOf(r).permissionDecision;
    return decision === 'ask' || decision === 'deny' ? decision : 0;
}
// The text the model gets from a block: an ask's additionalContext, a deny's reason, an exit 2's stderr.
export function blockText(r: HookRun): string
{
    const verdict = verdictOf(r);
    if (verdict === 2) return String(r.stderr ?? '');
    if (verdict === 'ask') return String(hookOutputOf(r).additionalContext ?? '');
    return verdict === 'deny' ? String(hookOutputOf(r).permissionDecisionReason ?? '') : '';
}
// The text the user sees on an ask.
export const askText = (r: HookRun): string => (verdictOf(r) === 'ask' ? String(hookOutputOf(r).permissionDecisionReason ?? '') : '');

// A block as the suites written before guards asked read it: an ask or a deny becomes exit 2 with the full reason on stderr
// and nothing on stdout. For the many cases that pin WHAT a guard refuses; the ask and the deny have their own cases.
const ASK_REASON_MARK = 'If the user declined: ';
// What legacyBlock hands back for an ask or a deny: the caller's own run, with exit 2 and both streams text.
type LegacyBlocked<R extends HookRun> = Omit<R, 'status' | 'stdout' | 'stderr'> & { status: number; stdout: string; stderr: string };
export function legacyBlock<R extends HookRun>(r: R): R | LegacyBlocked<R>
{
    const verdict = verdictOf(r);
    if (verdict !== 'ask' && verdict !== 'deny') return r;
    const text = blockText(r);
    const at = verdict === 'ask' ? text.indexOf(ASK_REASON_MARK) : -1;
    return { ...r, status: 2, stdout: '', stderr: at < 0 ? text : text.slice(at + ASK_REASON_MARK.length) };
}

// A spawn result with `status` as the one-word decision (verdictOf) and, for an ask or a deny, `stderr` as the guard's own
// reason (the text after an ask's 'If the user declined: '). For the suites that read what a guard decided and said.
export function verdictResult<R extends HookRun>(r: R): Omit<R, 'status' | 'stderr'> & { status: Verdict; stderr: R['stderr'] | string }
{
    const verdict = verdictOf(r);
    return { ...r, status: verdict, stderr: verdict === 'ask' || verdict === 'deny' ? legacyBlock(r).stderr : r.stderr };
}

// The additionalContext a hook run answered, or '' where it answered none or its stdout is no JSON.
export const contextOf = (out: { stdout: string }): string => { try { return JSON.parse(out.stdout).hookSpecificOutput.additionalContext || ''; } catch { return ''; } };

// A copy of the hook files (.js, .mts and .json) of `hooksDir` into `into`, less the names in `left`: the run of a hook
// with one of its sibling modules gone.
export function hooksWithout(hooksDir: string, left: readonly string[], into: string): void
{
    for (const f of fs.readdirSync(hooksDir)) if (/\.(?:js|mts|json)$/.test(f) && !left.includes(f)) fs.copyFileSync(path.join(hooksDir, f), path.join(into, f));
}

// The folders whose files the hook sweeps (guard-ask-sweep, guard-classes) read, from the repo root.
export const HOOK_DIRS = ['stack/hooks', 'setup-plugin/hooks', 'scripts/run-dir-gate', 'scripts/layer-table'];
