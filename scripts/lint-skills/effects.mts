// Where the lint touches the outside: the repo's files, git, the claude CLI and a node process. Each reader hands plain values to a
// check, and each check that a test may point at another folder or a parsed value takes it as an argument. Every read goes through
// the `fs` object itself: the entry makes its readFileSync turn CRLF into LF.
import { spawnSync } from 'child_process';   // `node --check` only - node is process.execPath, never a batch file (R105)
import fs from 'fs';
import path from 'path';
import * as buildMod from '../build-marketplace.mts';
import { COMMONJS_MARKER } from '../install/copy-constants.mts';
import { loadManifest } from '../install/manifest.mts';
import { CORE_DEP_PLUGINS } from '../install/plugins-command.mts';
import * as rt from '../install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { headingHash, headingOf, pastHeadings } from '../install/skill-headings.mts';
import { CORE, placement } from '../plugin-placement.mts';
import { scopedFor } from '../scope-agent-preloads/effects.mts';
import { loadIntent, navigationGrants, navigationTools } from '../seat-tools/effects.mts';
import { REGISTERED_SERVER } from '../seat-tools/constants.mts';
import { askTemplateFindings } from './ask-checks.mts';
import { AGENTS_DIR, CAPABILITY_ROOTS, CLAUDE_RULES_DIR, MANIFEST_JSON, RESERVED_ROOT_NAMES, ROOT, SETUP_ASK_TEMPLATES, SKILLS_DIR, STACK_HTML, STOP_HOOK, VOICE_ROOTS, VOICE_SWEEP_SKIP } from './constants.mts';
import { CAPABILITY_SWEEP_FILE, STACK_TEXT_FILE, VOICE_SWEEP_FILE } from './constants-patterns.mts';
import { frontmatterMeta } from './frontmatter-yaml.mts';
import { inlineScripts, rowStringFindings, scriptParseFinding, stackHtmlRows } from './page-checks.mts';
import { coreDependencyFindings, manifestEntryFindings, mcpEntryFindings, placementFindings, validateFindings } from './plugin-checks.mts';
import { voiceFindings } from './prose-checks.mts';
import { retiredQualityFindings } from './retired-checks.mts';
import { preloadScopeFindings, seatPinFindings, seatRowServerFindings, seatServerFindings } from './seat-checks.mts';
import { referenceContentsFindings, referencePointerFindings } from './skill-checks.mts';
import type { AskFile, HtmlRows, Placement, RetiredMap, SeatPin, SkillText, SourceText, StackManifest, TextFile } from './types.mts';
import { errorMessage } from './values.mts';
import { isObjectOrArray } from '../core/values.mts';
import { entriesOf, sortedNamesIn } from '../core/disk-reads.mts';

// ---- the readers

const textOf = (file: string): string => fs.readFileSync(file, 'utf8');
/** A file of this repo by its path from the root; it throws where the file cannot be read. */
export const repoText = (rel: string): string => textOf(path.join(ROOT, rel));
/** A JSON file of this repo, as the type its caller names; it throws where the file cannot be read or parsed. */
export const repoJson = <T,>(rel: string): T => JSON.parse(repoText(rel)) as T;

export const readStackManifest = (file?: string): StackManifest => JSON.parse(textOf(file || MANIFEST_JSON)) as StackManifest;

const markdownIn = (dir: string): string[] => sortedNamesIn(dir).filter((name) => name.endsWith('.md'));
const markdownTexts = (dir: string): TextFile[] => markdownIn(dir).map((file) => ({ file, text: textOf(path.join(dir, file)) }));
/** Every seat file, and every shipped rule file, by its name. */
export const seatFiles = (): TextFile[] => markdownTexts(AGENTS_DIR);
export const ruleFiles = (): TextFile[] => markdownTexts(CLAUDE_RULES_DIR);

export function localSkillDirs(): string[]
{
    return fs.readdirSync(SKILLS_DIR, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
}

/** A skill's SKILL.md, undefined where the folder holds none. */
export function skillBody(skill: string): string | undefined
{
    const file = path.join(SKILLS_DIR, skill, 'SKILL.md');
    return fs.existsSync(file) ? textOf(file) : undefined;
}

/** The markdown files of each skill, its SKILL.md and then its references, those that are there. */
export function skillTexts(skillDirs: readonly string[], skillsDir: string = SKILLS_DIR): SkillText[]
{
    return skillDirs.flatMap((skill) =>
    {
        const refDir = path.join(skillsDir, skill, 'references');
        return [path.join(skillsDir, skill, 'SKILL.md'), ...markdownIn(refDir).map((name) => path.join(refDir, name))]
            .filter((file) => fs.existsSync(file)).map((file) => ({ skill, file, text: textOf(file) }));
    });
}

export const repoRel = (file: string): string => path.relative(ROOT, file);

/** Every file below `<root>/<rel>`, as paths from `root` with forward slashes; `skip` leaves an entry out, a folder with all it holds. */
function filesBelow(root: string, rel: string, skip: (entry: fs.Dirent, rel: string) => boolean): string[]
{
    return fs.readdirSync(path.join(root, rel), { withFileTypes: true }).flatMap((entry) =>
    {
        const at = rel ? `${rel}/${entry.name}` : entry.name;
        if (skip(entry, at)) return [];
        return entry.isDirectory() ? filesBelow(root, at, skip) : [at];
    });
}

// Check 30's files: the stack's own source under `root` - the rules, the hooks, the installer and the setup plugin - dot entries skipped.
export function capabilityClaimFiles(root = ROOT): SourceText[]
{
    return CAPABILITY_ROOTS.flatMap((dir) => filesBelow(root, dir, (e) => e.name.startsWith('.')))
        .filter((file) => CAPABILITY_SWEEP_FILE.test(file)).map((file) => ({ path: file, text: textOf(path.join(root, file)) }));
}

// Check 32's sweep under `root`: the first em-dash of each shipped file, and a finding for every character nobody can see.
export function voiceSweep(root = ROOT): { dashed: string[]; hidden: string[] }
{
    const found = VOICE_ROOTS.flatMap((dir) => filesBelow(root, dir, (e, rel) => e.name.startsWith('.') || VOICE_SWEEP_SKIP.has(rel)))
        .filter((file) => VOICE_SWEEP_FILE.test(file)).map((file) => voiceFindings(file, textOf(path.join(root, file))));
    return { dashed: found.flatMap((f) => f.dashed), hidden: found.flatMap((f) => f.hidden) };
}

export function stackTextFiles(root = ROOT): TextFile[]
{
    return filesBelow(root, 'stack', () => false).filter((file) => STACK_TEXT_FILE.test(file)).map((file) => ({ file, text: textOf(path.join(root, file)) }));
}

export function workflowFiles(): TextFile[]
{
    const dir = path.join(ROOT, '.github', 'workflows');
    return sortedNamesIn(dir).filter((name) => /\.ya?ml$/.test(name)).map((name) => ({ file: `.github/workflows/${name}`, text: textOf(path.join(dir, name)) }));
}

/** The tracked names of `root`, null where it is no repo's top level or git cannot say. */
function trackedNames(root: string): string[] | null
{
    try
    {
        const top = rt.execCommand('git', ['-C', root, 'rev-parse', '--show-toplevel'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
        if (fs.realpathSync(top) !== fs.realpathSync(root)) return null;
        return rt.execCommand('git', ['-C', root, 'ls-files', '-z'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 64 * 1024 * 1024 }).split('\0').filter(Boolean);
    }
    catch { return null; }
}

// Every tracked text file: `git ls-files` when `root` is a repo's top level, else a walk of the
// tree (the clean export the gate runs in has no .git), node_modules and .git skipped. A file
// holding a NUL byte is binary and skipped.
export function repoTextFiles(root = ROOT): TextFile[]
{
    const names = trackedNames(root) ?? filesBelow(root, '', (e) => e.name === 'node_modules' || e.name === '.git' || !(e.isDirectory() || e.isFile()));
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

// Every command file a commands folder holds: the `.md` files at its top and ONE folder down (a sub-folder is one more
// `:` segment of the typed name - `mode/scoring.md` is /alfred-code:mode:scoring), as sorted paths relative to `dir`
// with forward slashes. The manifest lists the folder, so this walk is the one list of the commands.
export function commandFiles(dir: string): string[]
{
    const markdown = (at: string, prefix: string): string[] => entriesOf(at).filter((e) => e.isFile() && e.name.endsWith('.md')).map((e) => prefix + e.name);
    return [...markdown(dir, ''), ...entriesOf(dir).filter((e) => e.isDirectory()).flatMap((e) => markdown(path.join(dir, e.name), `${e.name}/`))].sort();
}

// The setup-plugin files that carry ask templates, read from `root` (the repo, or a fixture): the pinned ones first.
export function setupAskFiles(root: string): AskFile[]
{
    const below = ['references', 'commands'].flatMap((dir) =>
    {
        const at = path.join(root, 'setup-plugin', dir);
        return (dir === 'commands' ? commandFiles(at) : markdownIn(at)).map((name) => `setup-plugin/${dir}/${name}`);
    });
    return [...new Set([...Object.keys(SETUP_ASK_TEMPLATES).filter((rel) => fs.existsSync(path.join(root, rel))), ...below])]
        .map((file) => ({ skill: 'setup-plugin', file, text: textOf(path.join(root, file)) }));
}

/** The stop contract's own type-into-Other pattern, null where its line is gone or the file cannot be read. */
export function hookOtherRe(file = STOP_HOOK): RegExp | null
{
    try
    {
        const m = /^const OTHER_RE = \/(.+)\/([a-z]*);\s*$/m.exec(textOf(file));
        return m ? new RegExp(m[1] ?? '', m[2]) : null;
    }
    catch { return null; }
}

export const parseStackHtml = (): HtmlRows => stackHtmlRows(textOf(STACK_HTML));

/** The source of the env seed: settings.mts and the settings-*.mts files it re-exports from. */
export function envSeedSource(): string
{
    const dir = path.join(ROOT, 'scripts', 'install');
    return sortedNamesIn(dir).filter((name) => /^settings(-[a-z-]+)?\.mts$/.test(name)).map((name) => textOf(path.join(dir, name))).join('\n');
}

/** What setup-plugin/ holds per component field, for the fields whose folder is there (check 42). */
export function pluginComponentDirs(): Record<string, string[]>
{
    const dirOf = (field: string): string => path.join(ROOT, 'setup-plugin', field);
    return Object.fromEntries(['commands', 'agents', 'hooks'].filter((field) => fs.existsSync(dirOf(field)))
        .map((field) => [field, field === 'commands' ? commandFiles(dirOf(field)) : markdownIn(dirOf(field))]));
}

// ---- the checks that read for themselves

export const lintReferencePointers = (skillsDir: string, skillDirs: string[]): string[] => skillTexts(skillDirs, skillsDir).flatMap(({ skill, file, text }) =>
    referencePointerFindings(skill, path.relative(skillsDir, file), text, skillDirs, (name, rel) => fs.existsSync(path.join(skillsDir, name, rel))));

export const lintReferenceContents = (skillsDir: string, skillDirs: string[]): string[] => skillTexts(skillDirs, skillsDir)
    .filter(({ skill, file }) => path.dirname(file) === path.join(skillsDir, skill, 'references'))
    .flatMap(({ skill, file, text }) => referenceContentsFindings(`${skill}/references/${path.basename(file)}`, text));

// 64. The installer knows an older stack copy of a skill from a project's own by its heading (frontmatter `name` +
// `description`): meta/skill-headings.json hashes every heading the stack has shipped, generated from git history by
// scripts/skill-headings.mts. A current heading missing from it means a description changed without the generator run -
// the copies made under it would read as the project's own once the next change lands (M3, 2026-10-16: 42 such copies
// in two installs were never updated).
export function lintSkillHeadings(root = ROOT): string[]
{
    const past = pastHeadings(root);
    if (!past.size) return ['meta/skill-headings.json is missing or unreadable - run `npm run skill-headings` (check 64)'];
    const skillsDir = path.join(root, 'stack', 'skills');
    const out: string[] = [];
    for (const name of fs.readdirSync(skillsDir).sort())
    {
        const file = path.join(skillsDir, name, 'SKILL.md');
        if (!fs.existsSync(file)) continue;
        const heading = headingOf(textOf(file));
        const pastFor = past.get(name);
        if (heading && !pastFor?.has(headingHash(heading)))
            out.push(`stack/skills/${name}/SKILL.md: its heading (name + description) is not in meta/skill-headings.json - run \`npm run skill-headings\` (check 64)`);
    }
    return out;
}

// 69. Every skill folder whose scripts/ holds a .js ships the CommonJS marker beside it (F12, the 2026-10-28 workspace
// run): the scripts are CommonJS, and copied into a project whose package.json says "type": "module" they died on their

// 69. Every skill folder whose scripts/ holds a .js ships the CommonJS marker beside it (F12, the 2026-10-28 workspace
// run): the scripts are CommonJS, and copied into a project whose package.json says "type": "module" they died on their
// first require. The marker rides the copy, the hash and uninstall like any other file of the skill.
export function checkSkillScriptMarkers(root = ROOT): string[]
{
    const skillsDir = path.join(root, 'stack', 'skills');
    const out: string[] = [];
    let names: string[] = [];
    try { names = fs.readdirSync(skillsDir).sort(); } catch { return out; }
    for (const name of names)
    {
        const dir = path.join(skillsDir, name, 'scripts');
        let files: string[] = [];
        try { files = fs.readdirSync(dir); } catch { continue; }
        if (!files.some((f) => /\.(js|mts)$/.test(f))) continue;
        let have: string | null = null;
        try { have = fs.readFileSync(path.join(dir, 'package.json'), 'utf8'); } catch { have = null; }
        if (have !== COMMONJS_MARKER)
            out.push(`stack/skills/${name}/scripts/package.json: missing or not { "type": "commonjs" } - a skill script dies in a "type": "module" project (check 69)`);
    }
    return out;
}

export const lintAgentServerFree = (label: string, text: string, grants: string[] = navigationGrants()): string[] => seatServerFindings(label, text, grants, REGISTERED_SERVER);
export const lintSeatRowsServerFree = (rows: Record<string, unknown[]> = loadIntent(), navigation: string[] = navigationTools()): string[] => seatRowServerFindings(rows, navigation, REGISTERED_SERVER);

export const lintAskTemplates = (files: AskFile[], otherRe: RegExp | null = hookOtherRe()): string[] => askTemplateFindings(files, otherRe);

// 60. Each inline script goes through `node --check` on stdin.
export function lintPageScripts({ file = 'docs/alfred-code.html', html }: { file?: string; html?: string } = {}): string[]
{
    let text = html;
    if (text === undefined)
    {
        try { text = repoText(file); }
        catch (err) { return [`${file}: unreadable, so its script was not checked (${errorMessage(err)})`]; }
    }
    const page = text;
    const unparsed = inlineScripts(page).flatMap((script) =>
    {
        const checked = spawnSync(process.execPath, ['--check', '-'], { input: script.body, encoding: 'utf8' });
        return checked.status === 0 ? [] : [scriptParseFinding(file, page, script, { status: checked.status, stderr: checked.stderr || '' })];
    });
    return [...unparsed, ...rowStringFindings(file, page)];
}

/** Each seat's pin as its frontmatter states it; a seat whose frontmatter does not parse has none here, and check 18 reports it. */
const seatPins = (): Map<string, SeatPin> => new Map(seatFiles().map(({ file, text }) =>
{
    const { model, effort, maxTurns } = frontmatterMeta(text);
    return [file.slice(0, -3), { model, effort, maxTurns }];
}));

export function lintHtmlSeatPins(html?: string, pins?: Map<string, SeatPin>): string[]
{
    let text = html;
    if (text === undefined)
    {
        try { text = textOf(STACK_HTML); }
        catch (err) { return [`docs/alfred-code.html: unreadable, so its seat pins were not checked (${errorMessage(err)})`]; }
    }
    return seatPinFindings(text, pins ?? seatPins());
}

// 44 + 45. The placement, and the generated entries it decides.
export function lintPluginPlacement(placeIn?: Placement): string[]
{
    let place = placeIn;
    if (!place)
    {
        try { place = placement(); }
        catch (err) { return [`plugin placement could not run: ${errorMessage(err)}`]; }
    }
    const out = placementFindings(place, repoJson('meta/stack-graph.json'));
    try
    {
        const wanted = buildMod.serialize(buildMod.buildEntries({ placement: place }));
        const have = fs.existsSync(buildMod.ENTRIES_FILE) ? textOf(buildMod.ENTRIES_FILE) : null;
        if (have !== wanted) out.push('meta/plugin-entries.json is STALE - run `npm run plugin-manifest`; it is generated, never hand-edited.');
    }
    catch (err) { out.push(`the plugin entries could not be generated: ${errorMessage(err)}`); }
    return out;
}

export function lintRepoRootReserved(root?: string): string[]
{
    const base = root || ROOT;
    const out: string[] = [];
    for (const name of RESERVED_ROOT_NAMES)
    {
        const full = path.join(base, name);
        if (!fs.existsSync(full)) continue;
        if (name === 'hooks' && !fs.existsSync(path.join(full, 'hooks.json'))) continue;
        out.push(`the repo root carries \`${name}\`, which every marketplace entry sharing \`source: "./"\` auto-discovers whatever the entry lists (spike S9c) - move it under stack/ or setup-plugin/.`);
    }
    const mcp = path.join(base, '.mcp.json');
    if (fs.existsSync(mcp) && isTracked(base, '.mcp.json'))
        out.push('the repo root carries a TRACKED `.mcp.json` - every marketplace entry sharing the root would register its servers into the consuming project (spike S9c). This repo\'s own .mcp.json stays machine-local and gitignored.');
    return out;
}

function isTracked(base: string, rel: string): boolean
{
    try
    {
        rt.execCommand('git', ['-C', base, 'ls-files', '--error-unmatch', rel], { stdio: 'ignore' });
        return true;
    }
    catch { return false; }
}

export function lintCoreDependencies(manifestFile?: string, seedList: readonly string[] = CORE_DEP_PLUGINS): string[]
{
    try { return coreDependencyFindings(readStackManifest(manifestFile).plugins, seedList); }
    catch (err) { return [`meta/stack-manifest.json plugins[] could not be read: ${errorMessage(err)}`]; }
}

// 52. Spike S4 proved a plugin `bin/` entry lands on PATH on macOS and recorded Windows as NOT RUN:
// Windows has no shebang handling, and whether Claude Code shims a `bin/` entry there is unknown.
// The plan's own condition is that until that check runs, no shipped code path may depend on one.
// This enforces it, at the repo root (every shared-source entry auto-discovers it, spike S9c) and
// in the two trees the entries ship from. Running the Windows check is what lifts this.
export function lintNoPluginBin(root?: string): string[]
{
    const base = root || ROOT;
    const out: string[] = [];
    for (const rel of ['bin', path.join('stack', 'bin'), path.join('setup-plugin', 'bin')])
    {
        if (!fs.existsSync(path.join(base, rel))) continue;
        out.push(`\`${rel}\` exists - a plugin \`bin/\` entry is unproven on Windows (spike S4 NOT RUN), so nothing shipped may depend on one. Run the Windows check before adding it.`);
    }
    try
    {
        const live = JSON.parse(textOf(path.join(base, '.claude-plugin', 'plugin.json'))) as Record<string, unknown>;
        for (const key of ['commands', 'skills', 'agents', 'hooks', 'mcpServers'])
            for (const v of [live[key] || []].flat())
                if (typeof v === 'string' && /(^|\/)bin(\/|$)/.test(v))
                    out.push(`the plugin manifest lists \`${v}\` under ${key}, which reaches a bin/ path - unproven on Windows (spike S4).`);
    }
    catch { /* the schema check owns an unreadable manifest */ }
    return out;
}

export function lintMcpEntries(): string[]
{
    let core: { name?: unknown; mcpServers?: unknown };
    try { core = repoJson('.claude-plugin/plugin.json'); }
    catch (err) { return [`.claude-plugin/plugin.json could not be read: ${errorMessage(err)}`]; }
    return mcpEntryFindings(core, readStackManifest().mcps);
}

export function lintAgentPreloads(): string[]
{
    try { return preloadScopeFindings(scopedFor()); }
    catch (err) { return [`the agent preloads could not be checked: ${errorMessage(err)}`]; }
}

// 49. `liveIn` is a parsed plugin manifest for a test; the lint reads the committed file.
export function lintMarketplaceEntries(liveIn?: Record<string, unknown>, root = ROOT): string[]
{
    try
    {
        const live = liveIn ?? JSON.parse(textOf(path.join(root, '.claude-plugin/plugin.json'))) as Record<string, unknown>;
        const wanted = buildMod.buildEntries().find((e) => e.name === CORE);
        return manifestEntryFindings(live, wanted, fs.existsSync(path.join(root, '.claude-plugin', 'marketplace.json')));
    }
    catch (err) { return [`the plugin manifest could not be checked: ${errorMessage(err)}`]; }
}

export function lintMarketplaceSchema(): string[]
{
    try { rt.execCommand('claude', ['--version'], { stdio: 'ignore' }); }
    catch
    {
        console.log('lint-skills: the claude CLI is absent - `claude plugin validate` NOT RUN.');
        return [];
    }
    try { return validateFindings(rt.execCommand('claude', ['plugin', 'validate', ROOT], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })); }
    catch (err)
    {
        const failure: Record<string, unknown> = isObjectOrArray(err) ? err : {};
        const said = (String(failure['stdout'] || '') + String(failure['stderr'] || '')).trim().split('\n').filter(Boolean).slice(-4).join(' | ');
        return [`\`claude plugin validate\` failed on .claude-plugin/plugin.json: ${said}`];
    }
}

/** What the installer's manifest calls renamed, as check 70 reads it. */
function retiredMap(): RetiredMap
{
    const { renamed } = loadManifest(ROOT);
    return { renamedSkills: renamed.skills, renamedTopics: renamed.topics, umbrellaParts: renamed.parts };
}
export const lintRetiredQuality = (files: TextFile[], map: RetiredMap = retiredMap()): string[] => retiredQualityFindings(files, map);
