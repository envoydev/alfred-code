// awareness-rule.mts - the --rule mode: the one generated rule of @ imports and the rules it supersedes.
import fs from 'node:fs';
import path from 'node:path';
import type { ComposeInput, ComposedRule, Say } from './awareness-types.mts';
import { AGENTS_DOC, AWARENESS_DIR, BUDGETS, INFO_DOC, MAP_DOC, MAP_LINE_COVERS, RELATED_DOC, RESOURCES_DOC, RULE_REL, RUN_BOOK_NAMES, SKILL_DIR, SUPERSEDED_RULES, USER_DOC } from './awareness-constants.mts';
import { readText, runBookOf, slash, statOf } from './awareness-io.mts';
import { dataRoot } from './awareness-routing.mts';
import { docsRoot, normalize } from './awareness-project.mts';
import { copyTarget, ensureNotOwned } from './awareness-write.mts';

// ---------------------------------------------------------------- --rule: the one generated rule of @ imports

// The import line's path. Claude Code resolves an @ import from the folder of the file holding it
// (code.claude.com/docs/en/memory, 'Import additional files'), so a project-relative docs root is reached from
// .claude/rules/ through ../../; an absolute one is written as it is, and a space is escaped (a bare one ends the path).
export function awarenessImport(docs: unknown, file: string): string
{
    const r = String(docs || '').replace(/\\/g, '/').replace(/\/+$/, '');
    const abs = /^(?:\/|[A-Za-z]:\/|~\/)/.test(r);
    return `@${abs ? '' : '../../'}${r}/${AWARENESS_DIR}/${file}`.replace(/ /g, '\\ ');
}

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

// The map is never imported - it is read by section, and an import loads it whole at every start (spec 1.7): the rule
// carries one pointer line to it whenever it exists, and only that line says the map is not imported, so a project with
// no map is told nothing about one (audit 2026-10-30 RU-17). Exported for lint 33's measure of the generated rule.
export const MAP_LINE = `Architecture map: \`<docs-path>/${AWARENESS_DIR}/${MAP_DOC}\` - only pointed at, never imported: read it by section before a structural change.`;
const mapLineOf = (projectRoot: string, docs: unknown): string | null => (statOf(path.resolve(projectRoot, String(docs), AWARENESS_DIR, MAP_DOC)) ? MAP_LINE : null);

// A root whose workspace record lists a child carries this line right after the rule's frontmatter, so a session inside the
// child reads the child's own awareness rule. The installer writes the same bytes (scripts/install/native-rules.mts).
const CHILD_WINS_LINE = 'For a file under a child project\'s folder, that child\'s own .claude/rules/alfred-awareness.md wins over this one.';
function hasChildren(projectRoot: string): boolean
{
    try
    {
        const record = JSON.parse((readText(path.join(projectRoot, dataRoot(projectRoot), 'workspace.json')) ?? '').replace(/^\uFEFF/, ''));
        const ignored = Array.isArray(record.ignoredChildren) ? record.ignoredChildren : [];
        const listed = (c: unknown) => typeof c === 'string' && c.trim() !== '' && !ignored.some((i: string) => c === i || c.startsWith(`${i}/`));
        return Array.isArray(record.children) && record.children.some(listed);
    }
    catch { return false; }
}
function withChildWins(text: string): string
{
    const close = /^---\n[\s\S]*?\n---\n/.exec(text);
    const at = close ? close[0].length : 0;
    return `${text.slice(0, at)}${CHILD_WINS_LINE}\n${text.slice(at)}`;
}

// The rule from SKILL.md's copy target: the docs root stamped in, one import line per doc, the map's line after them.
// Neither an import nor the map, no rule. An empty slot leaves no blank lines behind it.
export function composeAwarenessRule({ projectRoot, docs, skillText }: ComposeInput = {} as ComposeInput): ComposedRule
{
    const root = docs === undefined ? docsRoot(projectRoot).value : docs;
    const template = copyTarget(skillText === undefined ? readText(path.join(SKILL_DIR, 'SKILL.md')) : skillText);
    if (template === null) return { text: null, imports: [], mapLine: false, error: "no COPY TARGET block in the skill's SKILL.md" };
    const imports = awarenessDocs(projectRoot, root);
    const mapLine = mapLineOf(projectRoot, root);
    if (!imports.length && !mapLine) return { text: null, imports, mapLine: false, error: null };
    let text = template.replace(/^<the script's import lines[^\n]*>$/m, () => imports.map((n) => awarenessImport(root, n)).join('\n'))
        .replace(/^<the script's map line[^\n]*>$/m, () => mapLine || '');
    text = text.split('<docs-path>').join(String(root).replace(/\\/g, '/').replace(/\/+$/, '')).replace(/\n{3,}/g, '\n\n');
    const left = /^<the script's[^\n]*/m.exec(text);
    if (left) return { text: null, imports, mapLine: !!mapLine, error: `the copy target holds a slot this script does not fill: ${left[0].slice(0, 80)}` };
    const body = normalize(`${text}\n`);
    return { text: hasChildren(projectRoot) ? withChildWins(body) : body, imports, mapLine: !!mapLine, error: null };
}

// --rule: compose, compare, write on differs, put the notOwned entry back, remove the superseded rules whose doc is
// now imported. Also the installer's route on an update that moved an older layout in (scripts/install/docs.mts), so
// both write the same bytes; `say` takes its log there.
// A superseded rule goes only when it holds the capture's own text - its stamp, or a description naming the capture
// that generated it; one the user wrote or changed past that still loads, so it is named and kept. The 1.x rule's
// removal was unconditional before this, and stays so. The run-book pointer carries nothing a doc holds, and its shape
// is fixed in every release (one `Run book:` line, the 2026-10-15 one an `@` import beside it), so its body is held to
// that shape too: a line past it is the user's, and deleting the rule would lose it. The inventory rule's body moves into
// AGENTS-AWARENESS.md, and the sibling rule was composed from the entries its doc keeps. The architecture marker's body
// was one fixed line in every release, so it is held to that line the same way.
const ARCH_MARKER_LINE = 'The architecture docs are captured for this project - read them before a structural change.';
const RUN_BOOK_LINE = /^(?:Run book: `[^`]+` - (?:read it before you build, start, log into or hand-check the app\.|the project's workflow, imported below at every session start; follow it before you build, start, log into or hand-check the app, and if its text is not below, Read it first\.)|@\S+)$/;
function capturesOwn(name: string, text: string): boolean
{
    if (name === 'baseline-project-capabilities.md') return true;
    const stamped = /<!--\s*policy-rev:/.test(text) || /^description: [^\n]*generated by \/[a-z-]+/m.test(text);
    if (!stamped || !['alfred-project-awareness.md', 'alfred-architecture.md'].includes(name)) return stamped;
    const body = text.replace(/\r\n/g, '\n').replace(/^---\n[\s\S]*?\n---\n/, '');
    const own = name === 'alfred-architecture.md' ? (l: string) => l === ARCH_MARKER_LINE : (l: string) => RUN_BOOK_LINE.test(l);
    return body.split('\n').map((l) => l.trim()).filter(Boolean).every(own);
}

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
