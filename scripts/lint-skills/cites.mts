// The cite checks: a load directive that names a skill, an agent or a plugin the install can lack, and a seat's preload claims.
import * as yaml from 'js-yaml';
import { type CiteOptions } from './constants.mts';
import { isObject, escapeRe } from './checks-1.mts';

// A backticked cite of an OPTIONAL skill inside a load directive must carry an
// availability guard, or the model calls Skill(<name>) in a project that never
// installed it and gets 'Unknown skill: <name>' (measured 2026-09-04 in a
// consuming project: the architecture capture told the session to load
// `dotnet-architecture-tests`, which meta/evidence.json installs only when
// NetArchTest/ArchUnitNET is in the manifests). A cite that merely POINTS at a
// skill ('boundary enforcement lives in `x`') is not a directive and is not
// flagged - only an instruction to load it.
//
// Two directive shapes are scanned:
//   A. prose - a load verb in the SAME SENTENCE before the token ('load `x` when
//      judging fit'); scoping to the sentence keeps an earlier 'Load when ...'
//      about the file itself from flagging a later pointer on the same line
//   B. a router-table row - the token sits in the last cell of a row under a
//      '| ... | Load |' header (or '| Also load |' - any header cell whose last WORD is
//      'load'; 'Payload' is not one), which is the house routing shape
//
// The remedy is NOT a guard phrase next to the name. A skill is selected by matching
// what it says it covers against the installed inventory, so a directive that must
// survive a trimmed install DESCRIBES the capability ('the skill covering Angular
// hardening') instead of naming it: the name only works where the skill exists, while
// the description also tells a seat without it what to do. Naming stays correct for a
// skill guaranteed alongside the citing artifact - a frontmatter preload, an own-stack
// skill - which is why the check is scoped to the ones that can be absent.
//
// One escape: a file opening with an explicit '**Availability**' callout blankets its
// cites. That is for the ROUTER HUBS, whose whole content is a name -> area table and
// which are stack-scoped anyway.
// `re-enter` / `re-invoke` are the flow twins' spelling ('re-enter `x`' measured unflagged in three
// always-on skills). `run` / `runs` / `see` were tried and rejected: 'Run migrations (mechanics in
// `x`)' and 'see `x`' are pointers, and the trial flagged 11 of them for zero directives.
const LOAD_VERB = /\b(?:load|loads|invoke|invokes|reach for|pull in|add|consult|open|re-enter|re-invoke)\b/i;
// 35. A load verb is not the only shape a directive takes. Five more route the reader BY NAME with
// no verb at all, and the 2026-09-12 audits measured them walking straight past this scan: a
// `Companions:` list in a description (dotnet-architecture-tests:3, postgres:3), a `Points at ...`
// routing line (devops:3, ionic-security:3), a `routes to` / `routes through` sentence
// (loop-architecture-quality:34, four resolver seats named in an ALWAYS skill), a
// `hands off to` / `dispatches` hand-over, and a `that mechanism is x` pointer. Each one tells the
// reader which artifact owns the next step, which is a directive whatever the verb - and each one
// names something most installs do not have. `routes to` is included beside the brief's
// `routes through` because the measured miss uses it.
const DIRECTIVE_SHAPE = /(?:\bcompanions?(?:\s+skills?)?\s*:|\bpoints?\s+at\b|\broutes?\s+(?:to|through)\b|\bthat\s+mechanism\s+is\b|\bhands?\s+off\s+to\b|\bdispatch(?:es|ed|ing)?\b)/i;
// 35b. The verb can also come AFTER the name, and the scan above only ever read the text BEFORE
// it - so two live directives walked straight past: 'belongs to `x` ... load both alongside this'
// and 'is owned by `x`; reach for it'. Both name a skill the citing install can lack. The trailing
// form is deliberately NARROW - the verb must be followed by a back-reference (both / it / them /
// the pair) rather than a fresh object - because a plain trailing verb turns every pointer into a
// directive ('mechanics live in `x`. Load the migration tool' is two different artifacts), and the
// pointer-versus-directive line is the whole thing this scan protects.
const TRAILING_DIRECTIVE = /\b(?:load|loads|invoke|invokes|reach for|pull in|consult|re-enter|re-invoke)\s+(?:both|it|them|that one|those|the (?:one|pair|two)\b)/i;
const AVAILABILITY_GUARD = /\b(?:in (?:your|the) skill list|not installed|never installed|is absent|are absent|installed only (?:where|when|if)|(?:when|where|if) installed)\b/i;
// A blanket guard covers every cite in its file, and it must be DELIBERATE: an explicit
// '**Availability**' callout carrying a guard phrase. The earlier form also accepted any
// line pairing a guard phrase with a common word ('every', 'rows', 'below'), which silenced
// 13 of 263 files by accident - the architecture capture's SKILL.md among them, the very
// file whose unguarded cite produced the measured 'Unknown skill' error. Proven by mutation:
// a fresh unguarded load directive added to a blanketed file was not flagged.
const AVAILABILITY_BLANKET = /\*\*Availability\b/;

// 38. The blanket covers the callout's OWN SECTION, never the whole file. The router hubs put the
// callout at the top of the routing table it speaks for, and a whole-file blanket then silenced
// every other cite in the file - task-build-from-scratch's line-22 setup-skill names sit ten
// lines above a callout that speaks only for the per-stack scaffolding table, and
// dotnet-web-backend's runs from `## Deep specialists` at the bottom yet covered all 147 lines
// above it. Coverage runs from the callout to the next heading of the SAME or a HIGHER level than
// the heading the callout sits under: a hub whose callout sits under the file's `# title` still
// blankets the whole file, which is what keeps `dotnet` / `frontend` green.
export function availabilityCoverage(lines: string[]): boolean[]
{
    const covered: boolean[] = new Array(lines.length).fill(false);
    const levelOf = (l: string): number => ((/^(#{1,6})\s/.exec(l) || [, ''])[1] ?? '').length;
    for (let i = 0; i < lines.length; i++)
    {
        if (!AVAILABILITY_BLANKET.test((lines[i] ?? '')) || !AVAILABILITY_GUARD.test((lines[i] ?? ''))) continue;
        let level = 1;
        for (let j = i; j >= 0; j--)
        {
            const l = levelOf((lines[j] ?? ''));
            if (l) { level = l; break; }
        }

        for (let k = i; k < lines.length; k++)
        {
            if (k > i && levelOf((lines[k] ?? '')) && levelOf((lines[k] ?? '')) <= level) break;
            covered[k] = true;
        }
    }

    return covered;
}

// A markdown row's cells, in order and WITHOUT dropping empty ones - the column index is what a
// header cell's meaning attaches to, so a blank cell may not shift its neighbours left.
function tableCells(line: string): string[] | null
{
    const t = line.trim();
    if (!t.startsWith('|')) return null;
    const parts = t.split('|');
    parts.shift();
    if (parts.length > 0 && (parts[parts.length - 1] ?? '').trim() === '') parts.pop();

    return parts.map(c => c.trim());
}

// The names a citer is GUARANTEED to have beside it whatever the install: its own frontmatter
// `skills:` preload. Naming those is sanctioned by the house rule, so they never carry a finding.
function frontmatterPreloads(text?: string): Set<string>
{
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text || '');
    const out = new Set<string>();
    if (!fm) return out;
    try
    {
        const meta = yaml.load(fm[1] ?? '');
        if (isObject(meta) && Array.isArray(meta.skills)) for (const s of meta.skills) out.add(String(s).split(':').pop() ?? '');
    }
    catch
    {
        // broken frontmatter is check 18's finding, not this one's
    }

    return out;
}

// Which lines of the frontmatter block NO cite check may scan: every key except `description:` and
// its continuation. The other keys ARE the artifact's own registration - `name:`, and above all the
// `skills:` preload list, which is the house's sanctioned GUARANTEE shape: the skill is injected
// whole at seat start, so a name there is a declaration that it is present, the opposite of an
// unguarded cite. Two seats were permanently red on a YAML list item that cannot carry a content
// clause and has nothing to teach, since the seat already holds the skill. The `description` stays
// in scope: it is shipped prose a router reads, and it is where the measured `Companions:` and
// `Points at` cites live.
function frontmatterSkipLines(lines: string[]): Set<number>
{
    const skip = new Set<number>();
    if (lines[0] !== '---') return skip;
    let inDesc = false;
    for (let i = 1; i < lines.length; i++)
    {
        if (lines[i] === '---') break;
        if (/^description\s*:/.test((lines[i] ?? ''))) { inDesc = true; continue; }
        if (/^[A-Za-z][\w-]*\s*:/.test((lines[i] ?? ''))) inDesc = false;
        if (!inDesc) skip.add(i);
    }

    return skip;
}

// A cite is matched backticked OR bare: every measured miss in the descriptions is bare
// (`Companions: dotnet-testing (the test-suite host)`), and a description is where a name costs the
// most - it is read by a model choosing between installed skills. A path or a longer identifier is
// excluded by the boundaries (`stack/skills/dotnet-migrate/SKILL.md`, `mcp__plugin_alfred-navigation_alfred-navigation__find_symbol`). (mcp-fixture)
// A BARE match is taken only for a HYPHENATED name, though: single-word rosters entries (`mobile`,
// `dotnet`, `npm`, `frontend`) are ordinary English, and the trial flagged 14 sentences that merely
// used the word - 'the mobile stack', 'npm audit'. Those still count backticked, which is how the
// house writes a real cite.
function citeMatcher(names: string[]): RegExp | null
{
    if (names.length === 0) return null;
    const alts = [...names].sort((a, b) => b.length - a.length).map(escapeRe).join('|');

    return new RegExp(`(?<![A-Za-z0-9_./-])(${alts})(?![A-Za-z0-9_-]|\\.[A-Za-z0-9]|/)`, 'g');
}

export function lintOptionalCites(file: string, text: string, optional: Set<string>, opts: CiteOptions = {}): string[]
{
    const findings: string[] = [];
    const agents = opts.agents || new Set<string>();
    const lines = text.split(/\r?\n/);
    const covered = availabilityCoverage(lines);
    const skipFm = frontmatterSkipLines(lines);
    const guaranteed = frontmatterPreloads(text);
    const candidates = [...optional, ...agents]
        .filter(n => n !== opts.self && !guaranteed.has(n));
    const matcher = citeMatcher(candidates);
    if (!matcher) return findings;

    let loadCols = new Set<number>();   // column indices whose header cell ends in 'load' or 'route'
    for (let i = 0; i < lines.length; i++)
    {
        if (covered[i] || skipFm.has(i)) continue;
        const line = (lines[i] ?? '');
        const cells = tableCells(line);
        if (!cells)
        {
            loadCols = new Set<number>();
        }
        else if (!/^[\s:|-]+$/.test(line.trim()))
        {
            const cols = new Set<number>();
            cells.forEach((c, idx) => { if (/(?:^|\s)(?:load|route|routes)$/i.test(c)) cols.add(idx); });
            if (cols.size > 0) loadCols = cols;
        }

        for (const m of line.matchAll(matcher))
        {
            const name = (m[1] ?? '');
            const backticked = line[m.index - 1] === '`' && line[m.index + name.length] === '`';
            if (!backticked && !name.includes('-')) continue;
            const isAgent = agents.has(name) && !optional.has(name);
            const cellRe = new RegExp(`(?<![A-Za-z0-9_./-])${escapeRe(name)}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9]|/)`);
            const inLoadCell = cells !== null && [...loadCols].some(idx => cellRe.test(cells[idx] || ''));
            const before = line.slice(0, m.index);
            const sentence = before.slice(before.lastIndexOf('. ') + 1);
            const rest = line.slice(m.index + name.length);
            const restOfSentence = (rest.split(/\.\s/)[0] ?? '');
            if (!inLoadCell && !LOAD_VERB.test(sentence) && !DIRECTIVE_SHAPE.test(sentence)
                && !TRAILING_DIRECTIVE.test(restOfSentence)) continue;

            const what = isAgent ? 'seat' : 'skill';
            const where = opts.absentIn
                ? `and it is absent in ${opts.absentIn(name, isAgent ? 'agents' : 'skills').join(', ')}, where this ${opts.citerKind || 'artifact'} is still installed`
                : `and that ${what} can be absent here (evidence-gated or opt-in)`;
            findings.push(`${file}:${i + 1} directs a load of \`${name}\` BY NAME, ${where}. `
                + `Describe what the ${what} covers instead, so it is matched from the installed inventory `
                + `and a project without it still knows what to do - or open the section with an `
                + `'**Availability**' callout if it is a router hub`);
        }
    }

    return findings;
}

// 37. A plugin-qualified name (`superpowers:verification-before-completion`) is a cite of a skill
// the stack does not own and cannot guarantee: the plugin is per-install on Claude Code and
// absent wherever it was never installed. Naming it BARE teaches a seat without the plugin
// nothing at all - the 2026-09-12 agent audits found 10 verifiers plus security-auditor resting the
// whole done gate on a bare `superpowers:verification-before-completion`, and 4 resolvers resting
// their whole method on a bare `superpowers:systematic-debugging`. The house form pairs the name
// with what it CONTAINS in the same sentence, as alfred-quality-gates.md did until R72: 'satisfy
// `superpowers:verification-before-completion` - build + relevant tests run, output quoted'. A
// content clause is a dash, colon or parenthetical clause opening straight after the token, or a
// dash clause closing straight before it. The namespaces come from the installers' own PLUGINS
// block, so a plugin added there is covered without touching this check.
//
// The BARE plugin name is the same class one level up, and the 2026-09-12 plugins audit found four
// of them uncovered: a body naming `csharp-lsp` or `typescript-lsp` on its own is naming a
// per-install, droppable plugin, so a seat on an install that dropped it reads a name and nothing
// else. Only the BACKTICKED spelling is judged - that is the token stack-graph.mts reads to emit the
// dependency edge, so backticking a cite is what puts it in the graph, while the unbackticked word
// is prose ('superpowers' is an English word before it is a plugin). Same content-clause test.
export function lintPluginCites(file: string, text: string, pluginNames?: Set<string>): string[]
{
    const findings: string[] = [];
    if (!pluginNames || pluginNames.size === 0) return findings;
    const alts = [...pluginNames].sort((a, b) => b.length - a.length).map(escapeRe).join('|');
    const token = new RegExp(`(?<![A-Za-z0-9_./-])(${alts}):([a-z][a-z0-9-]*)(?![A-Za-z0-9_-]|\\.[A-Za-z0-9]|/)`, 'g');
    const bare = new RegExp('`(' + alts + ')`', 'g');
    const lines = text.split(/\r?\n/);
    const skipFm = frontmatterSkipLines(lines);
    for (let i = 0; i < lines.length; i++)
    {
        if (skipFm.has(i)) continue;   // a `skills:` preload is the guarantee, not a cite
        for (const m of (lines[i] ?? '').matchAll(token))
        {
            const after = (lines[i] ?? '').slice(m.index + m[0].length).replace(/^`/, '');
            const before = (lines[i] ?? '').slice(0, m.index).replace(/`$/, '');
            const sentenceBefore = before.slice(before.lastIndexOf('. ') + 1);
            const clauseAfter = /^\s*[-:(]\s*\S[^\n]{11,}/.test(after);
            const clauseBefore = /\s-\s[^-]{12,}$/.test(sentenceBefore);
            if (clauseAfter || clauseBefore) continue;
            findings.push(`${file}:${i + 1} cites \`${m[1]}:${m[2]}\` BARE - the plugin is per-install, so a seat `
                + `without it reads a name and nothing else. Pair the name with what it contains in the same sentence `
                + `(the shape alfred-quality-gates.md uses: the name, then ' - ' and the one clause that says what `
                + `the method demands), so the rule still stands where the plugin is absent`);
        }

        for (const m of (lines[i] ?? '').matchAll(bare))
        {
            const after = (lines[i] ?? '').slice(m.index + m[0].length);
            const sentenceBefore = (lines[i] ?? '').slice(0, m.index).slice((lines[i] ?? '').slice(0, m.index).lastIndexOf('. ') + 1);
            if (/^\s*[-:(]\s*\S[^\n]{11,}/.test(after) || /\s-\s[^-]{12,}$/.test(sentenceBefore)) continue;
            findings.push(`${file}:${i + 1} names the plugin \`${m[1]}\` BARE - it is per-install and droppable, `
                + `so a seat on an install without it reads a name and nothing else. Say what it GIVES in the same `
                + `sentence (the name, then ' - ' and the one clause that says what it provides), so the guidance `
                + `still stands where the plugin is absent`);
        }
    }

    return findings;
}

// An agent body claiming a skill is preloaded must have that skill in the
// frontmatter skills: block. The measured regression: a body claimed four
// preloads, the frontmatter carried one, and 56 of 58 production dispatches
// built without conventions loaded. Two claim shapes are checked; 'Load X on
// demand' text AFTER the claim keyword on the same line is deliberately not
// scanned - it is the opposite of a preload claim:
//   A. '`x`, `y` are preloaded ...' - the skills named BEFORE the keyword
//   B. 'the preloaded `x` skill/hub/recipe' - the skill right after it
export function lintPreloadClaims(agentFile: string, text: string, skillDirs: Set<string>): string[]
{
    const findings: string[] = [];
    const fm = text.match(/^---\r?\n([\s\S]*?)\r?\n---/);
    let declared: string[] = [];
    try
    {
        const meta = fm ? yaml.load(fm[1] ?? '') : null;
        if (isObject(meta) && Array.isArray(meta.skills))
        {
            // frontmatter entries may be plugin-namespaced ('superpowers:x')
            declared = meta.skills.map(s => String(s).split(':').pop() ?? '');
        }
    }
    catch
    {
        // broken agent frontmatter is check 18's finding, not this one's
    }

    const claimed = (token: string): void =>
    {
        if (skillDirs.has(token) && !declared.includes(token))
        {
            findings.push(`agents/${agentFile} claims \`${token}\` is preloaded but the frontmatter skills: block does not list it`);
        }
    };

    for (const bodyLine of text.split('\n'))
    {
        const keyword = bodyLine.match(/\b(?:are|is)\s+preloaded\b/i);
        if (keyword)
        {
            // scope to the claim's own sentence - an earlier sentence on the same
            // line ('Load the domain router (`dotnet`, ...) ...') is not a claim
            const before = bodyLine.slice(0, keyword.index);
            const claimSeg = before.slice(before.lastIndexOf('. ') + 1);
            for (const m of claimSeg.matchAll(/`([a-z][a-z0-9-]*)`/g))
            {
                claimed((m[1] ?? ''));
            }
        }

        for (const m of bodyLine.matchAll(/\bpreloaded\s+`([a-z][a-z0-9-]*)`/gi))
        {
            claimed((m[1] ?? ''));
        }
    }

    return findings;
}
