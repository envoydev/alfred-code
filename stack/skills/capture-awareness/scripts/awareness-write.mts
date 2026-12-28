// awareness-write.mts - the --write, --body and --verify modes: the doc written, compared and verified.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { FreshPlugins, Say, VerifyResult } from './awareness-types.mts';
import { AGENTS_REF, SKILL_DIR } from './awareness-constants.mts';
import { GIT_TIMEOUT_MS } from './awareness-source-constants.mts';
import { agentsDocPath, docLabel, readText, slash } from './awareness-io.mts';
import { copyTarget, normalize, sectionsChanged, withoutCaptured } from './awareness-doc-text.mts';
import { composeDoc, pluginsLineOf, verifyRows } from './awareness-compose.mts';
import { probePlugins } from './awareness-probes.mts';
import { docsRoot } from './awareness-project.mts';
import { ensureNotOwned } from './awareness-watch.mts';
import { inventory } from './awareness-inventory.mts';

export function writeRule(projectRoot: string, refresh: boolean): number
{
    const { out, say, facts } = inventory(projectRoot);
    const pre = facts.pre;
    const drift = pre.first ? 'first capture - no doc before this run'
        : pre.hits.length ? `${pre.hits.length} file(s): ${pre.hits.slice(0, 3).map((h) => h.path).join(', ')}${pre.hits.length > 3 ? ` and ${pre.hits.length - 3} more` : ''}`
            : refresh ? 'none in the tree - a --refresh run' : 'none - PRECHECK empty';
    const finish = (rule: string, verified: string | undefined, code: number) =>
    {
        out.push('REPORT - copy these four lines as they stand into the Agents and Inventory lines:');
        out.push(`Doc:        ${rule}`, `Verify:     ${verified}`, `Inventory:  ${facts.inventoryLine}`, `Drift:      ${drift}`);
        console.log(out.join('\n'));
        return code;
    };
    if (facts.noSource)
    {
        say('WRITE', 'refused - no local skills or seats and no plugin carrying them; the doc is left as it is. Say so and STOP.');
        return finish('not written - no inventory source', 'not run - nothing written', 1);
    }
    const template = copyTarget(readText(path.join(SKILL_DIR, AGENTS_REF)));
    const body = template === null ? null : composeDoc(template, facts);
    if (body === null || body.left)
    {
        say('COMPOSE', `FAIL - ${body === null ? `no COPY TARGET block in the skill's ${AGENTS_REF}` : `the copy target holds a slot this script does not fill: ${(body.left as string).slice(0, 80)}`}; nothing written - a stack defect, report it, never hand-write the doc`);
        return finish('not written - COMPOSE failed', 'not run - nothing written', 1);
    }
    const live = facts.ruleText;
    const bytes = Buffer.byteLength(body.text);
    if (live !== null && withoutCaptured(normalize(live)) === withoutCaptured(body.text))
    {
        say('COMPARE', `identical - not rewritten (${Buffer.byteLength(live)} bytes)`);
        ensureNotOwned(path.dirname(facts.rulePath), say);
        ignoredLine(projectRoot, facts.rulePath, say);
        return finish(`unchanged, not rewritten - ${Buffer.byteLength(live)} bytes`, 'not run - nothing written', 0);
    }
    const changed = live === null ? '' : sectionsChanged(live, body.text);
    if (live !== null && !pre.first && pre.hits.length === 0 && !refresh)
    {
        say('COMPARE', `differs (sections changed: ${changed}) - NOT WRITTEN: the precheck is empty, so only the machine-global plugin state or the skill's own copy target moved. Re-run with \`--write --refresh\` when the user asked for a refresh or that is the plugin state`);
        return finish(`unchanged, not rewritten - ${Buffer.byteLength(live)} bytes (precheck empty)`, 'not run - nothing written', 0);
    }
    try { fs.mkdirSync(path.dirname(facts.rulePath), { recursive: true }); fs.writeFileSync(facts.rulePath, body.text); }
    catch (err)
    {
        say('WRITE', `FAIL - ${facts.docRel} could not be written (${(err as NodeJS.ErrnoException).code || (err as Error).message})`);
        return finish('not written - the write failed', 'not run - nothing written', 1);
    }
    say('COMPARE', live === null ? `differs - no doc yet, WRITTEN ${facts.docRel} (${bytes} bytes)`
        : `differs - WRITTEN ${facts.docRel}, the whole file (live ${Buffer.byteLength(live)} bytes, now ${bytes}); sections changed: ${changed}`);
    ensureNotOwned(path.dirname(facts.rulePath), say);
    ignoredLine(projectRoot, facts.rulePath, say);
    console.log(out.splice(0).join('\n'));
    const result: VerifyResult = {};
    const code = verify(projectRoot, facts.rulePath, result, { pluginsLine: facts.pluginsLine });
    return finish(`${live === null ? 'created' : 'refreshed'} - ${bytes} bytes`, result.verdict, code);
}

// The doc names this machine's plugins, so it never belongs in a shared commit: `git check-ignore` says whether
// git would take it. Outside git, or with no git to ask, there is nothing to say.
function ignoredLine(projectRoot: string, file: string, say: Say): void
{
    const r = spawnSync('git', ['check-ignore', '-q', file], { cwd: projectRoot, encoding: 'utf8', timeout: GIT_TIMEOUT_MS });
    if (r.status === 0) say('IGNORED', 'yes - git keeps the doc out of a commit');
    else if (r.status === 1) say('IGNORED', `no - git would commit ${docLabel(projectRoot, file)}, which names this machine's plugins: a Flags row with /alfred-code:update, which writes the data root's ignore line`);
}

export function compare(projectRoot: string, bodyArg: string): number
{
    const rulePath = agentsDocPath(projectRoot, docsRoot(projectRoot).value);
    const composed = normalize(bodyArg === '-' ? fs.readFileSync(0, 'utf8') : readText(path.resolve(bodyArg)));
    if (composed.trim() === '')
    {
        console.log(`COMPARE:   FAIL - the composed body at ${bodyArg} is empty or unreadable`);
        return 1;
    }
    const live = readText(rulePath);
    if (live === null)
    {
        console.log(`COMPARE:   differs - no doc yet, WRITE ${docLabel(projectRoot, rulePath)} (composed ${Buffer.byteLength(composed)} bytes)`);
        return 0;
    }
    if (withoutCaptured(normalize(live)) === withoutCaptured(composed))
    {
        console.log(`COMPARE:   identical - DO NOT WRITE (${Buffer.byteLength(live)} bytes). Report \`doc unchanged - ${Buffer.byteLength(live)} bytes, not rewritten\`.`);
        return 0;
    }
    console.log(`COMPARE:   differs - WRITE ${docLabel(projectRoot, rulePath)} in ONE call, whole file (live ${Buffer.byteLength(live)} bytes, composed ${Buffer.byteLength(composed)} bytes)`);
    console.log(`  sections changed: ${sectionsChanged(live, composed)}`);
    return 0;
}

function freshPlugins(projectRoot: string): FreshPlugins
{
    const { probe, line } = probePlugins(projectRoot);
    return probe.ok ? { ok: true, line } : { ok: false, reason: probe.reason };
}

// `known.pluginsLine` is the line a --write run just composed from its own probe; a bare --verify probes afresh.
export function verify(projectRoot: string, ruleArg: string, result: VerifyResult = {}, known: { pluginsLine?: string | null } = {}): number
{
    const rulePath = path.resolve(ruleArg);
    const text = readText(rulePath);
    console.log(`=== verify ${slash(path.relative(projectRoot, rulePath)) || rulePath} ===`);
    if (text === null || text.trim() === '')
    {
        console.log('file:          FAIL - absent or empty');
        console.log('VERIFY:        FAIL (1 check)');
        result.verdict = 'FAIL (1 check) - the doc is absent or empty';
        return 1;
    }
    const line = known.pluginsLine ?? null;
    const fresh = pluginsLineOf(text) === null ? null : line === null ? freshPlugins(projectRoot) : { ok: true as const, line };
    const rows = verifyRows(text, { reference: readText(path.join(SKILL_DIR, AGENTS_REF)), docs: docsRoot(projectRoot).value, fresh });
    for (const row of rows) console.log(`${`${row.label}:`.padEnd(15)}${row.ok ? 'ok' : 'FAIL'} - ${row.detail}`);
    const fails = rows.filter((row) => !row.ok).map((row) => row.label);
    result.verdict = fails.length ? `FAIL (${fails.length} check(s): ${fails.join(', ')})` : 'PASS';
    console.log(`VERIFY:        ${result.verdict}`);
    return fails.length ? 1 : 0;
}
