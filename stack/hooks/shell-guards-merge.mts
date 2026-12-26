// shell-guards-merge.mts - how the dispatcher joins what its guards answered: the parse of a guard's output, the block it writes, the one prompt for several asks and the ledger row.
// A part of the dispatcher shell-guards-command.mts: it keeps no state and does no work at load.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import type { Combined, Context, GuardResult, HookJson, Hso, LedgerFields, Payload, Prelude } from './shell-guards-types.mts';
import { SELF, payloadOf } from './shell-guards-base.mts';
const require = createRequire(import.meta.url);

// ---- the merge ----------------------------------------------------------------------------------
// Claude Code reads a hook's stdout as JSON only when, trimmed, it starts with `{` and ends with `}`
// (hooks reference, 'Exit code 0'); anything else is plain text, which PreToolUse sends to the debug log.
export function parseOut(stdout: unknown): { json: HookJson | null; invalid: boolean }
{
    const text = String(stdout || '').trim();
    if (!(text.startsWith('{') && text.endsWith('}'))) return { json: null, invalid: false };
    try
    {
        const json = JSON.parse(text);
        return json && typeof json === 'object' && !Array.isArray(json) ? { json, invalid: false } : { json: null, invalid: true };
    }
    catch { return { json: null, invalid: true }; }
}

const NOT_RUN_RE = /^alfred-code [\w-]+: [^\n]* did not run\b[^\n]*$/m;

// deny > defer > ask > allow (code.claude.com/docs/en/agent-sdk/hooks, 'Register multiple hooks').
const RANK: Record<string, number> = { allow: 1, ask: 2, defer: 3, deny: 4 };
export const firstLine = (text: unknown): string => String(text || '').split('\n').map((l) => l.trim()).find(Boolean) || '';
const joinBlocks = (texts: string[]): string => (texts.length === 1 ? (texts[0] ?? '') : texts.map((t) => String(t).replace(/\s+$/, '')).join('\n\n'));

// A block of the dispatcher's own (B3-B6), built the way a guard's block is: through the prelude's blockVerdict, so it asks where a
// person can answer and denies where nobody can. A Cursor deny is exit 2 with the text on stderr. With no prelude (a copy set
// without it) the block is today's exit 2. `guard` is the result's guard file name; the prompt names it without `.js`.
// `cls` and `route` are the block's class and route (guard prompt classes), which decide ask, deny or park; with no class the
// prelude asks or denies and never parks (hook-prelude-verdict.mts deliverVerdict).
export function blockResult(payload: Payload, text: string, guard: string, cls?: string, route?: string, forceDeny?: boolean)
{
    try
    {
        const prelude = require('./hook-prelude.mts') as Prelude;
        const verdict = prelude.blockVerdict(payload, text, { guard: String(guard).replace(/\.js$/, ''), cls, route, forceDeny });
        const code = prelude.blockExitCode(payload, verdict.decision);
        return { guard, code, stdout: JSON.stringify({ hookSpecificOutput: verdict.hookSpecificOutput }), stderr: code === 2 ? text : '' };
    }
    catch { return { guard, code: 2, stdout: '', stderr: text }; } // guard-ask fallback: no prelude
}

// Whether a guard that is on gave no answer: its entry missing, or it threw, or it ended with a code other than 0 and 2.
const gaveNone = (result: GuardResult): boolean => Boolean(result.missing) || result.error !== undefined || (result.code !== 0 && result.code !== 2);
export function lacksAnswer(result: GuardResult): boolean
{
    if (!gaveNone(result)) return false;
    try { return !preludeOf()?.standDown(result.guard.replace(/\.js$/, '')); } // the user switched this guard off: its failure asks nothing
    catch { return true; }
}

// A PROTECTIVE guard that gave no answer (lacksAnswer) judged nothing,
// and a call nobody judged is no pass: the answer is an ask (a deny where nobody can answer), naming the guard. The two guards of
// CRITICAL_MATTER ask the same on a call that names their matter. Any other guard keeps its failure as a non-blocking note. Returns
// null where the guard answered, or neither case holds, or the call is no PreToolUse.
export function unjudged(stdin: Buffer, result: GuardResult, protective: ReadonlySet<string>): GuardResult | null
{
    const name = result.guard.replace(/\.js$/, '');
    // the config guard judges a switch-off under every stand-down (its header), so its failure is judged there too
    if (!(name === 'guard-config-protection' ? gaveNone(result) : lacksAnswer(result))) return null;
    if (!protective.has(name) && !namesItsMatter(name, payloadOf(stdin))) return null;
    const payload = payloadOf(stdin);
    if (payload && typeof payload.hook_event_name === 'string' && payload.hook_event_name !== 'PreToolUse') return null;
    return blockResult(payload ?? {}, `${name} could not finish its check (its file is missing or it failed), so this call was not judged.`, result.guard, 'critical');
}

// Two guards outside PROTECTIVE judge one critical act each: a commit, a push or a merge, and a guard switched off. The words a call
// that does one shows, every pattern of a row together; any other call goes on when the guard fails. The first row speaks only where
// the gate's own readers give no answer (publishes): 'git log origin/release' shows its words too. The second row names
// the files the config guard watches (settingsAt, STORE_RE), the two folders named whole (a copy, an extract, a removal, a `cd`) and
// the plugin CLI; a line that only reads them is none of its matter (onlyReads).
const COMMIT_GATE = 'guard-ungated-commit';
const CRITICAL_MATTER: Readonly<Record<string, readonly RegExp[]>> = {
    [COMMIT_GATE]: [/\b(?:git|gh|glab|hub|tea|az)\b/i, /\b(?:commit|push|merge|release|create|completed)\b/i],
    'guard-config-protection': [new RegExp([
        String.raw`(?<![\w.-]|\.vscode[\\/])(?:managed-)?settings(?:\.local)?\.json|managed-settings\.d\b`,
        String.raw`\.alfred[\\/](?:\.?variables|workspace\.json|\.sensitive-paths|stack(?:[\\/]rules\b|[\\/]?(?![\w.\\/-])))`,
        String.raw`\.(?:claude|cursor)[\\/]hooks|\.(?:claude|alfred)[\\/]?(?![\w.\\/*-])`,
        String.raw`ALFRED_CODE_|\bclaude(?:\.\w+)?["']?\s+plugins?\b`,
    ].join('|'), 'i')],
};
const showsWords = (name: string, text: string): boolean => CRITICAL_MATTER[name]?.every((re) => re.test(text)) === true;
function namesItsMatter(name: string, payload: Payload | null): boolean
{
    const input = payload?.tool_input;
    if (!payload || !input || !Object.hasOwn(CRITICAL_MATTER, name)) return false;
    try { if (name === COMMIT_GATE && preludeOf()?.cursorStandDown(payload, `${name}.js`)) return false; } // the gate judges nothing in Cursor
    catch { /* a prelude that is not whole: the gate counts as on */ }
    const text = [input.command, input.file_path, input.notebook_path].filter((v) => typeof v === 'string').join('\n');
    return name === COMMIT_GATE ? publishes(input.command, folderOf(payload)) : showsWords(name, text) && !onlyReads(input.command, folderOf(payload));
}
const folderOf = (payload: Payload): string => payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd();
const shellReader = () => require('./shell-writes.mts') as typeof import('./shell-writes.mts');

// Whether the shell reader finds nothing but reads in a line ('ls .claude'): no write, no git write, no script, no inline code and
// nothing it could not read. A plugin command may be the switch itself, and a reader that fails has shown nothing: both ask.
function onlyReads(command: unknown, cwd: string): boolean
{
    if (typeof command !== 'string' || /\bplugins?\b/i.test(command)) return false;
    try
    {
        const scan = shellReader().scanShell(command, { cwd, landing: true });
        return [scan.targets, scan.unread, scan.carried, scan.gitWrites, scan.runtimes].every((found) => !found?.length);
    }
    catch { return false; }
}

// What the commit gate holds: a commit, a push, a git call whose verb is an alias or built by the shell, and a merge or a branch write
// through a forge's CLI or its API (curl, Invoke-RestMethod, inline code). A local merge and a release count too. The gate's own
// readers say it, so a read asks nothing here. Where a reader does not load or fails, the words above or a forge's API path decide,
// in the line and in the scripts it runs.
const FORGE_PATH = /\/(?:pulls|pullrequests|merge_requests|merges|refs|branches|tags|releases|contents|graphql|repository\/(?:commits|files))\b/i;
function withScripts(command: string, cwd: string): string
{
    try { return [command, ...shellReader().carriedScripts(command, { cwd, files: true }).map((script) => script.text)].join('\n'); }
    catch { return command; }
}
function publishes(command: unknown, cwd: string): boolean
{
    if (typeof command !== 'string' || !command.trim()) return false;
    try
    {
        const read = shellReader().gitText(command, cwd);
        if (read.unreadAt >= 0 || read.calls.some((call) => call.opaque || (call.xargs && !call.sub) || call.sub === 'commit' || call.sub === 'push'
            || (call.sub === 'merge' && !call.argv.includes('--abort')))) return true;
        const forge = require('./forge.mts') as typeof import('./forge.mts');
        return forge.classifyCommand(read.command, cwd, { parsed: read.parsed }).some((act) => act.strength === 'unknown' || forge.PUBLISH.has(act.concept)
            || act.concept === forge.CONCEPTS.RELEASE || (act.concept === forge.CONCEPTS.CREATE && act.transport === 'shell'));
    }
    catch
    {
        const text = withScripts(command, cwd);
        return showsWords(COMMIT_GATE, text) || FORGE_PATH.test(text);
    }
}

// Whether a guard's answer is a deny - an exit 2 or a JSON `permissionDecision: deny`. An ask is no deny: the protective
// run goes on, so every later guard judges the call and the one prompt names every harm.
export function isDenied(result: GuardResult | null | undefined): boolean
{
    if (!result) return false;
    if (result.code === 2) return true;
    const { json } = parseOut(result.stdout);
    const hso: Hso = json && json.hookSpecificOutput && typeof json.hookSpecificOutput === 'object' ? json.hookSpecificOutput : {};
    return hso.permissionDecision === 'deny';
}

// Whether a guard's answer holds the call back at all: a deny, an ask or a `decision: block`.
export function refuses(result: GuardResult): boolean
{
    const { json } = parseOut(result.stdout);
    return isDenied(result) || json?.hookSpecificOutput?.permissionDecision === 'ask' || json?.decision === 'block';
}

// The prelude beside this file, or null where a copy set has none (a block ask then reads as any other context).
function preludeOf(): Prelude | null
{
    try { return require('./hook-prelude.mts') as Prelude; }
    catch { return null; }
}

// The helper's recommendation line ends each of its prompts (hook-prelude-host.mts ASK_RECOMMENDATION). Joined prompts keep it once,
// after the last text, so the user reads one recommendation and never a copy beside each harm.
const RECOMMENDED_LINE_RE = /\nRecommended: [^\n]*$/; // its own line only: a missing-helper ask's mid-line advice stays
function joinPrompts(reasons: string[]): string
{
    let recommended = '';
    const texts = reasons.map((reason) =>
    {
        const m = RECOMMENDED_LINE_RE.exec(reason);
        if (!m) return reason;
        recommended = recommended || m[0].replace(/^\n/, '');
        return reason.slice(0, m.index);
    });
    return [texts.join('\n\n'), recommended].filter(Boolean).join('\n');
}

export function combine(results: GuardResult[]): Combined
{
    const blocks: Array<{ text: string; exit: boolean }> = [];
    const contexts: Context[] = [];
    const notes: string[] = [];
    const inputs: Array<Record<string, unknown>> = [];
    const asks: string[] = [];
    // texts of an `after` result: a block that is read behind every other guard's reason, asks included
    const last: string[] = [];
    let lastExits = false;
    let decision: { value: string | undefined; reason: string | undefined; reasons: Array<string | undefined> } | null = null;
    for (const r of results)
    {
        if (!r || r.missing) continue;
        const { json, invalid } = parseOut(r.stdout);
        const hso: Hso = json && json.hookSpecificOutput && typeof json.hookSpecificOutput === 'object' ? json.hookSpecificOutput : {};
        const asked = askedReason(hso, preludeOf());
        if (typeof hso.additionalContext === 'string' && hso.additionalContext) contexts.push({ text: hso.additionalContext, asked: asked !== null });
        if (json && typeof json.systemMessage === 'string' && json.systemMessage) notes.push(json.systemMessage);
        const reason = hso.permissionDecision === 'deny' ? String(hso.permissionDecisionReason || '')
            : json && json.decision === 'block' ? String(json.reason || '') : null;
        if (r.after)
        {
            last.push(reason || r.stderr);
            lastExits ||= r.code === 2;
            continue;
        }
        // Exit 2 blocks whatever the JSON says; its message is the JSON's blocking reason, else stderr.
        if (r.code === 2) { blocks.push({ text: reason || r.stderr, exit: true }); continue; }
        if (invalid || (!json && r.code !== 0))
        {
            notes.push(`${r.guard} hook error (non-blocking): ${firstLine(r.stderr) || (invalid ? 'its output is not valid JSON' : `exit ${r.code}`)}`);
            continue;
        }
        // A guard that answered at exit 0 and could not run one of its checks: its line would be dropped with its stderr.
        const skipped = r.code === 0 ? NOT_RUN_RE.exec(String(r.stderr || ''))?.[0] : undefined;
        if (skipped) notes.push(skipped);
        if (reason !== null) { blocks.push({ text: reason, exit: false }); continue; }
        if (hso.updatedInput && typeof hso.updatedInput === 'object' && !Array.isArray(hso.updatedInput)) inputs.push(hso.updatedInput);
        // beside a block, an ask rides as the full reason the model would get on a decline, when the ask is a block ask
        if (hso.permissionDecision === 'ask' && hso.permissionDecisionReason) asks.push(asked !== null ? asked : String(hso.permissionDecisionReason));
        // two guards that both ask: the prompt names every reason, a blank line between, so no harm is hidden behind another (spec D2)
        if (decision && hso.permissionDecision === 'ask' && decision.value === 'ask' && hso.permissionDecisionReason)
        {
            decision.reasons.push(hso.permissionDecisionReason);
            decision.reason = joinPrompts(decision.reasons.filter((reason): reason is string => Boolean(reason)));
        }
        else if ((RANK[hso.permissionDecision ?? ''] ?? 0) > (decision ? (RANK[decision.value ?? ''] ?? 0) : 0))
            decision = { value: hso.permissionDecision, reason: hso.permissionDecisionReason, reasons: [hso.permissionDecisionReason] };
    }

    const out = (code: number, hso: Hso, stderr = ''): Combined =>
    {
        const body: { systemMessage?: string; hookSpecificOutput?: Hso } = {};
        if (notes.length) body.systemMessage = notes.join('\n');
        if (Object.keys(hso).length) body.hookSpecificOutput = { hookEventName: 'PreToolUse', ...hso };
        return { code, stdout: Object.keys(body).length ? JSON.stringify(body) : '', stderr };
    };
    // A block ends the call and nobody was asked, so a block ask's 'A guard asked the user' context does not ride beside it: its
    // full reason is already in the `Also:` line. Any other context rides as before.
    // A plain note joins the next with a line break; a block ask's model text is a paragraph, so it is set apart by a blank line.
    const contextOf = (list: Context[]) => (list.length
        ? { additionalContext: list.reduce((all, c, k) => (k ? `${all}${c.asked || list[k - 1]?.asked ? '\n\n' : '\n'}${c.text}` : c.text), '') }
        : {});
    const blocked = blocks.length > 0 || last.length > 0;
    const context = blocked ? contextOf(contexts.filter((c) => !c.asked)) : contextOf(contexts);
    // A block ends the call, so an ask beside it would be lost: its reason rides after the block's (2026-11-21).
    const withAsks = (text: string) => (asks.length
        ? `${text.replace(/\s+$/, '')}\n\n${asks.map((a) => `Also: ${a}`).join('\n\n')}${/\n$/.test(text) ? '\n' : ''}`
        : text);
    const behind = (text: string) => (last.length ? [text.replace(/\s+$/, ''), ...last].filter(Boolean).join('\n\n') : text);
    if (blocked)
    {
        // with no block of their own the other guards' asks lead, in full
        const led = (text: string) => behind(blocks.length ? withAsks(text) : asks.join('\n\n'));
        // Every block an exit-2 guard would have raised stays an exit 2, so the model reads it the way it
        // read that guard; a set of JSON denies alone stays one JSON deny (measured on CLI 2.1.283: an
        // exit 2 beside a JSON deny shows the exit-2 text, bracketed with the command; a JSON deny, without).
        if (lastExits || blocks.some((b) => b.exit))
            return out(2, context, led(blocks.length === 1 ? (blocks[0]?.text ?? '') : `${joinBlocks(blocks.map((b) => b.text))}\n`));
        return out(0, { permissionDecision: 'deny', permissionDecisionReason: led(joinBlocks(blocks.map((b) => b.text))), ...context }); // guard-ask: combine re-emits a deny
    }
    const hso: Hso = {};
    if (decision)
    {
        hso.permissionDecision = decision.value;
        if (decision.reason !== undefined) hso.permissionDecisionReason = decision.reason;
    }
    if (inputs.length) hso.updatedInput = Object.assign({}, ...inputs);
    return out(0, { ...hso, ...context });
}

// The decision, class and run of the block the dispatcher just answered; {} where the prelude is missing or no verdict was set.
function verdictFieldsOf(prelude: Prelude | null): object
{
    try { return prelude && typeof prelude.verdictFields === 'function' ? prelude.verdictFields() : {}; }
    catch { return {}; }
}

// One row in the session's hook-blocks ledger under the dispatcher's own name - its own checks' rows and the slow probe. A block
// row is written AFTER its blockResult, so it carries the verdict's fields; a row naming a `mode` is a measurement and carries none.
// A repo never set up writes none (GATE 4); telemetry never changes a verdict.
export function ledgerRow(payload: Payload, prelude: Prelude | null, fields: LedgerFields): void
{
    try
    {
        if (prelude && prelude.neverSetUp && prelude.neverSetUp()) return;
        const envOf = prelude && prelude.envOf ? prelude.envOf : (env: Record<string, string | undefined>, k: string) => env[`ALFRED_CODE_${k}`];
        const root = process.env.CLAUDE_PROJECT_DIR || (typeof payload.cwd === 'string' && payload.cwd) || process.cwd();
        const dir = (() => { try { const layout = require('./layout.mts') as typeof import('./layout.mts'); return layout.statsPath(root, ['hook-blocks']); } catch { return path.resolve(root, envOf(process.env, 'DOCS_PATH') || '.alfred/docs', 'hook-blocks'); } })();
        fs.mkdirSync(dir, { recursive: true });
        fs.appendFileSync(path.join(dir, `${String(payload.session_id || 'nosession').replace(/[^\w.-]/g, '_')}.jsonl`), JSON.stringify({
            ts: new Date().toISOString(), hook: `${SELF}.js`, event: payload.hook_event_name || '', tool: String(payload.tool_name || ''), ...fields,
            ...(fields.mode ? {} : verdictFieldsOf(prelude)),
        }) + '\n');
    }
    catch { /* telemetry never changes a verdict */ }
}

// ---- the clock -----------------------------------------------------------------------------------
// A dispatcher past half of its row's own time limit refuses the call and says why, before Claude Code kills it with no
// reason: 21 calls on a starved machine were killed after 112-437s and left no record. It refuses (a deny, at every level:
// no prompt lets an unjudged call through) and writes the slow row there, since a killed run writes none. Null where a
// guard has already denied: that reason stands alone. One guard stuck inside one call is still killed by Claude Code.
const LATE_ADVICE = 'The machine is slow, nothing is wrong with the call. Wait, then send the same call once more. Do not split or reword it.';
export function lateRefusal(stdin: Buffer, self: string, at: string, results: GuardResult[], spent: Record<string, number>): GuardResult | null
{
    const ms = Math.round(performance.now());
    const payload = payloadOf(stdin) ?? {};
    const prelude = preludeOf();
    try
    {
        if (!prelude?.standDown(self))
            ledgerRow(payload, prelude, { hook: `${self}.js`, mode: 'probe', kind: 'slow', reason: `probe: slow - ${self} refused at ${at} after ${ms}ms`,
                detail: { branch: 'deadline', guard: at, total_ms: ms, guards: spent } });
    }
    catch { /* telemetry never changes a verdict */ }
    if (results.some(isDenied)) return null;
    const text = `Blocked: ${self} ran out of time at ${at} after ${Math.round(ms / 1000)}s, so this call was not judged. ${LATE_ADVICE}`;
    return blockResult(payload, text, `${at}.js`, 'routine', undefined, true);
}

// The reason an inner guard's block ask carries for the model: after ASKED_PREFIX its additionalContext ends with
// 'If the user declined: <the full reason>'. Any other ask (a guard's own question, no block) gives null and is ignored.
const DECLINED_MARK = 'If the user declined: ';
export function askedReason(hso: Hso, prelude: Prelude | null): string | null
{
    if (hso.permissionDecision !== 'ask' || !prelude || typeof prelude.ASKED_PREFIX !== 'string') return null;
    const context = String(hso.additionalContext || '');
    if (!context.startsWith(prelude.ASKED_PREFIX)) return null;
    const at = context.indexOf(DECLINED_MARK);
    return at < 0 ? null : context.slice(at + DECLINED_MARK.length);
}
