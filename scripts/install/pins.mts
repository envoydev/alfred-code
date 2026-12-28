// --keep-pins - the local model/effort values a refresh would otherwise reset.
//
// Every agent and skill ships with a `model:` / `effort:` pin in its frontmatter, and an update
// copies the catalog's values back over a project's own. `--keep-pins` snapshots what is on disk
// BEFORE the refresh and re-applies each value the refresh CHANGED - never a value the file did not
// carry, and never one the refresh left alone.
//
// Both halves are stated in the run summary either way: a run that RESET the pins to catalog
// defaults printed no line at all, so the close had nothing to cite and asserted the reset from
// memory instead.
import fs from 'node:fs';
import path from 'node:path';
import { AGENTS_PART, FENCE, KEYS, SKILLS_PART } from './pins-constants.mts';
import type { Log, PinFilesOptions, PinSnapshot } from './pins-types.mts';

const linesOf = (file: string): string[] | null => { try { return fs.readFileSync(file, 'utf8').split('\n'); } catch { return null; } };

// The index of the key's line in the LEADING frontmatter block, -1 where it has none - never a line of the body, where the
// same word can appear in prose.
function pinLine(lines: readonly string[], key: string): number
{
    if (!FENCE.test(lines[0] ?? '')) return -1;
    const at = lines.findIndex((line, i) => i > 0 && (FENCE.test(line) || line.startsWith(`${key}:`)));
    return at > 0 && !FENCE.test(lines[at] ?? '') ? at : -1;
}

// The value of one key in the file's frontmatter, '' where the file or the key is not there.
export function readPin(file: string, key: string): string
{
    const lines = linesOf(file) ?? [];
    return (lines[pinLine(lines, key)] ?? '').slice(key.length + 1).trim();
}

// Rewrites the key's line in the frontmatter; false where there is none to rewrite.
export function writePin(file: string, key: string, value: string): boolean
{
    const lines = linesOf(file) ?? [];
    const at = pinLine(lines, key);
    if (at < 0) return false;
    lines[at] = `${key}: ${value}`;
    fs.writeFileSync(file, lines.join('\n'));
    return true;
}

// Every locally-installed pin-bearing target: the manifest's agents, and each selected skill's
// SKILL.md. A file the project does not have is not a target.
export function pinFiles({ projectRoot, skillsDir, agentsDir = path.join(projectRoot, '.claude', 'agents'), agents = [], skills = [] }: PinFilesOptions): string[]
{
    const out: string[] = [];
    for (const entry of agents)
    {
        const seat = (String(entry).split('::')[0] ?? '').replace(/\.md$/, '');
        const file = [path.join(agentsDir, seat, `${seat}.md`), path.join(agentsDir, `${seat}.md`)].find((f) => fs.existsSync(f)) || path.join(agentsDir, seat, `${seat}.md`);
        if (fs.existsSync(file)) out.push(file);
    }
    for (const entry of skills)
    {
        const file = path.join(skillsDir, String(entry).split('|').pop() ?? '', 'SKILL.md');
        if (fs.existsSync(file)) out.push(file);
    }
    return out;
}

export function snapshotPins({ files, log = () => {} }: { files: readonly string[]; log?: Log }): PinSnapshot
{
    const snapshot: PinSnapshot = new Map();
    for (const file of files)
    {
        const saved: Record<string, string> = {};
        for (const key of KEYS) { const v = readPin(file, key); if (v) saved[key] = v; }
        if (Object.keys(saved).length) snapshot.set(file, saved);
    }
    log(`keep-pins: snapshotted model/effort from ${snapshot.size} file(s)`);
    return snapshot;
}

const display = (file: string): string =>
{
    const at = file.replace(/\\/g, '/');
    const agents = at.indexOf(AGENTS_PART);
    if (agents >= 0) return `agents/${at.slice(agents + AGENTS_PART.length)}`;
    const skills = at.indexOf(SKILLS_PART);
    if (skills >= 0) return `skills/${at.slice(skills + SKILLS_PART.length)}`;
    return file;
};

export function restorePins({ snapshot, files, log = () => {} }: { snapshot: PinSnapshot; files: readonly string[]; log?: Log }): number
{
    let kept = 0;
    for (const file of files)
    {
        const saved = snapshot.get(file);
        if (!saved) continue;
        for (const key of KEYS)
        {
            if (!saved[key]) continue;
            const current = readPin(file, key);
            // Only a value the refresh CHANGED: a key the upstream file no longer carries is not
            // re-introduced, and an unchanged one is not rewritten.
            if (!current || current === saved[key]) continue;
            if (writePin(file, key, saved[key])) { kept += 1; log(`  pin kept: ${display(file)} ${key}=${saved[key]} (upstream: ${current})`); }
        }
    }
    log(`keep-pins: re-applied ${kept} local pin value(s)`);
    return kept;
}
