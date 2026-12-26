// The one file of the always-on measure that reads the disk (scripts/always-on-surface/).
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { frontmatterOf, frontmatterValue } from '../core/frontmatter.mts';
import { ABSENT_CODES, AGENTS_REFERENCE, AWARENESS_SCRIPT, AWARENESS_SKILL, CANARY_FILE, IS_TRUE, MARKDOWN_EXT, PATHS_KEY, SKILL_FILE } from './constants.mts';
import { awarenessText, capabilitiesFixedText, injectedRuleText, listedTools } from './text.mts';
import type { Surface, SurfaceOptions } from './types.mts';

const require = createRequire(import.meta.url);
const STACK = path.join(import.meta.dirname, '..', '..', 'stack');

// A file or module that is not there counts as nothing; any other failure (a syntax error, a read error) is the measure's own.
const isAbsent = (error: unknown): boolean => error instanceof Error && 'code' in error && ABSENT_CODES.includes(error.code);

function readIfThere(file: string): string
{
    try { return fs.readFileSync(file, 'utf8'); }
    catch (error) { if (isAbsent(error)) return ''; throw error; }
}

const markdownIn = (dir: string): string[] => fs.readdirSync(dir).filter((name) => name.endsWith(MARKDOWN_EXT)).map((name) => fs.readFileSync(path.join(dir, name), 'utf8'));
const lengthOf = (texts: readonly string[]): number => texts.reduce((total, text) => total + text.length, 0);

// The map line the awareness script writes into that rule when the map exists - read from the skill's own script, so
// the measure follows its text; none when the script cannot be found.
function awarenessMapLine(capabilitiesDir: string = path.join(STACK, 'skills', AWARENESS_SKILL)): string
{
    try
    {
        const script: unknown = require(path.join(capabilitiesDir, ...AWARENESS_SCRIPT));
        return typeof script === 'object' && script !== null && 'MAP_LINE' in script ? String(script.MAP_LINE || '') : '';
    }
    catch (error) { if (isAbsent(error)) return ''; throw error; }
}

export const awarenessRuleText = (skillText?: unknown, mapLine: string = awarenessMapLine()): string => awarenessText(skillText, mapLine);

function measureSkills(skillsDir: string): { skills: number; manualOnly: number }
{
    const files = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((entry) => entry.isDirectory()).map((entry) => path.join(skillsDir, entry.name, SKILL_FILE));
    const all = files.filter((file) => fs.existsSync(file)).map((file) => frontmatterOf(fs.readFileSync(file, 'utf8')));
    const listed = all.filter((frontmatter) => !IS_TRUE.test(frontmatterValue(frontmatter, 'disable-model-invocation')));
    return { skills: lengthOf(listed.flatMap((frontmatter) => ['description', 'when_to_use'].map((key) => frontmatterValue(frontmatter, key)))), manualOnly: all.length - listed.length };
}

export function alwaysOnSurface({
    rulesDir = path.join(STACK, 'rules'),
    agentsDir = path.join(STACK, 'agents'),
    skillsDir = path.join(STACK, 'skills'),
    capabilitiesDir = path.join(skillsDir, AWARENESS_SKILL),
    canaryFile = path.join(path.dirname(rulesDir), CANARY_FILE),   // a native rule every set-up root keeps
}: SurfaceOptions = {}): Surface
{
    // A rule with `paths:` loads on a matching file, so it is not always on.
    const alwaysOn = markdownIn(rulesDir).filter((text) => !PATHS_KEY.test(frontmatterOf(text)));
    const rules = lengthOf([...alwaysOn, readIfThere(canaryFile)].map(injectedRuleText));
    const seats = markdownIn(agentsDir).map(frontmatterOf);
    const agents = lengthOf(seats.map((frontmatter) => frontmatterValue(frontmatter, 'description')));
    // A file with no frontmatter is no seat.
    const agentTools = lengthOf(seats.filter((frontmatter) => frontmatter.trim()).map(listedTools));
    const { skills, manualOnly } = measureSkills(skillsDir);
    // The agents reference holds the stamped usage policy in its copy target.
    const policy = capabilitiesFixedText(readIfThere(path.join(capabilitiesDir, ...AGENTS_REFERENCE)));
    const awareness = awarenessRuleText(readIfThere(path.join(capabilitiesDir, SKILL_FILE)), awarenessMapLine(capabilitiesDir));
    const generated = policy.length + awareness.length;
    return { rules, agents, agentTools, skills, manualOnly, generated, total: rules + agents + agentTools + skills + generated };
}
