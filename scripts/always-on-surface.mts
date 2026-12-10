// Lint check 33's measure, kept out of lint-skills.mts so the lint file's own length stays what the
// read-guard suite measures against (guard-hooks.test.mts reads lint-skills.mts as its long source file).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import * as rulesSession from '../stack/hooks/rules-session-command.mts';

const require = createRequire(import.meta.url);

const ROOT = path.join(import.meta.dirname, '..');
const STACK = path.join(ROOT, 'stack');

// 33's measure - what the model is SENT, never what sits on disk. Claude Code removes a rule's
// frontmatter before loading it and strips block-level HTML comments, a fenced one kept
// (code.claude.com/docs/en/memory); a `disable-model-invocation` skill's description is not in
// context, and `when_to_use` is appended to the description in the listing
// (code.claude.com/docs/en/skills). Counting whole files over-counted the rules by their frontmatter
// and maintainer notes, and the manual-only descriptions besides, while the fixed text every
// generated capabilities rule carries - its usage policy - went uncounted.
export function frontmatterOf(text: unknown): string
{
    const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(String(text));
    return m ? m[1] ?? '' : '';
}

export function frontmatterValue(frontmatter: string, key: string): string
{
    const m = new RegExp(`^${key}:[ \\t]*(.*)$`, 'm').exec(frontmatter);
    return m ? (m[1] ?? '').trim().replace(/^(["'])(.*)\1$/, '$2') : '';
}

// What a rule sends lives in the rule loader, so the loader and this count can never drift.
const { render } = rulesSession;
export const injectedRuleText = render;

// The fixed text every generated capabilities rule carries: the usage-policy section of the skill's
// copy target (its policy-rev stamp is a comment, stripped). The locked servers' shared routing row left with the
// servers (2026-10-24, the stack ships no MCP server); every row now is one server's, paid only where it is registered.
export function capabilitiesFixedText(skillText?: unknown): { policy: string }
{
    const skill = String(skillText || '').split(/\r?\n/);
    const at = skill.findIndex((l) => l.startsWith('## Usage policy (fixed'));
    const policy = [];
    for (let i = at; at !== -1 && i < skill.length; i++)
    {
        const line = skill[i] ?? '';
        if (i > at && (/^## /.test(line) || /^```/.test(line))) break;
        policy.push(line);
    }
    return { policy: render(policy.join('\n')) };
}

// A file or module that is not there counts as nothing; any other failure (a syntax error, a read error) is the measure's own.
function isAbsent(e: unknown): boolean
{
    const code = e instanceof Error && 'code' in e ? e.code : undefined;
    return code === 'ENOENT' || code === 'MODULE_NOT_FOUND';
}

// The map line the awareness script writes into that rule when the map exists - read from the skill's own script, so
// the measure follows its text; none when the script cannot be loaded.
export function awarenessMapLine(capabilitiesDir: string = path.join(STACK, 'skills', 'capture-awareness')): string
{
    try
    {
        const script: unknown = require(path.join(capabilitiesDir, 'scripts', 'awareness-state-command.mts'));
        return typeof script === 'object' && script !== null && 'MAP_LINE' in script ? String(script.MAP_LINE || '') : '';
    }
    catch (e) { if (isAbsent(e)) return ''; throw e; }
}

// The generated awareness rule's own text: SKILL.md's copy target as injected, its import slot left out - the docs it
// imports are the project's own run book and siblings, never the stack's fixed text - and its map slot counted as the
// line the script writes there (the worst case, a project with a map; audit 2026-10-30 RU-17: the slot's own
// placeholder was counted instead).
export function awarenessRuleText(skillText?: unknown, mapLine: string = awarenessMapLine()): string
{
    const lines = String(skillText || '').split(/\r?\n/);
    const marker = lines.findIndex((l) => /COPY TARGET/.test(l));
    const open = marker === -1 ? -1 : lines.findIndex((l, i) => i > marker && /^```markdown\s*$/.test(l));
    const close = open === -1 ? -1 : lines.findIndex((l, i) => i > open && /^```\s*$/.test(l));
    if (close === -1) return '';
    return render(lines.slice(open + 1, close).filter((l) => !/^<the script's import lines/.test(l))
        .map((l) => (/^<the script's map line/.test(l) ? mapLine : l)).join('\n'));
}

interface SurfaceOptions
{
    rulesDir?: string;
    agentsDir?: string;
    skillsDir?: string;
    capabilitiesDir?: string;
    canaryFile?: string;
}

interface Surface
{
    rules: number;
    agents: number;
    agentTools: number;
    skills: number;
    manualOnly: number;
    generated: number;
    total: number;
}

export function alwaysOnSurface({
    rulesDir = path.join(STACK, 'rules'),
    agentsDir = path.join(STACK, 'agents'),
    skillsDir = path.join(STACK, 'skills'),
    capabilitiesDir = path.join(skillsDir, 'capture-awareness'),
    canaryFile = path.join(path.dirname(rulesDir), 'alfred-rules.canary.md'),   // workspace stage 4c: a native rule every set-up root keeps
}: SurfaceOptions = {}): Surface
{
    const read = (file: string): string => fs.readFileSync(file, 'utf8');
    let rules = 0;
    for (const f of fs.readdirSync(rulesDir))
    {
        if (!f.endsWith('.md')) continue;
        const text = read(path.join(rulesDir, f));
        if (/^paths:/m.test(frontmatterOf(text))) continue;   // path-scoped: lazy, not always-on
        rules += render(text).length;
    }
    let agents = 0;
    let agentTools = 0;
    for (const f of fs.readdirSync(agentsDir))
    {
        if (!f.endsWith('.md')) continue;
        const fm = frontmatterOf(read(path.join(agentsDir, f)));
        agents += frontmatterValue(fm, 'description').length;
        if (fm.trim()) agentTools += listedTools(fm).length;   // a file with no frontmatter is no seat
    }
    let skills = 0;
    let manualOnly = 0;
    for (const e of fs.readdirSync(skillsDir, { withFileTypes: true }))
    {
        const file = path.join(skillsDir, e.name, 'SKILL.md');
        if (!e.isDirectory() || !fs.existsSync(file)) continue;
        const fm = frontmatterOf(read(file));
        if (/^true$/i.test(frontmatterValue(fm, 'disable-model-invocation'))) { manualOnly += 1; continue; }
        skills += frontmatterValue(fm, 'description').length + frontmatterValue(fm, 'when_to_use').length;
    }
    const readSoft = (file: string): string => { try { return read(file); } catch (e) { if (isAbsent(e)) return ''; throw e; } };
    rules += render(readSoft(canaryFile)).length;
    // The agents reference holds the stamped usage policy in its copy target.
    const fixed = capabilitiesFixedText(readSoft(path.join(capabilitiesDir, 'references', 'agents.md')));
    const generated = fixed.policy.length + awarenessRuleText(readSoft(path.join(capabilitiesDir, 'SKILL.md')), awarenessMapLine(capabilitiesDir)).length;
    return { rules, agents, agentTools, skills, manualOnly, generated, total: rules + agents + agentTools + skills + generated };
}

// The dispatcher lists each seat as `- <plugin>:<name>: <description> (Tools: <tools>)` - the `tools:` value
// verbatim (a YAML list joined with ', '), `*` when the seat names none. That suffix is sent beside every
// description on every message (audit 2026-10-10, session 5e550053: 33,635 of the listing's 45,027 chars), so
// it is part of `total` - the user's 2026-10-13 ruling ('Count them, cap 80k'), taken with the navigation
// server's memory tools leaving every seat's grant.
export function listedTools(frontmatter: string): string
{
    let tools = frontmatterValue(frontmatter, 'tools');
    if (!tools)
    {
        const m = /^tools:[ \t]*\r?\n((?:[ \t]+-[ \t]+.*(?:\r?\n|$))+)/m.exec(frontmatter);
        tools = m ? (m[1] ?? '').split(/\r?\n/).map((l) => l.replace(/^\s*-\s*/, '').trim().replace(/^(["'])(.*)\1$/, '$2')).filter(Boolean).join(', ') : '*';
    }
    return ` (Tools: ${tools})`;
}

export const alwaysOnParts = (s: Surface): string => `pathless rules ${s.rules} (as injected), agent descriptions ${s.agents}, skill descriptions ${s.skills}`
    + ` (${s.manualOnly} manual-only not in context), generated capabilities fixed text ${s.generated}`
    + `, agent tools lists ${s.agentTools} (listed beside each description)`;
