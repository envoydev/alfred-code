// awareness-write.mts - the --write mode: compose the doc, compare it, write it and verify it.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import type { Facts, Say, VerifyResult } from './awareness-types.mts';
import { AGENTS_DOC, AGENTS_REF, REQUIRED_HEADINGS, SKILL_DIR } from './awareness-constants.mts';
import { agentsDocPath, docLabel, readText, slash } from './awareness-io.mts';
import { pluginEntries, probePlugins } from './awareness-probes.mts';
import { UNRESOLVED_SLOT } from './awareness-routing.mts';
import { docsRoot, mcpRowsOf, normalize, policyBlock, sectionsOf, withoutCaptured } from './awareness-project.mts';
import { inventory } from './awareness-inventory.mts';

// ---------------------------------------------------------------- --write: compose, compare, write, verify

// The copy target in the agents reference is the ONE home of the doc's shape (SKILL.md's, of the rule's); --write fills
// its slots from the inventory's own lines, so no row, count or sentence passes through the model (audit 2026-10-10, session 5e550046: the read-template,
// compose, compare and write turns copied script lines by hand for ~60% of the run's context tokens).
export function copyTarget(skillText: string | null): string | null
{
    const lines = (skillText || '').split(/\r?\n/);
    const marker = lines.findIndex((l) => /COPY TARGET/.test(l));
    const open = marker === -1 ? -1 : lines.findIndex((l, i) => i > marker && /^```markdown\s*$/.test(l));
    const close = open === -1 ? -1 : lines.findIndex((l, i) => i > open && /^```\s*$/.test(l));
    return close === -1 ? null : lines.slice(open + 1, close).join('\n');
}

function composeRule(template: string, facts: Facts): { text: string; left: string | null }
{
    const fill = (text: string, re: RegExp, value: string) => text.replace(re, () => value);
    let text = fill(template, /^Captured: <[^>\n]*>$/m, `Captured: ${facts.captured}`);
    text = fill(text, /^<the script's `\/name - clause` rows[^\n]*>$/m, facts.orchestrationRows.join('\n') || 'none');
    // The seats slot runs over two lines and names `<plugin>:<seat>` inside it, so it ends at the first `>` closing a line.
    text = fill(text, /^<the script's SEATS name line[\s\S]*?>$/m, facts.seatsLine);
    text = fill(text, /^<the script's `MCP ROUTING rows` block[^\n]*>$/m, facts.routingRows.join('\n') || 'none');
    text = facts.pluginsLine === null
        ? fill(text, /\n*^## Plugins\n<the script's PLUGINS name line[^\n]*>$/m, '')
        : fill(text, /^<the script's PLUGINS name line[^\n]*>$/m, facts.pluginsLine);
    text = text.split('<docs-path>').join(facts.docs);
    const left = /^<the script's[^\n]*/m.exec(text);
    return { text: normalize(`${text}\n`), left: left ? left[0] : null };
}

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
    const body = template === null ? null : composeRule(template, facts);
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
    fs.mkdirSync(path.dirname(facts.rulePath), { recursive: true });
    fs.writeFileSync(facts.rulePath, body.text);
    say('COMPARE', live === null ? `differs - no doc yet, WRITTEN ${facts.docRel} (${bytes} bytes)`
        : `differs - WRITTEN ${facts.docRel}, the whole file (live ${Buffer.byteLength(live)} bytes, now ${bytes}); sections changed: ${changed}`);
    ensureNotOwned(path.dirname(facts.rulePath), say);
    ignoredLine(projectRoot, facts.rulePath, say);
    console.log(out.splice(0).join('\n'));
    const result: VerifyResult = {};
    const code = verify(projectRoot, facts.rulePath, result, { pluginsLine: facts.pluginsLine });
    return finish(`${live === null ? 'created' : 'refreshed'} - ${bytes} bytes`, result.verdict, code);
}

function sectionsChanged(live: string, composed: string): string
{
    const a = sectionsOf(withoutCaptured(normalize(live)));
    const b = sectionsOf(withoutCaptured(composed));
    return [...new Set([...a.keys(), ...b.keys()])].filter((k) => a.get(k) !== b.get(k)).join(' | ') || '(whitespace only)';
}

// The awareness domain's watch.json carries `notOwned` for the script's own doc, so the docs engine never sections,
// lints or writes it. Read-modify-write here, never by the model: the run book's write of the same file may drop it,
// and the rule step puts it back. A malformed file is the user's to fix - said, never overwritten.
export function ensureNotOwned(dir: string, say: Say = () => {}): boolean
{
    const file = path.join(dir, 'watch.json');
    const raw = readText(file);
    let j: { notOwned?: unknown } = {};
    if (raw !== null)
    {
        try { j = JSON.parse(raw.replace(/^\uFEFF/, '')); }
        catch (err) { say('WATCH', `${slash(file)} is not valid JSON (${(err as Error).message}) - left as it is; the docs engine sections ${AGENTS_DOC} until it is fixed`); return false; }
        if (!j || typeof j !== 'object' || Array.isArray(j)) { say('WATCH', `${slash(file)} is not a JSON object - left as it is`); return false; }
    }
    const owned = Array.isArray(j.notOwned) ? j.notOwned : [];
    if (owned.includes(AGENTS_DOC)) return false;
    j.notOwned = [...owned, AGENTS_DOC];
    // The file keeps its BOM, line ending, indent and final newline - an update merges the map's entries into it and
    // keeps them, so this write must not undo that (two spaces where it shows no indent).
    const text = raw || '';
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const indent = (/^[ \t]+(?=\S)/.exec(text.replace(/^\uFEFF/, '').split(/\r?\n/).find((l) => /^[ \t]+\S/.test(l)) || '') || ['  '])[0];
    const body = `${text.startsWith('\uFEFF') ? '\uFEFF' : ''}${JSON.stringify(j, null, indent).split('\n').join(eol)}${raw === null || /\r?\n$/.test(text) ? eol : ''}`;
    try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, body); }
    catch (err) { say('WATCH', `${slash(file)} could not be written (${(err as NodeJS.ErrnoException).code || (err as Error).message})`); return false; }
    say('WATCH', `${raw === null ? 'created' : 'updated'} the awareness domain's watch.json - notOwned: ${AGENTS_DOC}`);
    return true;
}

// The doc names this machine's plugins, so it never belongs in a shared commit: `git check-ignore` says whether
// git would take it. Outside git, or with no git to ask, there is nothing to say.
function ignoredLine(projectRoot: string, file: string, say: Say): void
{
    const r = spawnSync('git', ['check-ignore', '-q', file], { cwd: projectRoot, encoding: 'utf8', timeout: 5000 });
    if (r.status === 0) say('IGNORED', 'yes - git keeps the doc out of a commit');
    else if (r.status === 1) say('IGNORED', `no - git would commit ${docLabel(projectRoot, file)}, which names this machine's plugins: a Flags row with /alfred-code:update, which writes the data root's ignore line`);
}

export function compare(projectRoot: string, bodyArg: string): number
{
    const rulePath = agentsDocPath(projectRoot, docsRoot(projectRoot).value);
    const composed = normalize(bodyArg === '-' ? fs.readFileSync(0, 'utf8') : readText(path.resolve(bodyArg)));
    if (composed === null || composed.trim() === '')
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

// `known.pluginsLine` is the line a --write run just composed from its own probe; a bare --verify probes afresh.
export function verify(projectRoot: string, ruleArg: string, result: VerifyResult = {}, known: { pluginsLine?: string | null } = {}): number
{
    const rulePath = path.resolve(ruleArg);
    const text = readText(rulePath);
    const fails: string[] = [];
    const line = (label: string, ok: boolean, detail: string) =>
    {
        if (!ok) fails.push(label);
        console.log(`${(`${label}:`).padEnd(15)}${ok ? 'ok' : 'FAIL'} - ${detail}`);
    };
    console.log(`=== verify ${slash(path.relative(projectRoot, rulePath)) || rulePath} ===`);
    if (text === null || text.trim() === '')
    {
        console.log('file:          FAIL - absent or empty');
        console.log('VERIFY:        FAIL (1 check)');
        result.verdict = 'FAIL (1 check) - the doc is absent or empty';
        return 1;
    }

    line('frontmatter', !/^---\r?\n/.test(text), /^---\r?\n/.test(text) ? 'present - the doc is imported whole, so a frontmatter block reaches every session as text' : 'none, as an imported doc needs');

    const skillPolicy = policyBlock(readText(path.join(SKILL_DIR, AGENTS_REF)));
    const rulePolicy = policyBlock(text);
    line('policy-rev', !!(rulePolicy.rev && skillPolicy.rev && rulePolicy.rev === skillPolicy.rev),
        rulePolicy.rev ? `${rulePolicy.rev} vs the skill's ${skillPolicy.rev || 'none'}` : 'no `<!-- policy-rev: ... -->` line - the stamped block was not copied with it');

    const docs = docsRoot(projectRoot).value;
    const back = rulePolicy.lines.map((l) => l.split(docs).join('<docs-path>'));
    const diffAt = skillPolicy.lines.findIndex((l, i) => back[i] !== l);
    const sameLen = back.length === skillPolicy.lines.length;
    line('policy block', sameLen && diffAt === -1,
        sameLen && diffAt === -1 ? `${back.length} lines, verbatim from the skill (\`<docs-path>\` resolved to ${docs})`
            : `differs from the skill at line ${diffAt === -1 ? back.length + 1 : diffAt + 1} of the block - it ships VERBATIM, re-copy it`);

    const missing = REQUIRED_HEADINGS.filter((h) => !new RegExp(`^${h}`, 'm').test(text));
    line('headings', missing.length === 0, missing.length ? `missing: ${missing.join(', ')}` : `${REQUIRED_HEADINGS.length} inventory sections present (Plugins is optional - omitted when the CLI probe failed)`);

    const left = [...new Set([...text.matchAll(UNRESOLVED_SLOT)].map((m) => m[0]))];
    line('slots', left.length === 0, left.length ? `unresolved ${left.join(', ')} - re-paste the script's rows, which carry this project's literal values` : 'none left unfilled');

    const rows = mcpRowsOf(text);
    const bad = (rows || []).filter((r) => !/first call:/.test(r));
    line('mcp rows', rows !== null && bad.length === 0,
        rows === null ? 'no `## MCP routing` section'
            : bad.length ? `${bad.length} of ${rows.length} carry no 'first call:' - ${bad.map((r) => (/^- `([^`]+)`/.exec(r) || [, r.slice(0, 40)])[1]).join(', ')}`
                : `${rows.length} of ${rows.length} carry their 'first call:' line`);

    // The Plugins line against a fresh probe (5e550022: the rule said `csharp-lsp (enabled)` while the CLI listed every row
    // disabled, and VERIFY passed). A rule with no Plugins section, or no CLI to ask, has nothing to compare.
    const pluginsAt = /^## Plugins\r?\n([^\r\n]*)/m.exec(text);
    if (pluginsAt)
    {
        const fresh: { ok: boolean; line: string; reason?: string | undefined } = known.pluginsLine !== undefined && known.pluginsLine !== null
            ? { ok: true, line: known.pluginsLine } : (() => { const p = probePlugins(projectRoot); return { ok: p.probe.ok, line: p.line, reason: p.probe.ok ? undefined : p.probe.reason }; })();
        if (!fresh.ok) line('plugins', true, `not compared - ${fresh.reason}`);
        else
        {
            const said = pluginEntries(pluginsAt[1]);
            const now = pluginEntries(fresh.line);
            const off = [...new Set([...said.keys(), ...now.keys()])].sort()
                .filter((n) => said.get(n) !== now.get(n)).map((n) => `${n}: rule ${said.get(n) || 'absent'}, now ${now.get(n) || 'absent'}`);
            line('plugins', off.length === 0, off.length ? `the Plugins line contradicts a fresh \`claude plugin list\` - ${off.join('; ')}; re-run with --write --refresh`
                : `${now.size} plugin(s), as a fresh \`claude plugin list\` reads them`);
        }
    }

    result.verdict = fails.length ? `FAIL (${fails.length} check(s): ${fails.join(', ')})` : 'PASS';
    console.log(`VERIFY:        ${result.verdict}`);
    return fails.length ? 1 : 0;
}
