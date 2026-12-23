// The retired-name, legacy-name, old-location, superpowers-cite and retired-quality checks, with the umbrella topics and the repo text files.
import fs from 'fs';
import path from 'path';
import { loadManifest } from '../install/manifest.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { LAYOUT_MOVES, type LayoutMove } from '../../stack/hooks/layout.mts';
import { type TextFile, type RetiredMap, type Umbrella, type JsonString, type JsonFrame, ROOT } from './constants.mts';
import { escapeRe } from './checks-1.mts';

// 56. A retired plugin's NAME does not outlive the plugin in shipped text. The seats kept its
// disciplines inline under house terms; a leftover name points a seat at a plugin no install
// carries, and the interaction rule already bans its code markers.
const RETIRED_TERMS = [
    { name: 'ponytail', re: /\bponytail/i, use: "the house terms are 'build lean' / 'question the need' / 'over-build review'" },
    // 2.0.0 (the plugins audit, 2026-09-26): two third-party picks no install used.
    { name: 'security-guidance', re: /\bsecurity-guidance\b/i, use: 'what took its place is `/security-review`, the security-auditor seat and the commit checkpoint\'s security half' },
    { name: 'claude-md-management', re: /\bclaude-md-management\b/i, use: 'what took its place is the AGENTS.md skill in the core (habits-adjust-agents-md)' },
];
export function lintRetiredNames(files: TextFile[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
        text.split('\n').forEach((line, i) =>
        {
            for (const t of RETIRED_TERMS)
                if (t.re.test(line)) out.push(`${file}:${i + 1} names the retired '${t.name}' plugin - ${t.use}`);
        });
    return out;
}
export function stackTextFiles(root = ROOT): TextFile[]
{
    const files: TextFile[] = [];
    const walk = (dir: string): void =>
    {
        for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        {
            const full = path.join(dir, e.name);
            if (e.isDirectory()) walk(full);
            else if (/\.(md|mdc|js|mts|json|sh|ps1|ya?ml|txt)$/.test(e.name))
                files.push({ file: path.relative(root, full).split(path.sep).join('/'), text: fs.readFileSync(full, 'utf8') });
        }
    };
    walk(path.join(root, 'stack'));
    return files;
}

// 57. The 1.x name is gone. 2.0.0 renamed the stack to alfred-code, and every install has since moved
// across, so no reader of the old spellings is left - one anywhere in a tracked file is a dead reader
// come back or a new thing named after a retired product. No marker or file passes. The pattern is
// assembled from parts so this file never spells the name it looks for.
const OLD = ['claude', 'stack'];
const LEGACY_NAME = new RegExp(`${OLD.join('[-_ ]?')}|${OLD[0]}_DOCS_PATH`, 'gi');
export function lintLegacyNames(files: TextFile[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
        text.split('\n').forEach((line, i) =>
        {
            const hits = [...new Set(line.match(LEGACY_NAME) || [])];
            if (hits.length) out.push(`${file}:${i + 1} spells the retired 1.x name (${hits.join(', ')}) - use alfred-code / ALFRED_CODE_.`);
        });
    return out;
}
// 65. 2.8.0 moved the hooks' state and ledgers into the data root and the flow docs under work/ and quality/, and
// capture-quality the coverage doc to quality/COVERAGE-QUALITY.md (stack/hooks/layout.mts LAYOUT_MOVES, which update applies); a text naming an old home sends the model to a folder the
// update emptied. A hook's skew-window read - the fallback of a layout.mts read, or a line that says legacy, pre-2.8.0
// or before 2.8.0 - passes in code; markdown gets no such pass. The move map, the migration, the tests, the history,
// the evidence, a dated report and the retired-text fixtures name the old homes on purpose.
const OLD_LOCATION_EXEMPT = /^stack\/hooks\/layout(-plans)?\.mts$|^scripts\/install\/docs(-(preferences|architecture|domains|root))?\.mts$|\.test\.(js|mts)$|^setup-plugin\/references\/update-history\.md$|^docs\/.*-evidence\.md$|^docs\/[^/]*-\d{4}-\d{2}-\d{2}\.md$|^docs\/superpowers\/|^scripts\/fixtures\//;
const OLD_LOCATIONS = (() =>
{
    const moves = LAYOUT_MOVES.filter((m) => !m.removeIfEmpty);
    const home = (m: Readonly<LayoutMove>): string => (m.base === 'data' ? '<data root>' : '<docs-path>');
    // a `rename` row lists what it renames, the folder taking a trailing slash (capture-quality, 2026-10-29)
    const renames = (m: Readonly<LayoutMove>): string => (m.rename ? ` (${Object.entries(m.rename).map(([a, b]) => (/\./.test(a) ? `${a} -> ${b}` : `${a}/ -> ${b}/`)).join(', ')})` : '');
    const to = new Map(moves.map((m) => [m.from, m.split ? `${home(m)}/state/approvals or ${home(m)}/state/sessions` : `${home(m)}/${m.to}${renames(m)}`]));
    const names = moves.map((m) => m.from.replace(/[.]/g, '\\.')).join('|');
    const root = String.raw`<docs(?:-path|-root| root)?>|&lt;docs(?:-path|-root| root)?&gt;|\.alfred/docs|\$\{docs\w*\}`;
    return {
        to,
        re: new RegExp(String.raw`((?:${root})/|(?:docsRootEnv\(\)|'\.alfred/docs'),\s*')(${names})(?![\w-]|\.\w)`, 'g'),
    };
})();
export function lintOldLocations(files: TextFile[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
    {
        if (OLD_LOCATION_EXEMPT.test(file)) continue;
        const code = /\.(?:[cm]?js|mts)$/.test(file);
        text.split('\n').forEach((line, i) =>
        {
            if (code && /\blayout\b|legacy|(?:pre-|before )2\.8\.0/i.test(line)) return;
            for (const m of line.matchAll(OLD_LOCATIONS.re))
            {
                const where = (m[1] ?? '').endsWith('/') ? `${m[1]}${m[2]}` : `${m[1]}${m[2]}'`;
                out.push(`${file}:${i + 1} names the moved location ${where} - use ${OLD_LOCATIONS.to.get(m[2] ?? '')} (stack/hooks/layout.mts LAYOUT_MOVES)`);
            }
        });
    }
    return out;
}
// 74. The variables file is variables.json; its old name is defined in layout-variables-json.mts as OLD_VARIABLES_FILE
// and OLD_VARIABLES_LEDGER (layout-variables.mts re-exports them), and a string, template, regex or comment elsewhere
// in code that spells the old name sends a reader to a file the update renamed. Each exemption holds for one file and one
// full line shape: the two definitions in layout-variables-json.mts and the ledger label stamp-ledger.mts defines itself
// (the session hooks load it standalone), and the backup literal in its one home: the constant in variables-convert.mts
// (data-root.mts reads that constant). A line of code that names the backup anywhere else is judged as it stands. On a
// comment line (a trimmed line opening with //, /* or *; a # is a private class field in these file kinds) the backup
// name, with its optional number, is stripped first, so a comment may name the backup but not the old file beside it. A test is out of scope; the docs
// twin is check 74b. This file spells the old name in no line, so it needs no exemption of its own and a stray name here
// is judged like any other. The regexes are built from DOT_OLD, assembled from parts the way check 57 does for the 1.x
// name (OLD, check 57 above): the technique only keeps this file's own lines clean, it is no way past the check.
const DOT_OLD = '\\.' + 'variables';
const OLD_VARIABLES_NAME = new RegExp(`(^|[^\\w.])${DOT_OLD}\\b`);
// A line as written, for an exemption that holds one exact line: every regex character in it is escaped.
const exactLine = (...parts: string[]): string => parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join(`${DOT_OLD}\\.bak`);
const OLD_VARIABLES_EXEMPT: Readonly<Record<string, RegExp>> = {
    'stack/hooks/layout-variables-json.mts': new RegExp(`^export const OLD_VARIABLES_(?:FILE|LEDGER) = '${DOT_OLD}';$`),
    'scripts/install/stamp-ledger.mts': new RegExp(`^const OLD_VARIABLES_LEDGER = '${DOT_OLD}';$`),
    'scripts/install/variables-convert.mts': new RegExp(`^${exactLine("export const BACKUP_NAME = '", "';")}$`),
};
const OLD_VARIABLES_BACKUP = new RegExp(`${DOT_OLD}\\.bak(?:\\.\\d+)?(?!\\w)`, 'g');
const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;
export function lintOldVariablesName(files: TextFile[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
    {
        if (!/^(?:stack|scripts|setup-plugin\/hooks)\//.test(file) || !/\.(?:mts|[cm]?js)$/.test(file)) continue;
        const exempt = Object.hasOwn(OLD_VARIABLES_EXEMPT, file) ? OLD_VARIABLES_EXEMPT[file] : undefined;
        String(text).split('\n').forEach((line, i) =>
        {
            if (!OLD_VARIABLES_NAME.test(line)) return;
            if (exempt?.test(line.replace(/\r$/, ''))) return;
            if (COMMENT_LINE.test(line) && !OLD_VARIABLES_NAME.test(line.replace(OLD_VARIABLES_BACKUP, ' '))) return;
            out.push(`${file}:${i + 1} names the old variables file - use VARIABLES_FILE / OLD_VARIABLES_FILE from layout-variables.mts (check 74)`);
        });
    }
    return out;
}
// 74b. The docs twin of check 74: a tracked .md, .json, .html or .sh file that names the old variables file sends a
// reader to a file the update renamed. The same name pattern, built from DOT_OLD. Out of scope: tests/, the machine-local
// docs/superpowers/ folder and the two old-state fixture folders (an old install's stub and the frozen command bodies,
// which the goldens cite by line number). Records name the old file on purpose and pass: docs/*-evidence.md,
// docs/workspace-layering-matrix.md, and in the update history every line before the 3.29.0 heading. Inside that entry
// only its own line shapes pass (the both-files bullet's lead and the rollback command); any other line there is judged,
// and a history with no such heading is one finding, since the Records could not be told from the entry. One more
// exemption: a bench scaffold under meta/skill-comply/ names the old file in one line, OLD=<path>, because the before
// arm of a bench is an older release that still reads it. Two shapes are stripped from every line before it is matched,
// so a stray name on the same line still fails: the phrase a walk uses where the update converts the file, and the
// backup name with its optional number.
const OLD_VARIABLES_DOCS_SCOPE = /\.(?:md|json|html|sh)$/;
const OLD_VARIABLES_DOCS_OUT = /^(?:tests|docs\/superpowers)\/|^scripts\/fixtures\/command-scripts\/(?:older-install|bodies)\//;
const OLD_VARIABLES_DOCS_RECORD = /^docs\/(?:[^/]*-evidence|workspace-layering-matrix)\.md$/;
const OLD_VARIABLES_PHRASE = new RegExp(`the old variables file \\(${DOT_OLD}\\)`, 'g');
const OLD_VARIABLES_BACKUP_NAME = new RegExp(`${DOT_OLD}\\.bak(?:\\.\\d+)?(?!\\w)`, 'g');
const OLD_VARIABLES_SCAFFOLD = /^meta\/skill-comply\/[^/]+\/scaffold\.sh$/;
const OLD_VARIABLES_SCAFFOLD_LINE = new RegExp(`^OLD=\\.alfred/${DOT_OLD}$`);
const UPDATE_HISTORY = 'setup-plugin/references/update-history.md';
const UPDATE_HISTORY_ENTRY = "## after 3.28.0 - the stack's variables move to variables.json";
// The 3.29.0 entry's own shapes, stripped inside the entry only: the lead of the bullet on a file left beside
// variables.json, and the rollback command.
const UPDATE_HISTORY_ENTRY_SHAPES = [
    new RegExp(`^- A \`${DOT_OLD}\` left beside \`variables\\.json\` \\(`),
    new RegExp(`^- To go back to 3\\.28\\.0: \`mv <data root>/${DOT_OLD}\\.bak <data root>/${DOT_OLD}\`, then install 3\\.28\\.0\\.$`),
];
export function lintOldVariablesDocs(files: TextFile[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
    {
        if (!OLD_VARIABLES_DOCS_SCOPE.test(file) || OLD_VARIABLES_DOCS_OUT.test(file) || OLD_VARIABLES_DOCS_RECORD.test(file)) continue;
        const lines = String(text).split('\n').map((l) => l.replace(/\r$/, ''));
        // the history: a line before the 3.29.0 heading is a Record; inside the entry only its own shapes pass
        let recordTo = 0;
        let entryTo = 0;
        if (file === UPDATE_HISTORY)
        {
            const at = lines.indexOf(UPDATE_HISTORY_ENTRY);
            if (at < 0)
            {
                out.push(`${file} has no '${UPDATE_HISTORY_ENTRY}' heading - check 74b cannot tell the Records from the 3.29.0 entry`);
                continue;
            }
            const next = lines.findIndex((l, i) => i > at && /^## /.test(l));
            recordTo = at;
            entryTo = next < 0 ? lines.length : next;
        }
        const scaffold = OLD_VARIABLES_SCAFFOLD.test(file);
        lines.forEach((line, i) =>
        {
            if (i < recordTo || (scaffold && OLD_VARIABLES_SCAFFOLD_LINE.test(line))) return;
            const own = i < entryTo ? UPDATE_HISTORY_ENTRY_SHAPES.reduce((l, re) => l.replace(re, ' '), line) : line;
            const bare = own.replace(OLD_VARIABLES_PHRASE, ' ').replace(OLD_VARIABLES_BACKUP_NAME, ' ');
            if (OLD_VARIABLES_NAME.test(bare)) out.push(`${file}:${i + 1} names the old variables file - use variables.json (check 74b)`);
        });
    }
    return out;
}
// 72. A tracked comment never cites a spec, plan or ledger file under docs/superpowers/ (R167, burn-down 2026-11-04):
// that folder is git-ignored and machine-local, so the pointer leads nowhere for any other reader of a public repo. The
// comment states the rule it needs in place. Code comment lines only (a trimmed line opening with //, # or *) under
// scripts/, tests/, stack/ and setup-plugin/ - a string is a fixture, a folder named with no file points at no design, and a
// path inside another root (.alfred/docs/...) is not this repo's.
const SUPERPOWERS_CITE = /(?<![\w./-])docs\/superpowers\/(?:specs|plans|sdd)\/(?:[\w.-]+\/)*[\w.-]+\.md/;
export function lintSuperpowersCites(files: TextFile[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
    {
        if (!/^(?:scripts|tests|stack|setup-plugin)\//.test(file) || /\.(?:md|json)$/i.test(file)) continue;
        String(text).split('\n').forEach((line, i) =>
        {
            if (/^\s*(?:\/\/|#|\*)/.test(line) && SUPERPOWERS_CITE.test(line))
                out.push(`${file}:${i + 1} cites a file under docs/superpowers/, which is git-ignored and machine-local - state the rule the comment needs in place (check 72)`);
        });
    }
    return out;
}

// 75. No shipped text hands the user a `!` command (the user's rule of 2026-12-22: they may be on a phone, where they
// cannot type one). Read: every shipped `.md`, and a hook's code lines, each alone and with the next. A prohibition and
// shell negation do not match.
const BANG_HANDOFF = [/`! <[^`]*>`/, /\b(?:type|types|paste|pastes|enter|send)\b[^.\n]{0,80}`!(?:`| [^`]+`)/i, /`!`[^.\n]{0,20}\bprefix\b[^.\n]{0,30}\b(?:runs|session)/i, /\bprefix\w*\s+(?:it|them|the command)\s+with\s+`!/i,
    /\b(?:run|give|tell|ask)\b[^.\n]{0,80}`! (?!-)[^`]+`/i, /`!`[^.\n]{0,20}\bbefore\b[^.\n]{0,20}\bcommand\b/i];
export function lintBangHandoff(files: TextFile[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
    {
        const doc = /^(?:stack|setup-plugin)\/.*\.md$/.test(file);
        if (!doc && !/^(?:stack|setup-plugin)\/hooks\/.*\.(?:mts|js)$/.test(file)) continue;
        const lines = String(text).split('\n').map((line) => (doc || !/^\s*(?:\/\/|\*)/.test(line) ? line : ''));
        const hands = (line: string): boolean => BANG_HANDOFF.some((re) => re.test(line));
        lines.forEach((line, i) =>
        {
            const next = lines[i + 1] ?? '';
            if (hands(line) || (!hands(next) && hands(`${line} ${next}`)))
                out.push(`${file}:${i + 1} hands the user a \`!\` command - name the permission rule, or run the act again after their next message (check 75)`);
        });
    }
    return out;
}

// 70. capture-quality holds the three quality captures, the coverage loop is loop-test-coverage-quality and the coverage
// doc is quality/COVERAGE-QUALITY.md (2026-10-29); a text naming an old one sends the model to a skill the update
// pruned or a doc it moved. What names them on purpose is exempt by file or key, never by judgment: the manifest's
// renamed / renamedTopics / retired blocks, conformance's review_load matcher (matched against old transcripts), the
// move map, an installer or hook line that says why it keeps the old name, the tests, fixtures, history and dated docs.
// The skill tokens are every renamed.skills key merged into an umbrella (`umbrellaParts`) or the coverage loop - the map
// is their one home, so a later rename into either joins the check unasked; the doc paths are no skill name and stay
// literal.
const RETIRED_QUALITY_PATHS: [RegExp, string][] = [
    [/(?<![\w-])COVERAGE\.md/g, '`COVERAGE-QUALITY.md`'],
    [/test-coverage\/COVERAGE/g, '`quality/COVERAGE-QUALITY.md`'],
    [/`[^`\n]*(?<![\w-])test-coverage\/[^`\n]*`/g, '`quality/COVERAGE-QUALITY.md` and `quality/coverage-raw/`'],
];
function retiredQualityTokens({ renamedSkills, renamedTopics, umbrellaParts }: RetiredMap): [RegExp, string, string?][]
{
    const umbrellas = new Set(Object.keys(umbrellaParts || {}));
    const skills = Object.entries(renamedSkills || {})
        .filter(([, to]) => umbrellas.has(to) || to === 'loop-test-coverage-quality')
        .map(([old, to]): [RegExp, string] =>
        {
            const topic = (renamedTopics || {})[old];
            return [new RegExp(`(?<![\\w-])${escapeRe(old)}(?![\\w-])`, 'g'),
                `\`${to}${umbrellas.has(to) && topic ? ` ${topic}` : ''}\``];
        });
    return [...skills, ...RETIRED_QUALITY_PATHS, ...RETIRED_AWARENESS_FILES];
}
// The awareness merge (2026-10-29) renamed FILES, which neither the skill tokens nor lint 65's docs-root paths reach: the
// map's two root files, the run book and the retired marker rule, each 'use' text its new name. A bare name right after
// `architecture/` is the folder token's, so a path is flagged once. These tokens alone are exempt by lint 65's files, the
// skew window's two-name readers and the scored transcripts, and by the word 'legacy' on the line or JSON value in any
// file (spec 2.3) - the seat lines name the old home on purpose.
const RETIRED_AWARENESS_FILES: [RegExp, string, string][] = ([
    [/(?<![\w-])(?<!architecture\/)ARCHITECTURE\.md/g, '`awareness/ARCHITECTURE-AWARENESS.md`'],
    [/(?<![\w-])(?<!architecture\/)ORIENTATION\.md/g, '`awareness/ARCHITECTURE-ORIENTATION-AWARENESS.md`'],
    [/(?<![\w-])PROJECT-AWARENESS\.md/g, '`awareness/RUN-AND-DEBUG-AWARENESS.md`'],
    [/(?<![\w-])architecture\/ARCHITECTURE(?![\w-])/g, '`awareness/ARCHITECTURE-AWARENESS`'],
    [/(?<![\w-])architecture\/ORIENTATION(?![\w-])/g, '`awareness/ARCHITECTURE-ORIENTATION-AWARENESS`'],
    [/(?<![\w-])alfred-architecture\.md/g, '`alfred-awareness.md`'],
] satisfies [RegExp, string][]).map(([re, use]): [RegExp, string, string] => [re, use, 'file']);
const RETIRED_FILE_EXEMPT = new RegExp([OLD_LOCATION_EXEMPT.source, '^stack/mcp/data-root\\.mts$', '^stack/skills/mode-output-scoring/scripts/scorecard(-command\\.mts|-constants\\.mts|\\.js)$', '^stack/skills/mode-output-scoring/references/outputs\\.md$',
    '^stack/skills/capture-awareness/scripts/(awareness-[a-z-]+\\.mts|awareness-state\\.js)$', '^scripts/scan-evidence(-command\\.mts|\\.js)$', '^meta/conformance\\.json$', '^meta/skill-comply/[^/]+/fixtures/'].join('|'));
const RETIRED_QUALITY_EXEMPT = /^stack\/hooks\/layout(-plans)?\.mts$|^setup-plugin\/references\/update-history\.md$|\.test\.(js|mts)$|^tests\/install-renames-fixture\.mts$|^scripts\/fixtures\/|^docs\/.*-evidence\.md$|^docs\/[^/]*-\d{4}-\d{2}-\d{2}\.md$|^docs\/superpowers\/|^scripts\/lint-skills\.mts$/;
const RETIRED_QUALITY_WORDS = /older copy|renamed|retired|\blayout\b|legacy/i;
const RETIRED_MANIFEST_KEYS: readonly unknown[] = ['renamed', 'renamedTopics', 'retired'];
const RETIRED_QUALITY_JSON: Record<string, (at: unknown[]) => boolean> = {
    'meta/stack-manifest.json': (at) => RETIRED_MANIFEST_KEYS.includes(at[0]),
    'meta/conformance.json': (at) => at[0] === 'matchers' && at[1] === 'review_load' && at[2] === 'text_match',
};
// Every string of a JSON text, key or value, with its key path and line - a garbage text yields null.
function jsonStrings(text: string): JsonString[] | null
{
    try { JSON.parse(text); } catch { return null; }
    const out: JsonString[] = [];
    const stack: JsonFrame[] = [];
    let line = 1;
    for (let i = 0; i < text.length; i++)
    {
        const c = text[i];
        if (c === '\n') line++;
        else if (c === '{' || c === '[') stack.push({ arr: c === '[', key: null, index: 0 });
        else if (c === '}' || c === ']') stack.pop();
        else if (c === ',' && stack.length) { const top = stack[stack.length - 1]; if (top) { if (top.arr) top.index++; else top.key = null; } }
        else if (c === '"')
        {
            let j = i + 1;
            while (text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
            const value = JSON.parse(text.slice(i, j + 1));
            const top = stack[stack.length - 1];
            let k = j + 1;
            while (/\s/.test(text[k] || '')) k++;
            const isKey = Boolean(top && !top.arr && text[k] === ':');
            const at: unknown[] = stack.slice(0, -1).map((f) => (f.arr ? f.index : f.key));
            if (top) at.push(isKey ? value : (top.arr ? top.index : top.key));
            if (top && isKey) top.key = value;
            out.push({ value, at, line });
            i = j;
        }
    }
    return out;
}
export function lintRetiredQuality(files: TextFile[], map?: RetiredMap): string[]
{
    if (!map) { const { renamed } = loadManifest(ROOT); map = { renamedSkills: renamed.skills, renamedTopics: renamed.topics, umbrellaParts: renamed.parts }; }
    const tokens = retiredQualityTokens(map);
    const out: string[] = [];
    const hits = (file: string, line: number, text: string): void =>
    {
        for (const [re, use, kind] of tokens)
        {
            if (kind === 'file' && (RETIRED_FILE_EXEMPT.test(file) || /legacy/i.test(text))) continue;
            for (const token of new Set(text.match(re) || []))
                out.push(`${file}:${line} names the retired ${token} - use ${use} (check 70)`);
        }
    };
    for (const { file, text } of files)
    {
        if (RETIRED_QUALITY_EXEMPT.test(file)) continue;
        const exempt = RETIRED_QUALITY_JSON[file];
        const strings = exempt ? jsonStrings(text) : null;
        if (exempt && strings)
        {
            for (const s of strings) if (!exempt(s.at)) hits(file, s.line, s.value);
            continue;
        }
        const code = /^scripts\/install\/[^/]+\.(js|mts)$|^stack\/hooks\/[^/]+\.(js|mts)$/.test(file);
        text.split('\n').forEach((line, i) => { if (!(code && RETIRED_QUALITY_WORDS.test(line))) hits(file, i + 1, line); });
    }
    return out;
}
// 70b. Each umbrella's parts have one home, the manifest's `umbrellaParts`: its router table (`| <part> | <backticked
// words> | ...`, in the umbrella's SKILL.md) has a row per part; capture-quality's words have their code home too,
// hook-prelude.mts QUALITY_TOPICS, which the table lists in the same order; and every renamedTopics row is a renamed.skills
// key merged into an umbrella whose topic is a part of THAT umbrella.
export function lintUmbrellaTopics({ umbrellas, renamedTopics, renamedSkills }: { umbrellas?: Umbrella[]; renamedTopics?: Record<string, string>; renamedSkills?: Record<string, string> }): string[]
{
    const out: string[] = [];
    const byName = new Map((umbrellas || []).map((u) => [u.name, u]));
    for (const { name, routerText, parts, topics } of umbrellas || [])
    {
        const rows = new Map<string, string[]>();
        for (const line of String(routerText || '').split('\n'))
        {
            const cells = line.split('|').map((c) => c.trim());
            if (cells.length > 3 && parts.includes(cells[1] ?? '')) rows.set(cells[1] ?? '', [...(cells[2] ?? '').matchAll(/`([^`]+)`/g)].map((m) => m[1] ?? ''));
        }
        if (topics && Object.keys(topics).join(',') !== parts.join(',')) out.push(`umbrellaParts ${name} lists ${parts.join(', ')} - hook-prelude.mts QUALITY_TOPICS has ${Object.keys(topics).join(', ')} (check 70b)`);
        for (const part of parts)
        {
            const words = topics && topics[part];
            const row = rows.get(part);
            if (!row) out.push(`${name}'s topic table has no row for ${part} - add \`| ${part} | ${(words || [part]).map((w) => `\`${w}\``).join(', ')} | ...\` (check 70b)`);
            else if (words && row.join(',') !== words.join(',')) out.push(`${name}'s topic table lists ${part} as ${row.join(', ') || 'nothing'} - hook-prelude.mts QUALITY_TOPICS has ${words.join(', ')} (check 70b)`);
        }
    }
    for (const [old, topic] of Object.entries(renamedTopics || {}))
    {
        const target = (renamedSkills || {})[old];
        const umbrella = byName.get(target ?? '');
        if (!umbrella) out.push(`renamedTopics ${old}: renamed.skills must map it to an umbrella - one of ${[...byName.keys()].join(', ')} (check 70b)`);
        else if (!umbrella.parts.includes(topic)) out.push(`renamedTopics ${old}: ${topic} is no ${target} part - use one of ${umbrella.parts.join(', ')} (check 70b)`);
    }
    return out;
}
// 76. A catalog skill on `retired.skills` is removed from every install by the update's prune, right after it was copied.
export const lintRetiredLive = (catalog: readonly string[], retired: readonly string[]): string[] => catalog.filter((name) => retired.includes(name))
    .map((name) => `${name} is a catalog skill and on retired.skills: the update would remove the live copy (check 76)`);
// Every tracked text file: `git ls-files` when `root` is a repo's top level, else a walk of the
// tree (the clean export the gate runs in has no .git), node_modules and .git skipped. A file
// holding a NUL byte is binary and skipped.
export function repoTextFiles(root = ROOT): TextFile[]
{
    let names: string[] | null = null;
    try
    {
        const top = rt.execCommand('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        if (fs.realpathSync(top) === fs.realpathSync(root))
            names = rt.execCommand('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
    }
    catch { names = null; }
    if (!names)
    {
        const found: string[] = [];
        names = found;
        const walk = (dir: string, rel: string): void =>
        {
            for (const e of fs.readdirSync(dir, { withFileTypes: true }))
            {
                if (e.name === 'node_modules' || e.name === '.git') continue;
                const r = rel ? `${rel}/${e.name}` : e.name;
                if (e.isDirectory()) walk(path.join(dir, e.name), r);
                else if (e.isFile()) found.push(r);
            }
        };
        walk(root, '');
    }
    const files: TextFile[] = [];
    for (const name of names.sort())
    {
        let buf: Buffer;
        try { buf = fs.readFileSync(path.join(root, name)); } catch { continue; }   // tracked but deleted in the tree
        if (buf.includes(0)) continue;
        files.push({ file: name, text: buf.toString('utf8') });
    }
    return files;
}
