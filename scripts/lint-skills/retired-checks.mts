// The names and places the stack left behind: a retired plugin, the 1.x name, a home the 2.8.0 layout moved, the merged captures and
// loops, and a catalog skill on the retired list (checks 56, 57, 65, 70, 70b and 76). Pure.
import { LAYOUT_MOVES, type LayoutMove } from '../../stack/hooks/layout.mts';
import { LEGACY_NAME, OLD_LOCATION_EXEMPT, RETIRED_AWARENESS_FILES, RETIRED_FILE_EXEMPT, RETIRED_QUALITY_EXEMPT, RETIRED_QUALITY_JSON, RETIRED_QUALITY_PATHS, RETIRED_QUALITY_WORDS, RETIRED_TERMS } from './constants-patterns.mts';
import type { JsonFrame, JsonString, RetiredMap, TextFile, Umbrella } from './types.mts';
import { escapeRegExp } from '../core/values.mts';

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

// 57. The 1.x name is gone. 2.0.0 renamed the stack to alfred-code, and every install has since moved
// across, so no reader of the old spellings is left - one anywhere in a tracked file is a dead reader
// come back or a new thing named after a retired product. No marker or file passes. The pattern is
// assembled from parts so this file never spells the name it looks for.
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

// 70. capture-quality holds the three quality captures, loop-quality the three quality loops and the coverage
// doc is quality/COVERAGE-QUALITY.md (2026-10-29); a text naming an old one sends the model to a skill the update
// pruned or a doc it moved. What names them on purpose is exempt by file or key, never by judgment: the manifest's
// renamed / renamedTopics / retired blocks, conformance's review_load matcher (matched against old transcripts), the
// move map, an installer or hook line that says why it keeps the old name, the tests, fixtures, history and dated docs.
// The skill tokens are every renamed.skills key merged into an umbrella (`umbrellaParts`) - the map
// is their one home, so a later rename into one joins the check unasked; the doc paths are no skill name and stay
// literal.
function retiredQualityTokens({ renamedSkills, renamedTopics, umbrellaParts }: RetiredMap): [RegExp, string, string?][]
{
    const umbrellas = new Set(Object.keys(umbrellaParts || {}));
    const skills = Object.entries(renamedSkills || {})
        .filter(([, to]) => umbrellas.has(to))
        .map(([old, to]): [RegExp, string] =>
        {
            const topic = (renamedTopics || {})[old];
            return [new RegExp(`(?<![\\w-])${escapeRegExp(old)}(?![\\w-])`, 'g'),
                `\`${to}${umbrellas.has(to) && topic ? ` ${topic}` : ''}\``];
        });
    return [...skills, ...RETIRED_QUALITY_PATHS, ...RETIRED_AWARENESS_FILES];
}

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

export function retiredQualityFindings(files: TextFile[], map: RetiredMap): string[]
{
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
// quality-args.mts QUALITY_TOPICS, which the table lists in the same order; and every renamedTopics row is a renamed.skills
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
        if (topics && Object.keys(topics).join(',') !== parts.join(',')) out.push(`umbrellaParts ${name} lists ${parts.join(', ')} - quality-args.mts QUALITY_TOPICS has ${Object.keys(topics).join(', ')} (check 70b)`);
        for (const part of parts)
        {
            const words = topics && topics[part];
            const row = rows.get(part);
            if (!row) out.push(`${name}'s topic table has no row for ${part} - add \`| ${part} | ${(words || [part]).map((w) => `\`${w}\``).join(', ')} | ...\` (check 70b)`);
            else if (words && row.join(',') !== words.join(',')) out.push(`${name}'s topic table lists ${part} as ${row.join(', ') || 'nothing'} - quality-args.mts QUALITY_TOPICS has ${words.join(', ')} (check 70b)`);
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
