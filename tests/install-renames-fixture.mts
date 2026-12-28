// THE RENAME MIGRATION (Task 22) - the project-* skills and the two failure diagnosers shipped under
// their old names through v1.3.0, and 2.0.0 gives them grouped alfred-* names. An older install
// names them the old way in four places: the stamp's picks, a copy on disk, a seat deny (plus a
// `skillOverrides` key), and a selection line. Each is carried across through the ONE table,
// meta/stack-manifest.json `renamed`, so no pick and no switch-off is lost, and the old copy goes
// with the retired list. This file is one of the homes allowed to spell the old names.
import assert from 'node:assert';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { loadManifest } from '../scripts/install/manifest.mts';
import * as library from '../scripts/install/library.mts';
import { writeSettings } from '../scripts/install/settings.mts';
import { present, releaseExport } from '../scripts/seed-sandbox.mts';

// The renamed map a case hands the settings writer: the manifest's own, or one the case makes up.
export interface RenamedMap
{
    skills: Record<string, string>; agents: Record<string, string>; rules?: Record<string, string>; mcps?: Record<string, string>; hooks?: Record<string, string>;
    topics?: Record<string, string>; parts?: Record<string, string[]>;
}
// A settings file's keys this file reads: the shared one, and the personal one the run writes.
export interface SettingsJson { env: Record<string, string>; permissions?: { deny?: string[] }; skillOverrides?: Record<string, string>; hooks?: unknown }
export interface LocalSettingsJson { permissions: { deny: string[] }; MY_LOCAL_KEY?: unknown; skillOverrides?: Record<string, string> }
// What `inspect` reads back from a run's project.
export interface Inspected
{
    pickedSkills: string[]; pickedAgents: string[]; librarySkills: string[]; skills: string[]; agents: string[]; settings: SettingsJson; local: LocalSettingsJson;
}
export const { hashItem } = library;
export const ROOT = path.join(import.meta.dirname, '..');
export const RENAMED = loadManifest(ROOT).renamed;
export const write = (repo: string, rel: string, text = 'x\n') =>
{
    fs.mkdirSync(path.dirname(path.join(repo, rel)), { recursive: true });
    fs.writeFileSync(path.join(repo, rel), text);
};
export const skill = (name: string) => `---\nname: ${name}\ndescription: "Use when testing."\n---\n\nbody\n`;
// An old copy as the stack wrote it: a release's own file. Only words the stack shipped make an unrecorded item under a
// renamed name the stack's - `skill()` above is a project's own. A case that calls it skips without the tag.
export const shipped = (rel: string, tag = 'v1.3.0'): string => fs.readFileSync(path.join(present(releaseExport(tag), tag), 'stack', rel), 'utf8');
export const shippedSkill = (name: string, tag?: string): string => shipped(`skills/${name}/SKILL.md`, tag);
export const renamedLines = (out: unknown) => String(out).split('\n').filter((l) => /^==> renamed: /.test(l));
// The installed state, read back after a run: the new stamp's picks and library lines, the copies
// on disk, and the settings file.
export function inspect(repo: string): Inspected
{
    const claude = path.join(repo, '.claude');
    const read = (rel: string) => { try { return fs.readFileSync(path.join(claude, rel), 'utf8'); } catch { return ''; } };
    const stamp = read('alfred-code.stamp');
    const line = (key: string) => ((new RegExp(`^${key}: (.*)$`, 'm').exec(stamp) || [])[1] || '').split(',').filter(Boolean);
    const list = (dir: string) => { try { return fs.readdirSync(path.join(claude, dir)).sort(); } catch { return []; } };
    let settings = {} as SettingsJson;
    try { settings = JSON.parse(read('settings.json')); } catch { settings = {} as SettingsJson; }
    // Mode v2 stage 2: the stack's rows (the seat denies among them) are written to settings.local.json at every scope.
    let local = {} as LocalSettingsJson;
    try { local = JSON.parse(read('settings.local.json')); } catch { local = {} as LocalSettingsJson; }
    return {
        pickedSkills: line('picked-skills'), pickedAgents: line('picked-agents'),
        librarySkills: line('library-skills').map((e) => e.split('=')[0] ?? ''),
        skills: list('skills'), agents: list('agents'), settings, local,
    };
}
// 2.1.0: three more skills take habits-* names, and plugin-authoring leaves the shipped catalog
// (it is retired, not renamed - this repo keeps its own copy in .claude/skills). explain-code-tutor maps straight to
// habits-explain-topic since habits-explain-code took that name (2026-10-22): a renamed row names today's skill.
export const V21 = { 'alfred-capture-claude-md': 'habits-adjust-agents-md', 'create-ticket': 'habits-create-ticket', 'explain-code-tutor': 'habits-explain-topic' };
// ---------- the names the stack wrote into the project's own files (I2, R128) ----------

// The v1.3.0 template's lines that name an old command, verbatim, plus two generated-rule bodies.
export const V13_CLAUDE_MD = [
    '   /project-architecture-analyzer, /project-code-style-analyzer, /project-related-context ONLY',
    '   /project-agent-capabilities LAST, so its generated inventory reflects the final install. All but',
    '   /project-architecture-analyzer are slash-only: the user types them - a model Skill call is refused.',
    '   .claude/rules/alfred-agent-awareness.md (user-run /project-agent-capabilities; if',
    '| `.claude/rules/alfred-git.md` | commits, branches, PRs, push discipline - the checkpoint protocol itself is the `project-commit-checkpoint` skill |',
    '| `.claude/rules/alfred-related-context.md` (GENERATED, OPTIONAL - only where the project has sibling repos; user-run /project-related-context with their paths/URLs) | sibling-repo awareness |',
    '',
].join('\n');
export const CAPABILITIES_RULE = '# Agent capabilities\n\nGenerated by /project-agent-capabilities.\n\n- `ci-failure-diagnoser` - a red CI run; `runtime-failure-diagnoser` - a crash.\n- `alfred-code:project-architecture-quality-loop` loops the capture.\n';
// I1 (fix round 1): a seat the user switched off for themselves - a deny in settings.local.json - went with the
// rename where it sat, never moved into the shared file; now no seat is denied, so the row is taken out there.
export const LOCAL_DENY = ['Agent(alfred-code:ci-failure-diagnoser)', 'Agent(alfred-code:runtime-failure-diagnoser)', 'Bash(my-own:*)'];
// 2026-10-29 (capture-quality, spec 5.2): three captures merged into one skill, so first-wins would let one part's 'off'
// switch off all three. A merged name takes a value only when every part has a spelling present and all agree.
export const QUALITY_TOPICS_OF = {
    'capture-architecture-quality': 'architecture-quality', 'alfred-capture-architecture-quality': 'architecture-quality', 'project-architecture-quality-analyzer': 'architecture-quality',
    'capture-code-quality': 'code-quality', 'alfred-capture-code-quality': 'code-quality',
    'capture-test-coverage': 'test-coverage-quality', 'alfred-capture-test-coverage': 'test-coverage-quality', 'project-test-coverage-analyzer': 'test-coverage-quality',
};
export const MERGED = {
    skills: { ...Object.fromEntries(Object.keys(QUALITY_TOPICS_OF).map((k) => [k, 'capture-quality'])), 'loop-test-coverage': 'loop-test-coverage-quality' },
    agents: {}, rules: {}, mcps: {}, hooks: {}, topics: QUALITY_TOPICS_OF,
};
// 2026-10-29 (capture-awareness, spec 5.2): an umbrella's parts are the manifest's umbrellaParts, so an umbrella with a
// part no old name had can never carry; a spelling with no topic row is an older name of the umbrella itself and keeps
// the plain re-key. Invented names: `u` with parts a, b, c, two part spellings and one plain one.
export const UMB = { skills: { 'old-a': 'u', 'old-b': 'u' }, agents: {}, rules: {}, mcps: {}, hooks: {}, topics: { 'old-a': 'a', 'old-b': 'b' }, parts: { u: ['a', 'b', 'c'] } };
export const UMB2 = { ...UMB, parts: { u: ['a', 'b'] } };
export const PLAIN = { ...UMB, skills: { ...UMB.skills, 'old-plain': 'u' } };
export function overridesWith(renamed: RenamedMap, overrides: Record<string, string>)
{
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'renames-umbrella-'));
    try
    {
        const file = path.join(dir, 'settings.json');
        fs.writeFileSync(file, JSON.stringify({ skillOverrides: overrides }));
        const logs: string[] = [];
        writeSettings({ file, renamed, log: (m: string) => logs.push(m), note: (m: string) => assert.fail(m) });
        return { overrides: JSON.parse(fs.readFileSync(file, 'utf8')).skillOverrides, logs };
    }
    finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
export const naming = (logs: string[], old: string) => logs.filter((l) => new RegExp(`skillOverrides ${old}\\b`).test(l));
