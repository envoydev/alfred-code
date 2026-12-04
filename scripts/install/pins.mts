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

type Log = (line: string) => void;
type PinSnapshot = Map<string, Record<string, string>>;
interface PinFilesOptions { projectRoot: string; skillsDir: string; agentsDir?: string; agents?: readonly unknown[]; skills?: readonly unknown[] }

// The value of one key from the LEADING frontmatter block - never from the body, where the same
// word can appear in prose.
export function readPin(file: string, key: string): string
{
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch { return ''; }
    const lines = text.split('\n');
    if (!/^---\s*$/.test(lines[0] || '')) return '';
    for (let i = 1; i < lines.length; i += 1)
    {
        const line = lines[i] ?? '';
        if (/^---\s*$/.test(line)) return '';
        if (line.startsWith(`${key}:`)) return line.slice(key.length + 1).trim();
    }
    return '';
}

// Rewrite the key's line INSIDE the frontmatter block only.
export function writePin(file: string, key: string, value: string): boolean
{
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); }
    catch { return false; }
    const lines = text.split('\n');
    if (!/^---\s*$/.test(lines[0] || '')) return false;
    for (let i = 1; i < lines.length; i += 1)
    {
        const line = lines[i] ?? '';
        if (/^---\s*$/.test(line)) return false;
        if (line.startsWith(`${key}:`)) { lines[i] = `${key}: ${value}`; fs.writeFileSync(file, lines.join('\n')); return true; }
    }
    return false;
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

export const KEYS = ['model', 'effort'];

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
    const agents = at.indexOf('/.claude/agents/');
    if (agents >= 0) return `agents/${at.slice(agents + 16)}`;
    const skills = at.indexOf('/skills/');
    if (skills >= 0) return `skills/${at.slice(skills + 8)}`;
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
