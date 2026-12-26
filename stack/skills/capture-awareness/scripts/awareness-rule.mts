// awareness-rule.mts - the --rule mode: the one generated rule of @ imports written, and the rules it supersedes removed.
import fs from 'node:fs';
import path from 'node:path';
import type { ComposeInput, ComposedRule, Say } from './awareness-types.mts';
import { AGENTS_DOC, AWARENESS_DIR, BUDGETS, INFO_DOC, MAP_DOC, MAP_LINE_COVERS, RELATED_DOC, RESOURCES_DOC, RULE_REL, RUN_BOOK_NAMES, SKILL_DIR, SUPERSEDED_RULES, USER_DOC } from './awareness-constants.mts';
import { MAP_LINE } from './awareness-rule-constants.mts';
import { readText, runBookOf, slash, statOf } from './awareness-io.mts';
import { copyTarget, normalize } from './awareness-doc-text.mts';
import { capturesOwn, listsChildren, ruleText } from './awareness-rule-text.mts';
import { dataRoot } from './awareness-routing.mts';
import { docsRoot } from './awareness-project.mts';
import { ensureNotOwned } from './awareness-watch.mts';

// Which docs the rule imports, in this order: each that exists, the run book under the name runBookOf picks, the
// related one only once it holds an entry - a standalone repo's 'none' answer is a doc with no section, and importing
// it would cost every session for nothing - and the user's own file whenever it exists, its header alone included.
function awarenessDocs(projectRoot: string, docs: unknown): string[]
{
    const root = path.resolve(projectRoot, String(docs));
    const dir = path.join(root, AWARENESS_DIR);
    return [AGENTS_DOC, INFO_DOC, runBookOf(root), RESOURCES_DOC, RELATED_DOC, USER_DOC].filter((name) =>
    {
        const text = readText(path.join(dir, name));
        if (text === null || text.trim() === '') return false;
        return name !== RELATED_DOC || /^## \S/m.test(text);
    });
}

const mapLineOf = (projectRoot: string, docs: unknown): string | null => (statOf(path.resolve(projectRoot, String(docs), AWARENESS_DIR, MAP_DOC)) ? MAP_LINE : null);

// The rule for this project, from the docs that exist. Neither an import nor the map, no rule.
export function composeAwarenessRule({ projectRoot, docs, skillText }: ComposeInput = {} as ComposeInput): ComposedRule
{
    const root = docs === undefined ? docsRoot(projectRoot).value : docs;
    const template = copyTarget(skillText === undefined ? readText(path.join(SKILL_DIR, 'SKILL.md')) : skillText);
    if (template === null) return { text: null, imports: [], mapLine: false, error: "no COPY TARGET block in the skill's SKILL.md" };
    const imports = awarenessDocs(projectRoot, root);
    const mapLine = mapLineOf(projectRoot, root);
    if (!imports.length && !mapLine) return { text: null, imports, mapLine: false, error: null };
    const childWins = listsChildren(readText(path.join(projectRoot, dataRoot(projectRoot), 'workspace.json')));
    const { text, left } = ruleText(template, { docs: root, imports, mapLine, childWins });
    if (left) return { text: null, imports, mapLine: !!mapLine, error: `the copy target holds a slot this script does not fill: ${left.slice(0, 80)}` };
    return { text, imports, mapLine: !!mapLine, error: null };
}

// --rule: compose, compare, write on differs, put the notOwned entry back, remove the superseded rules whose doc is
// now imported. Also the installer's route on an update that moved an older layout in (scripts/install/docs-architecture.mts), so
// both write the same bytes; `say` takes its log there.
export function writeAwarenessRule(projectRoot: string, { say: sayArg, print = true, docs: docsArg }: { say?: Say; print?: boolean; docs?: unknown } = {}): { code: number; rule: string; imports?: string[]; removed?: string[] }
{
    const out: string[] = [];
    const say: Say = sayArg || ((label: string, value: string) => out.push(`${(`${label}: `).padEnd(11)}${value}`));
    const docs = docsArg === undefined ? docsRoot(projectRoot).value : docsArg;
    const rulePath = path.join(projectRoot, RULE_REL);
    const done = (rule: string, code: number, extra: { imports?: string[]; removed?: string[] } = {}) =>
    {
        out.push(`Rule:       ${rule}`);
        if (print && out.length) console.log(out.join('\n'));
        return { code, rule, ...extra };
    };
    const composed = composeAwarenessRule({ projectRoot, docs });
    if (composed.error)
    {
        say('RULE', `FAIL - ${composed.error}; nothing written - a stack defect, report it, never hand-write the rule`);
        return done('not written - RULE failed', 1);
    }
    // The folder is a docs domain whenever an awareness doc sits in it, an imported one or not: a sibling doc moved in
    // by an update with no entry yet is still the engine's to section.
    const dir = path.resolve(projectRoot, String(docs), AWARENESS_DIR);
    const anyDoc = [AGENTS_DOC, INFO_DOC, ...RUN_BOOK_NAMES, RESOURCES_DOC, RELATED_DOC, USER_DOC, MAP_DOC].some((n) => statOf(path.join(dir, n)));
    if (anyDoc) ensureNotOwned(dir, say);
    if (composed.text === null)
    {
        say('RULE', anyDoc ? `not written - nothing to import yet: ${RELATED_DOC} holds no entry and no other awareness doc exists`
            : `not written - no awareness doc under ${slash(String(docs))}/${AWARENESS_DIR}/ yet; the rules it would supersede are left in place`);
        return done(anyDoc ? 'not written - nothing to import yet' : 'not written - no awareness doc yet', 0, { imports: [] });
    }
    say('IMPORTS', composed.imports.join(', ') || 'none - the map\'s line alone');
    // The budgets are the script's to count, never the model's (spec 1.4): a size line per import, a warning past a cap.
    for (const name of composed.imports)
    {
        const bytes = Buffer.byteLength(readText(path.join(dir, name)) || '');
        say('size', `${name} ${bytes} bytes`);
        if (BUDGETS[name] && bytes > BUDGETS[name]) say('over budget', `${name} ${bytes} of ${BUDGETS[name]} bytes`);
    }
    const live = readText(rulePath);
    let verdict: string;
    if (live !== null && normalize(live) === composed.text) verdict = `unchanged, not rewritten - ${RULE_REL}, ${Buffer.byteLength(live)} bytes`;
    else
    {
        try { fs.mkdirSync(path.dirname(rulePath), { recursive: true }); fs.writeFileSync(rulePath, composed.text); }
        catch (err) { say('RULE', `FAIL - ${RULE_REL} could not be written (${(err as NodeJS.ErrnoException).code || (err as Error).message})`); return done('not written - the write failed', 1); }
        verdict = `${live === null ? 'created' : 'refreshed'} - ${RULE_REL}, ${Buffer.byteLength(composed.text)} bytes, imports ${composed.imports.length}${composed.mapLine ? ', the map\'s line' : ''}`;
    }
    say('RULE', verdict);
    const removed: string[] = [];
    for (const [name, covers] of SUPERSEDED_RULES)
    {
        const file = path.join(projectRoot, '.claude', 'rules', name);
        // the related rule goes once the doc records the user's answer, an empty 'none' doc included
        const covered = covers.some((doc) => composed.imports.includes(doc) || (doc === MAP_LINE_COVERS && composed.mapLine)
            || (doc === RELATED_DOC && readText(path.join(dir, RELATED_DOC)) !== null));
        if (!covered || !statOf(file)) continue;
        if (!capturesOwn(name, readText(file) || ''))
        {
            say('REMOVED', `kept .claude/rules/${name} - it is not the capture's own text, so it still loads beside alfred-awareness.md: merge what you need into the awareness docs and remove it`);
            continue;
        }
        try { fs.rmSync(file); removed.push(name); }
        catch (err) { say('REMOVED', `.claude/rules/${name} is still there - ${(err as NodeJS.ErrnoException).code || (err as Error).message}; name it in the report`); }
    }
    if (removed.length) say('REMOVED', `removed ${removed.map((n) => `.claude/rules/${n}`).join(', ')} - alfred-awareness.md imports their content${removed.includes('alfred-architecture.md') ? ' or points at the map' : ''}`);
    return done(`${verdict}${removed.length ? `; superseded removed: ${removed.join(', ')}` : ''}`, 0, { imports: composed.imports, removed });
}
