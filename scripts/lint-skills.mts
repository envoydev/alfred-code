#!/usr/bin/env node
// Repo lint: keep the registration surfaces and all cross-skill references in
// sync. The installer's six lists - skills, agents, rules, hooks, plugins, MCPs - live in ONE
// hand-edited file, meta/stack-manifest.json (Phase 7b, R33, deleted the frozen shell and
// PowerShell installers that used to carry them).
// Catches the failure modes that actually happen:
//   1. a skill directory exists but is missing from a manifest or the HTML
//      inventory (it would silently never install);
//   2. a SKILL.md references a skill name that does not exist anywhere (typo or
//      rename rot, e.g. `vertical-slice` vs `vertical-slice-architecture`);
//   3. a SKILL.md frontmatter block that a strict YAML parser (js-yaml here)
//      cannot load, which silently drops the skill from the registry, e.g. an
//      unquoted `description:` containing `Companion: ` (colon-space);
//   4. drift between the two manifests, or between them and the stack HTML;
//   5. headline Skills/Plugins/MCP/Hooks/Agents/Rules counts in the
//      README drifting from the actual installer/on-disk set sizes (those prose
//      numbers can no longer lie);
//   6. a backticked skill name that resolves to nothing - scanned in skill files,
//      agents/*.md subagents, AND the base template + claude rules
//      (AGENTS.template.md / rules/*.md), where a renamed skill would
//      otherwise rot silently; tokens there resolve against
//      skills + plugins + MCPs + agent names + NON_SKILL_TOKENS;
//   7. a false 'Vendored from' label on a house dotnet-* skill (they are
//      original work; honest 'Adapted from'/attribution is allowed);
//   8. the two installers listing the SKILLS block in a DIFFERENT
//      ORDER (not just a different set);
//   9. the on-disk agents/*.md set diverging from the agents the
//      installers fetch (the AGENTS manifest array);
//  10. a LOAD directive naming a skill the install can legitimately lack - an
//      optional skill (evidence-gated or opt-in, so unreachable from any seed
//      closure) cited with no availability guard, which makes the model call a
//      skill that is not there and take an 'Unknown skill' error;
//  11. the CROSS-STACK case of the same defect - a load directive naming a skill
//      absent from a stack the CITING artifact itself ships into (an always-on
//      agent naming `angular-security`, which a .NET-only install never has);
//  12. the four classes of named cite that same machinery used to walk past - a
//      directive with no load verb (`Companions:`, `Points at`, `routes to`), an
//      AGENT name, a bare `<plugin>:<skill>` name, and any cite in a file whose
//      one `**Availability**` callout was blanketing sections it never spoke for;
//  13. an agent `tools:` entry that is not a real tool name (a dead grant is silent),
//      and a reference over 100 lines that opens with no table of contents.
// Also verifies that every NON_SKILL_TOKENS allowlist entry is still actually used (no dead
// config), that rules/*.md + agents/*.md frontmatter parses as
// strict YAML with the required keys (an unquoted ': ' scalar breaks GitHub
// rendering and strict parsers - the skills already get this via check 1),
// that every copy of a deliberate multi-home rule still matches its marker in
// meta/shared-rules.json (edit one copy without syncing the others = red),
// and fails an over-long description (check 15: 1,000 chars; 15b: an agent's 300; 15c: a skill's 160).
// Needs js-yaml (run `npm install` once). Run: node scripts/lint-skills.mts
//   -> exit 0 clean, 1 with findings.
import { spawnSync } from 'child_process';   // `node --check` only - node is process.execPath, never a batch file (R105)
import crypto from 'crypto';
import fs from 'fs';
import { createRequire } from 'node:module';
import { existsSync, realpathSync } from 'node:fs';
import * as yaml from 'js-yaml';
import path from 'path';
import { alwaysOnParts, alwaysOnSurface } from './always-on-surface.mts';
import * as buildMod from './build-marketplace.mts';
import { lintConformance, loadClaims } from './conformance.mts';
import { BRAND } from './install/brand.mts';
import { COMMONJS_MARKER } from './install/copy.mts';
import { loadManifest } from './install/manifest.mts';
import { CORE_DEP_PLUGINS } from './install/plugins-command.mts';
import * as rt from './install/runtime.mts';  // R105: every external command through the one Windows-safe spawn
import { headingHash, headingOf, pastHeadings } from './install/skill-headings.mts';
import { lintMcpToolNames, lintServerFreeBodies, lintStaleMcpToolNames } from './lint-mcp-tools.mts';  // checks 54, 59, 67
import * as placeMod from './plugin-placement.mts';
import { leaves } from './plugin-settings-command.mts';
import { ENTRY_FLAGS, SIGNAL_KINDS } from './scan-evidence-command.mts';
import { scopedFor } from './scope-agent-preloads.mts';
import { drift as seatToolsDrift, loadIntent as loadSeatRows, navigationGrants, navigationTools, REGISTERED_SERVER } from './seat-tools.mts';
import { drift as toolAdaptersDrift } from './tool-adapters.mts';
import * as fileGuards from '../stack/hooks/file-guards-command.mts';
// Characters a reader cannot see - the class lives in stack/hooks/hidden-chars.mts, where the commit
// gate scans a commit's added lines with it too. A BOM at byte 0 of a .ps1 is kept (the default).
import { hiddenChars } from '../stack/hooks/hidden-chars.mts';
import { RIDERS } from '../stack/hooks/history-session-command.mts';
import { blockingStdio, QUALITY_TOPICS } from '../stack/hooks/hook-prelude.mts';
import { LAYOUT_MOVES, type LayoutMove } from '../stack/hooks/layout.mts';
import * as rulesSession from '../stack/hooks/rules-session-command.mts';
import * as shellGuards from '../stack/hooks/shell-guards-command.mts';

const require = createRequire(import.meta.url);
// --- CRLF normalization, once, at the boundary --------------------------------------------------
// A Windows checkout has CRLF line endings (git's autocrlf converts on the way out), and JS treats
// `\r` as a LINE TERMINATOR: `.` does not match it. So a pattern ending `(#.*)?$` fails on every
// commented line - measured, when the installers were still text (the frozen `.ps1` twin, deleted
// Phase 7b): eight false findings on a repo where the source was in perfect sync. Text read here is
// never sensitive to which bytes end a line, so normalize every utf8 read and let every regex below
// stay written for `\n`.
const _readFileSync = fs.readFileSync;
fs.readFileSync = ((p: fs.PathOrFileDescriptor, o?: fs.ReadFileSyncOptions | BufferEncoding | null) =>
{
    if (typeof o === 'string') return o === 'utf8' ? String(_readFileSync(p, o)).replace(/\r\n/g, '\n') : _readFileSync(p, o);
    if (o === undefined || o === null) return _readFileSync(p, o);
    return o.encoding === 'utf8' ? String(_readFileSync(p, o)).replace(/\r\n/g, '\n') : _readFileSync(p, o);
}) as typeof fs.readFileSync;

/** What a catch clause binds: the message when it is an Error, else the value as text. */
function errorMessage(err: unknown): string
{
    return err instanceof Error ? err.message : String(err);
}

/** A js-yaml failure reads `reason` before `message`. */
function yamlFailure(err: unknown): string
{
    if (err instanceof Error) return String(('reason' in err && err.reason) || err.message);
    return String(undefined);
}

/** The test the lint always made on a parsed document: an object, an array included. */
function isObject(value: unknown): value is Record<string, unknown>
{
    return typeof value === 'object' && value !== null;
}

interface SkillRow { name: string; repo: string; active?: boolean }
interface FileRow { file: string; active?: boolean }
interface PluginRow { id: string; active?: boolean }
interface McpRow { name: string; skills?: string[]; active?: boolean }
export interface StackManifest { skills?: SkillRow[]; agents?: FileRow[]; rules?: FileRow[]; hooks?: FileRow[]; plugins?: PluginRow[]; mcps?: McpRow[] }

type Layer = 'skills' | 'mcps' | 'plugins';
type EvidenceSignal = string | { label?: unknown; [field: string]: unknown };
type EvidenceEntry = Record<string, EvidenceSignal[] | string | undefined>;
type EvidenceLayer = Record<string, EvidenceEntry>;
interface EvidenceCatalog { _comment?: string; skills?: EvidenceLayer; mcps?: EvidenceLayer; plugins?: EvidenceLayer; [layer: string]: unknown }
interface JudgmentCatalog
{
    overlaps?: { items?: string[]; shared?: unknown; gaps?: Record<string, unknown> }[];
    versionConflicts?: { item: string; package?: unknown; conflict?: unknown; survives?: unknown; below?: unknown }[];
    occasionBound?: Record<string, unknown>;
}
interface PluginSettingsTarget { file?: string; settings?: unknown; why?: Record<string, unknown>; on_platform?: unknown }
interface PluginSettingsCatalog { _comment?: string; plugins?: Record<string, { verified?: unknown; targets?: PluginSettingsTarget[] }>; [key: string]: unknown }
interface SharedRuleCopy { file: string; marker?: unknown }
interface SharedRules { rules?: Record<string, { owner?: SharedRuleCopy; sites?: SharedRuleCopy[] }> }
interface Seed { skills?: string[]; agents?: string[]; rules?: string[] }
interface Recommendations { always?: Seed; stacks?: Record<string, Seed> }
interface GraphNode { skills?: string[] }
interface SeedGraph { agents?: Record<string, GraphNode>; rules?: Record<string, GraphNode>; [kind: string]: Record<string, GraphNode> | undefined }
type ClosureKind = 'skills' | 'agents' | 'rules';
type Closure = Record<ClosureKind, Set<string>>;

interface CiteOptions { agents?: Set<string>; self?: string | null; absentIn?: (name: string, layer: 'agents' | 'skills') => string[]; citerKind?: string }
interface FsLike { existsSync(file: string): boolean; readdirSync(dir: string): string[]; readFileSync(file: string, encoding: 'utf8'): string }
interface DirentLike { name: string; isFile(): boolean; isDirectory(): boolean }
interface FsDirLike { readdirSync(dir: string, options: { withFileTypes: true }): DirentLike[] }
interface AskFile { skill?: string; file: string; text: string }
interface HtmlRows { house: Set<string>; houseManual: Set<string>; houseModelOnly: Set<string>; repoSkills: Set<string>; plugins: Set<string>; mcps: Set<string>; hooks: Set<string> }

type Placement = ReturnType<typeof import('./plugin-placement.mts').placement>;
interface TextFile { file: string; text: string }
interface SeatPin { model?: unknown; effort?: unknown; maxTurns?: unknown }
interface RetiredMap { renamedSkills?: Record<string, string>; renamedTopics?: Record<string, string>; umbrellaParts?: Record<string, string[]> }
interface Umbrella { name: string; routerText?: string; parts: string[]; topics?: Readonly<Record<string, readonly string[]>> }
interface JsonString { value: string; at: unknown[]; line: number }
interface JsonFrame { arr: boolean; key: unknown; index: number }
interface EnvCatalog { env?: unknown; [key: string]: unknown }
interface EnvMigrations { migrations?: { id?: string; rename_settings_env?: { from: string; to: string } }[] }

const ROOT = path.resolve(import.meta.dirname, '..');
const SKILLS_DIR = path.join(ROOT, 'stack', 'skills');
const MANIFEST_JSON = path.join(ROOT, 'meta', 'stack-manifest.json');
const README = path.join(ROOT, 'README.md');
const STACK_HTML = path.join(ROOT, 'docs', 'alfred-code.html');
const AGENTS_DIR = path.join(ROOT, 'stack', 'agents');
const AGENTS_TEMPLATE = path.join(ROOT, 'stack', 'AGENTS.template.md');
const CLAUDE_RULES_DIR = path.join(ROOT, 'stack', 'rules');
const PLUGIN_MARKETPLACE_URLS = new Set([
    'https://github.com/anthropics/claude-plugins-official',
    'https://github.com/jarrodwatts/claude-hud',
    'https://github.com/DietrichGebert/ponytail',
]);

// Backticked kebab-case tokens that look like skill names but are not
// (code identifiers, example selectors). Extend when lint flags a false positive.
// Every entry here MUST appear as a backtick in some skill file (check 11 fails
// any dead entry), so this stays an exact, self-pruning allowlist.
export const NON_SKILL_TOKENS = new Set([
    // the plan script's verb (PF1, `node .claude/hooks/plan-status.js add-task`) - a verb, not a skill.
    'add-task',
    // capture-quality's part names and topic words (its router's topic table) - a part of one skill, not a skill.
    'architecture-quality', 'code-quality', 'test-coverage-quality', 'test-coverage',
    // capture-awareness's hyphenated part names and topic words (2026-10-29), the same way.
    'related-projects', 'project-code-style', 'code-style',
    // the tools preferences' known MCP server types (meta/tool-adapters.json) - a doc's rank names them, not skills.
    'memory-service', 'windows-mcp', 'macos-mcp',
    // the AGENTS.md check's row kind for an older seed's rules list (scripts/agents-md-check.js) - a row kind, not a skill.
    'stack-rules',
    // habits-explain-topic's diagram and page rules: a CSS media feature, an SVG accessibility attribute and the page's
    // right-answer attribute - not skills.
    'prefers-color-scheme',
    'aria-labelledby',
    'data-right',
    // the old mode word the task, capture and loop skills name as starting nothing (`/alfred-code:mode:auto-run on` is the command now) - not a skill.
    'auto-mode',
    // the commit-gate hook, referenced by name from the git preferences seed and task-verify-code - a hook, not a skill.
    'guard-ungated-commit',
    // the env-gated usage instrument, named by the usage analyzer as the thing to switch on - a hook, not a skill.
    'instrument-tool-usage',
    // npm flags, npmrc keys, and package names in the npm skill - tool identifiers, not skills.
    'ignore-scripts',
    'min-release-age',
    'default-days',
    'run-s',
    'run-p',
    // CSP directive + npm package named in the browser-extension skill - identifiers, not skills.
    'unsafe-eval',
    'chrome-types',
    // lint rule, npm packages, and a CSS property named in the typescript skill's references.
    'no-floating-promises',
    'ts-pattern',
    'web-vitals',
    'aspect-ratio',
    // webpack plugin/loader/devtool/mode identifiers named in the webpack skill - tools, not skills.
    'fork-ts-checker-webpack-plugin',
    'hidden-source-map',
    'thread-loader',
    'speed-measure-webpack-plugin',
    'write-dts',
    'tsconfig-paths-webpack-plugin',
    'app-order-list', // Angular selector example in angular-conventions
    'order-list',     // Angular selector example in angular-conventions
    'axe-core',       // a11y testing package in angular-conventions, not a skill
    'jest-axe',       // a11y testing package in angular-conventions, not a skill
    'vitest-axe',     // its Vitest twin, same runner-conditional a11y line
    // old Angular Material button directive selectors named in angular-material's
    // v20 migration note (matButton replaced them) - code identifiers, not skills.
    'mat-button',
    'mat-raised-button',
    'mat-flat-button',
    'mat-stroked-button',
    // Claude Code SKILL.md frontmatter field (manual-only skills), backticked in
    // prose in task-solve-cross + the base template - a field name, not a skill.
    'disable-model-invocation',
    // the GENERATED per-project rule task-solve-cross's in-session scoping step reads (written by
    // capture-awareness, never in the installer manifest) - a rule file name, not a skill. Its retired
    // sibling `alfred-architecture` left with 3.5.0 (2026-10-30 audit SKF-03).
    'alfred-awareness',
    // built-in Claude Code agent type named in the base template's navigation
    // guidance (don't delegate single-symbol lookups to it) - not a house skill.
    'general-purpose',
    // real .NET CLI diagnostic tools (global tools), backticked as code identifiers
    // in dotnet-diagnostics/references/dumps.md - not house skills.
    'dotnet-dump',
    'dotnet-gcdump',
    'dotnet-counters',
    'dotnet-trace',
    // PostgreSQL extension module named in database-conventions' SQL style reference
    // (pre-v13 UUID generation) - a Postgres module, not a house skill.
    'uuid-ossp',
    // file-naming style term backticked in the typescript style reference - a
    // convention name, not a house skill.
    'kebab-case',
    // the desktop and mobile MCP server names of the record of the servers the stack shipped (stack/mcp/original-mcps.json),
    // keyed in the capability capture's routing map (a row is found by its backticked name) - servers, not skills.
    'windows-desktop',
    'macos-desktop',
    'appium-mcp',
    // mode-output-scoring's output ids (scorecard.js OUTPUTS), three of the moves its `next` prints, and the two diagnoser
    // seats its outputs table names - outputs, script words and seats, not skills.
    'designer-plan', 'root-cause', 'inline-plan', 'topic-explainer', 'upgrade-plan',
    'ask-continue', 'withhold-final', 'offer-fix',
    'issue-diagnoser-ci', 'issue-diagnoser-runtime',
]);

const findings: string[] = [];

function flag(message: string): void
{
    findings.push(message);
}

// The manifest reader. Until Phase 7b these four shapes (skill map, file list, flat set, hooks list)
// were parsed out of the sh/ps1 text blocks - now they read meta/stack-manifest.json directly, the
// one hand-edited home for the six lists. Each reader keeps the exact OUTPUT shape its old
// text-parsing twin gave the checks below (Map/Set of active vs commented), so a row's `active:
// false` still means 'shipped but not seeded' - a real state, not an absence.
export function readStackManifest(file?: string): StackManifest
{
    return JSON.parse(fs.readFileSync(file || MANIFEST_JSON, 'utf8'));
}

// SKILLS rows -> {active: Map(name -> repo), commented: Map(name -> repo)}.
export function manifestSkillMap(rows?: SkillRow[]): { active: Map<string, string>; commented: Map<string, string> }
{
    const active = new Map<string, string>();
    const commented = new Map<string, string>();
    for (const row of rows || [])
        (row.active === false ? commented : active).set(row.name, row.repo);
    return { active, commented };
}

// AGENTS / RULES / HOOKS rows -> the ordered list of active `file` names (a hook wired on two
// matchers is two rows, one file - callers that want unique files de-dupe with a Set).
export function manifestFileList(rows?: FileRow[]): string[]
{
    return (rows || []).filter((r) => r.active !== false).map((r) => r.file);
}

export function localSkillDirs(): string[]
{
    return fs.readdirSync(SKILLS_DIR, { withFileTypes: true })
        .filter(e => e.isDirectory())
        .map(e => e.name);
}

// PLUGINS / MCPS rows -> {active: Set(name), commented: Set(name)}. `idOf` picks the row's own name
// field: a plugin's `id` is `name@marketplace` (split on `@`), an MCP row's `name` is already bare.
export function manifestFlatSet<Row extends { active?: boolean }>(rows: Row[] | undefined, idOf: (row: Row) => string): { active: Set<string>; commented: Set<string> }
{
    const active = new Set<string>();
    const commented = new Set<string>();
    for (const row of rows || [])
        (row.active === false ? commented : active).add(idOf(row));
    return { active, commented };
}

// Lint the evidence catalog (meta/evidence.json) against the
// artifact rosters: a typo'd key silently never matches (the scan just skips it),
// and a regex signal without a label surfaces as raw regex in the guided commands'
// consent tables. Pure - main() feeds it the real catalog and rosters; the test
// file exercises it with synthetic ones.
export function lintEvidenceCatalog(catalog: EvidenceCatalog, rosters: Record<Layer, Set<string>>): string[]
{
    const out: string[] = [];
    const layers: Record<Layer, string> = { skills: 'skill', mcps: 'mcp', plugins: 'plugin' };
    for (const key of Object.keys(catalog))
    {
        if (key !== '_comment' && !(key in layers))
        {
            out.push(`evidence.json has unknown layer '${key}' - the scan reads only skills/mcps/plugins, so its entries would silently never match`);
        }
    }

    for (const [layer, singular] of Object.entries(layers) as [Layer, string][])
    {
        for (const [name, entry] of Object.entries(catalog[layer] || {}))
        {
            if (!rosters[layer].has(name))
            {
                out.push(`evidence.json names ${singular} '${name}' which is not in the ${layer} roster - the signal would silently never match`);
            }

            for (const kind of Object.keys(entry))
            {
                if (!kind.startsWith('_') && !SIGNAL_KINDS.includes(kind) && !ENTRY_FLAGS.includes(kind))
                {
                    out.push(`evidence.json ${singular} '${name}' has unknown signal kind '${kind}' - the scan reads only ${SIGNAL_KINDS.join('/')}, so it would silently never match`);
                }
            }

            for (const kind of ['csprojContent', 'content'])
            {
                for (const signal of entry[kind] || [])
                {
                    if (typeof signal === 'string' || typeof signal.label !== 'string' || signal.label.trim() === '')
                    {
                        out.push(`evidence.json ${singular} '${name}' has a ${kind} signal without a label - consent tables would show the raw regex`);
                    }
                }
            }
        }
    }

    return out;
}

// Lint the judgment catalog (meta/judgment.json) against the artifact
// rosters: refs are '<category>:<name>' and a typo'd ref silently never fires; every overlap
// item needs its unique gap (the keep decision hinges on it); versionConflicts need an integer
// threshold; occasionBound cadences must be non-empty. Pure, like lintEvidenceCatalog.
export function lintJudgmentCatalog(catalog: JudgmentCatalog, rosters: Record<string, Set<string> | undefined>): string[]
{
    const out: string[] = [];
    const plural: Record<string, string> = { skill: 'skills', agent: 'agents', mcp: 'mcps', plugin: 'plugins' };
    const known = (ref: string): boolean =>
    {
        const i = ref.indexOf(':');
        const layer = plural[ref.slice(0, i)];
        const roster = layer ? rosters[layer] : undefined;
        return roster !== undefined && roster.has(ref.slice(i + 1));
    };
    const checkRef = (ref: string, where: string): void => { if (!known(ref)) out.push(`judgment.json ${where} names '${ref}' which resolves to no known artifact - it would silently never fire`); };

    for (const o of catalog.overlaps || [])
    {
        const items = o.items || [];
        if (items.length < 2) out.push('judgment.json has an overlap with fewer than 2 items - nothing to overlap');
        if (typeof o.shared !== 'string' || o.shared.trim() === '') out.push(`judgment.json overlap [${items.join(', ')}] has no shared capability text`);
        for (const ref of items)
        {
            checkRef(ref, 'overlap');
            const gap = (o.gaps || {})[ref];
            if (typeof gap !== 'string' || !gap.trim()) out.push(`judgment.json overlap item '${ref}' has no gap - the keep decision hinges on each side's unique gap`);
        }
    }

    for (const c of catalog.versionConflicts || [])
    {
        checkRef(c.item, 'versionConflicts');
        for (const field of ['package', 'conflict', 'survives'] as const)
        {
            const value = c[field];
            if (typeof value !== 'string' || !value.trim()) out.push(`judgment.json versionConflicts '${c.item}' is missing '${field}'`);
        }
        if (!/^\d+$/.test(String(c.below || ''))) out.push(`judgment.json versionConflicts '${c.item}' has non-integer below '${c.below}'`);
    }

    for (const [ref, cadence] of Object.entries(catalog.occasionBound || {}))
    {
        checkRef(ref, 'occasionBound');
        if (typeof cadence !== 'string' || cadence.trim() === '') out.push(`judgment.json occasionBound '${ref}' has an empty cadence - the cadence IS the citation`);
    }

    return out;
}

// 30. A CAPABILITY SENTENCE in the stack's own source needs a live probe or it does not ship.
// Three artifacts were caught asserting a harness capability nobody had tested: a deny-list claim
// that the account settings.json `Read(**/config.json)` rule also stops a Bash `cat` (refuted live -
// two cats returned content, is_error:false, zero denial strings in the transcript), a brief handing
// a git-drift question to a seat with no Bash, and the installer comment resting the whole
// SECRET_DENY mechanism on the first claim. A false claim in the SOURCE propagates to every install.
// So: a sentence that says what the harness DOES with a tool, a permission, a hook or a config file
// must carry its evidence within the same comment block - `measured`, `replayed`, `reproduced`,
// `probed`, `verified`, `confirmed` or `proven`. Deliberately narrow: it is the assertion shape that
// shipped false three times, not every sentence with the word 'hook' in it.
const CAP_NOUN = /(deny (list|rule)|denial|permission|PreToolUse|PostToolUse|SessionStart|UserPromptSubmit|Stop hook|matcher|settings\.json|additionalContext|subagent|\.mcp\.json|allowlist)/i;
const CAP_VERB = /(reaches|does not reach|never reaches|blocks|does not block|cannot|is not consulted|expands|does not expand|takes effect|inherits|does not inherit|propagates|never fires)/i;
const CAP_PROOF = /\b(measured|replayed|reproduced|probed|verified|confirmed|proven|proved)\b/i;
export function lintCapabilityClaims(files: { path: string; text: string }[]): string[]
{
    const out: string[] = [];
    for (const { path: rel, text } of files)
    {
        for (const m of text.matchAll(/[^.\n]{40,400}\./g))
        {
            const sentence = m[0];
            // a banner comment ('# INSTALL + UPDATE: ...') or a function header names the mechanism,
            // it does not assert anything about how the harness behaves
            if (/^\s*(#|\/\/)\s*[A-Z][A-Z +_-]{2,}:/.test(sentence)) continue;
            if (/^\s*\w[\w-]*\s*\(\)\s*\{/.test(sentence)) continue;
            if (/^\s*function\s+[\w-]+/.test(sentence)) continue;
            if (!CAP_NOUN.test(sentence) || !CAP_VERB.test(sentence)) continue;
            const ctx = text.slice(Math.max(0, m.index - 800), m.index + sentence.length + 800);
            if (CAP_PROOF.test(ctx)) continue;
            const line = text.slice(0, m.index).split('\n').length;
            out.push(`${rel}:${line} asserts a harness capability with no probe in its comment block - cite the measurement or do not claim it: '${sentence.trim().slice(0, 90)}'`);
        }
    }
    return out;
}

// Check 30's files: the stack's own source under `root` - the rules, the hooks, the installer and the setup plugin - as
// `<dir>/<path>`, dot entries skipped. Code is `.mts` beside the thin `.js` entries since the TypeScript conversion.
const CAPABILITY_SWEEP_FILE = /\.(md|js|mts|sh|ps1)$/;
export function capabilityClaimFiles(root = ROOT): { path: string; text: string }[]
{
    const files: { path: string; text: string }[] = [];
    const walk = (dir: string, rel: string): void =>
    {
        for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        {
            if (e.name.startsWith('.')) continue;
            const full = path.join(dir, e.name);
            const r = `${rel}/${e.name}`;
            if (e.isDirectory()) walk(full, r);
            else if (CAPABILITY_SWEEP_FILE.test(e.name)) files.push({ path: r, text: fs.readFileSync(full, 'utf8') });
        }
    };
    for (const d of ['stack/rules', 'stack/hooks', 'scripts/install', 'setup-plugin']) walk(path.join(root, d), d);
    return files;
}

// Check 32's sweep under `root`: the first em-dash of each shipped file (stack/, setup-plugin/, meta/) as `<file>:<line>`,
// and a finding line for every character nobody can see, scripts/ and tests/ included. A RUN's own output is not shipped text:
// `setup-plugin/evals/results/` holds the eval report and its aggregate JSON, written by Claude Code with its own
// punctuation and re-dated on every run (gitignored for the same reason), so it is not swept.
const VOICE_SWEEP_FILE = /\.(md|js|mts|sh|ps1|json|ya?ml)$/;
const VOICE_SWEEP_SKIP = new Set(['setup-plugin/evals/results']);
export function voiceSweep(root = ROOT): { dashed: string[]; hidden: string[] }
{
    const dashed: string[] = [];
    const hidden: string[] = [];
    const sweep = (dir: string, rel: string): void =>
    {
        if (VOICE_SWEEP_SKIP.has(rel)) return;
        for (const e of fs.readdirSync(dir, { withFileTypes: true }))
        {
            if (e.name.startsWith('.')) continue;
            const full = path.join(dir, e.name);
            const r = `${rel}/${e.name}`;
            if (e.isDirectory()) sweep(full, r);
            else if (VOICE_SWEEP_FILE.test(e.name))
            {
                const text = fs.readFileSync(full, 'utf8');
                // the em-dash is house voice for what SHIPS; scripts/ and tests/ are swept for hidden characters only
                if (!['scripts', 'tests'].includes(rel.split('/')[0] ?? ''))
                {
                    const hit = text.split('\n').findIndex(l => /[\u2014\u2015]/.test(l));
                    if (hit !== -1) dashed.push(`${r}:${hit + 1}`);
                }
                for (const h of hiddenChars(text, e.name)) hidden.push(`hidden character U+${h.hex} at ${r}:${h.line} - write it as an escape`);
            }
        }
    };
    for (const d of ['stack', 'setup-plugin', 'meta', 'scripts', 'tests']) sweep(path.join(root, d), d);
    return { dashed, hidden };
}

// 29. Every DELIBERATE-ONLY skill must be in guard-fresh-session-start-command.mts's ORCHESTRATION list.
// `disable-model-invocation: true` is the skill saying it only ever starts because a person asked
// for it - which is exactly the run that must not start on another finished run's carried history.
// The list was hand-maintained and drifted: four such runs were missing from the live regex, so the
// fresh-session offer never fired for them. Generated from the roster instead of trusted.
export function lintOrchestrationRoster(deliberateSkills: string[], hookSrc: string): string[]
{
    const m = /^const ORCHESTRATION = (\/.*\/);$/m.exec(hookSrc);
    if (!m) return ['guard-fresh-session-start-command.mts: no `const ORCHESTRATION = /.../;` line to check the roster against'];
    let re: RegExp;
    try { re = new RegExp((m[1] ?? '').slice(1, (m[1] ?? '').lastIndexOf('/'))); }
    catch (err) { return [`guard-fresh-session-start-command.mts: ORCHESTRATION is not a usable regex (${errorMessage(err)})`]; }
    return deliberateSkills
        .filter((name) => !re.test(name))
        .map((name) => `${name} declares disable-model-invocation but is absent from guard-fresh-session-start-command.mts's ORCHESTRATION list - the fresh-session offer will never fire for it`);
}

// 28. The plugin-settings catalog (meta/plugin-settings.json) - the same silent-miss class as
// evidence.json, one layer out: a row for a plugin the stack does not install is never offered,
// and a key the plugin does not read is a no-op the user still gets asked about. The version the
// keys were read from is part of the row, so an upstream rename is traceable rather than silent.
// Pure, like lintEvidenceCatalog.
export function lintPluginSettings(catalog: PluginSettingsCatalog, pluginRoster: Set<string>): string[]
{
    const out: string[] = [];
    for (const key of Object.keys(catalog))
    {
        if (key !== '_comment' && key !== 'plugins') out.push(`plugin-settings.json has unknown top-level key '${key}' - the tool reads only 'plugins'`);
    }

    for (const [name, entry] of Object.entries(catalog.plugins || {}))
    {
        if (!pluginRoster.has(name)) out.push(`plugin-settings.json names plugin '${name}', which is not in the plugins roster - its settings would never be offered`);
        // The note must name THIS plugin and a version - a row copied from a sibling keeps the
        // sibling's name and reads as verified while pointing at the wrong package's keys. The
        // INSTALLED version cannot be compared here: the PLUGINS manifest pins no version (it
        // installs newest), so that half is the walk's job, where `claude plugin list` is readable.
        if (!new RegExp(`^${escapeRe(name)} \\d+\\.\\d+\\.\\d+`).test(String(entry.verified || ''))) out.push(`plugin-settings.json '${name}' needs a \`verified\` note opening with '${name} <version>' - the exact plugin and version its keys were read from, since a key the plugin does not read is a silent no-op and a row copied from another plugin reads as verified`);
        if (!Array.isArray(entry.targets) || !entry.targets.length) { out.push(`plugin-settings.json '${name}' has no targets`); continue; }
        for (const t of entry.targets)
        {
            if (!t.file || path.isAbsolute(t.file) || t.file.includes('..')) out.push(`plugin-settings.json '${name}' target file must be a relative path inside the account config dir, got '${t.file}'`);
            if (!t.settings || typeof t.settings !== 'object') { out.push(`plugin-settings.json '${name}' target '${t.file}' has no settings object`); continue; }
            for (const group of Object.keys(t.settings))
            {
                if (!((t.why || {})[group])) out.push(`plugin-settings.json '${name}' target '${t.file}' changes '${group}' with no \`why\` - a recommendation the user cannot weigh is not one`);
            }
            // PL-06: an `on_platform` row changes, on one Node platform, a value `settings` already sets - so its why
            // covers it; a misspelt platform would silently never apply, a new key would carry no why.
            if (t.on_platform === undefined) continue;
            if (!t.on_platform || typeof t.on_platform !== 'object' || Array.isArray(t.on_platform)) { out.push(`plugin-settings.json '${name}' target '${t.file}' on_platform must be an object of platform -> settings`); continue; }
            const own = new Set(leaves(t.settings).map(([k]) => k));
            for (const [platform, over] of Object.entries(t.on_platform))
            {
                if (!NODE_PLATFORMS.includes(platform)) out.push(`plugin-settings.json '${name}' target '${t.file}' on_platform names '${platform}', which is no Node process.platform (${NODE_PLATFORMS.join(', ')}) - it would never apply`);
                for (const [key] of leaves(over && typeof over === 'object' ? over : {}))
                    if (!own.has(key)) out.push(`plugin-settings.json '${name}' target '${t.file}' on_platform.${platform} sets '${key}', which its settings do not - a platform row only changes a value the target already sets, so its why covers it`);
            }
        }
    }

    return out;
}
// The values Node's process.platform takes (nodejs.org/api/process.html#processplatform).
const NODE_PLATFORMS = ['aix', 'darwin', 'freebsd', 'linux', 'openbsd', 'sunos', 'win32', 'android'];

// Lint the shared-rules registry (meta/shared-rules.json): each entry is ONE rule whose text
// deliberately lives in several stack files (a canonical owner + inline restatements, no prose
// cross-mentions). Every copy is pinned by a marker phrase from that file's own wording,
// matched whitespace-normalized so md line wrapping cannot break it. A copy edited or deleted
// breaks its marker -> the finding lists every other copy, forcing the sync mechanically.
// Pure, like lintEvidenceCatalog: readFile is injected for testability.
export function lintSharedRules(registry: SharedRules, readFile: (file: string) => string): string[]
{
    const out: string[] = [];
    const squash = (s: string): string => s.replace(/\s+/g, ' ');
    for (const [name, rule] of Object.entries(registry.rules || {}))
    {
        const copies = [
            ...(rule.owner ? [{ ...rule.owner, role: 'owner' }] : []),
            ...(rule.sites || []).map(s => ({ ...s, role: 'site' })),
        ];
        if (!rule.owner) out.push(`shared-rules '${name}' has no owner - the canonical copy must be named`);
        if (copies.length < 2) out.push(`shared-rules '${name}' lists fewer than 2 copies - nothing shared to sync`);

        for (const copy of copies)
        {
            if (typeof copy.marker !== 'string' || copy.marker.trim() === '')
            {
                out.push(`shared-rules '${name}' ${copy.role} ${copy.file} has an empty marker`);
                continue;
            }

            let content: string;
            try
            {
                content = readFile(copy.file);
            }
            catch
            {
                out.push(`shared-rules '${name}' ${copy.role} names missing file ${copy.file}`);
                continue;
            }

            if (!squash(content).includes(squash(copy.marker)))
            {
                const others = copies.filter(c => c !== copy).map(c => c.file).join(', ');
                out.push(`shared-rules '${name}': marker not found in ${copy.file} - the copy was edited or removed; sync the other copies (${others}), then update the markers`);
            }
        }
    }

    return out;
}


// The skills an install can legitimately LACK: every local skill NOT reachable
// from the guided commands' seeds (meta/recommendations.json) through the
// dependency graph (agent -> skill, rule -> skill). Everything else arrives with
// its stack; these arrive only on an evidence match or a deliberate opt-in.
export function optionalSkills(recs: Recommendations, graph: SeedGraph, skillDirs: Set<string>): Set<string>
{
    const reachable = new Set<string>();
    for (const [, c] of Object.entries(seedClosures(recs, graph)))
    {
        for (const s of c.skills) if (skillDirs.has(s)) reachable.add(s);
    }

    return new Set([...skillDirs].filter(s => !reachable.has(s)));
}

// What each SEED installs, closed over the graph (an agent or rule pulls its skills).
// `general` is the opt-in list no stack owns, so it seeds nothing: a skill reachable only
// from there is absent unless the user deliberately adds it.
export function seedClosures(recs: Recommendations, graph: SeedGraph): Record<string, Closure>
{
    const out: Record<string, Closure> = {};
    const seeds: [string, Seed][] = [['ALWAYS', recs.always || {}], ...Object.entries(recs.stacks || {})];
    for (const [tag, seed] of seeds)
    {
        const c: Closure = { skills: new Set(seed.skills || []), agents: new Set(seed.agents || []), rules: new Set(seed.rules || []) };
        for (const kind of ['agents', 'rules'] as const)
        {
            for (const name of c[kind])
            {
                for (const s of (((graph[kind] || {})[name] || {}).skills || [])) c.skills.add(s);
            }
        }

        out[tag] = c;
    }

    // ALWAYS ships into every project, so every stack's closure contains it too - without this
    // union an always-on skill reads as 'absent everywhere' and the cross-stack check inverts.
    const always = out['ALWAYS'];
    for (const [tag, c] of Object.entries(out))
    {
        if (tag === 'ALWAYS' || always === undefined) continue;
        for (const kind of ['skills', 'agents', 'rules'] as const) for (const n of always[kind]) c[kind].add(n);
    }

    return out;
}

// The agents an install can legitimately LACK - the same computation as optionalSkills, one layer
// out. `related-project-analyzer` is the live case: it sits in recommendations.json's `general`
// list, so no stack seeds it and a project can carry the skill that names it without the seat.
export function optionalAgents(recs: Recommendations, graph: SeedGraph, agentNames: Set<string>): Set<string>
{
    const reachable = new Set<string>();
    for (const [, c] of Object.entries(seedClosures(recs, graph)))
    {
        for (const a of c.agents) if (agentNames.has(a)) reachable.add(a);
    }

    return new Set([...agentNames].filter(a => !reachable.has(a)));
}

// The stacks a given artifact is installed in. ALWAYS means every project, so an artifact
// seeded there may cite only skills that are ALSO everywhere.
// 39. An artifact NO seed installs (opt-in, evidence-gated, the `general` list) used to return an
// empty host set, which exempted it from the cross-stack check entirely - a citer with no closure
// was the one shape that could name anything. It is the opposite case: such an artifact can land in
// ANY project, so only what ships everywhere is guaranteed beside it. Its host is every stack.
/** The closure a tag names; one the map lacks is a bug, as it was when the lookup was read bare. */
function closureOf(closures: Record<string, Closure>, tag: string): Closure
{
    const closure = closures[tag];
    if (closure === undefined) throw new TypeError(`no closure for '${tag}'`);
    return closure;
}

export function hostStacks(closures: Record<string, Closure>, kind: ClosureKind, name: string): Set<string>
{
    const stacks = Object.keys(closures).filter(t => t !== 'ALWAYS');
    if ((closureOf(closures, 'ALWAYS')[kind] || new Set()).has(name)) return new Set(stacks);

    const seeded = stacks.filter(t => closureOf(closures, t)[kind].has(name));

    return new Set(seeded.length > 0 ? seeded : stacks);
}

// The artifacts a given citer must NOT direct a load of without a guard: those missing from at
// least one stack the citer itself ships into. This is the general case of optionalSkills -
// a cross-cutting seat (the always-on agents) citing a stack skill is the same defect as citing
// an evidence-gated one, and it is the shape that actually bit: `angular-security` named by an
// agent installed in every project, .NET-only ones included.
// `layer` picks which roster the candidates come from: 'skills' (check 26) or 'agents' (check 36).
function absentFor(closures: Record<string, Closure>, kind: ClosureKind, name: string, candidates: Iterable<string>, layer: ClosureKind): Set<string>
{
    const host = hostStacks(closures, kind, name);

    return new Set([...candidates].filter(c => [...host].some(t => !closureOf(closures, t)[layer].has(c))));
}

export function absentSkillsFor(closures: Record<string, Closure>, kind: ClosureKind, name: string, skillDirs: Iterable<string>): Set<string>
{
    return absentFor(closures, kind, name, skillDirs, 'skills');
}

// 36. The same rule, for SEAT names. An agent name is cited exactly like a skill name and breaks the
// same way: loop-architecture-quality (ALWAYS) routes a red to four per-stack resolvers, so
// every install is missing at least two of them, and the optional-cite machinery scanned skill names
// only. A name inside the citer's own stack closure passes; anything else is described, not named.
export function absentAgentsFor(closures: Record<string, Closure>, kind: ClosureKind, name: string, agentNames: Iterable<string>): Set<string>
{
    return absentFor(closures, kind, name, agentNames, 'agents');
}

// 55. Our own workflows are checked the way a PR reviewer would not bother to: an event field
// spliced into a `run` script is shell the PR author writes (a title of `"; curl ... | sh #` runs);
// a third-party action on a tag runs whatever that tag points at tomorrow; `pull_request_target`
// checking out the PR head hands a fork's code the base repo's secrets. GitHub-owned actions
// (`actions/`, `github/`) and local ones (`./`) may float; everything else pins a 40-hex commit.
const WORKFLOW_EVENT_SPLICE = /\$\{\{\s*github\.(event\.|head_ref)[^}]*\}\}/;
export function lintWorkflows(files: { file: string; text: string }[]): string[]
{
    const out: string[] = [];
    for (const { file, text } of files)
    {
        let doc: unknown;
        try { doc = yaml.load(text); }
        catch (err) { out.push(`workflow ${file}: not parseable YAML - ${errorMessage(err).split('\n')[0]}`); continue; }
        if (!isObject(doc)) continue;
        const on = doc.on === undefined ? doc.true : doc.on;
        const triggers: unknown[] = typeof on === 'string' ? [on] : Array.isArray(on) ? on : Object.keys(on || {});
        const prTarget = triggers.includes('pull_request_target');
        for (const [jobName, job] of Object.entries(isObject(doc.jobs) ? doc.jobs : {}))
        {
            const steps: unknown[] = (isObject(job) && Array.isArray(job.steps)) ? job.steps : [];
            steps.forEach((step, i) =>
            {
                if (!isObject(step)) return;
                const where = `workflow ${file}: job ${jobName} step ${i + 1}`;
                if (typeof step.run === 'string')
                {
                    const m = WORKFLOW_EVENT_SPLICE.exec(step.run);
                    if (m) out.push(`${where}: \`${m[0]}\` is spliced into run - pass it through env: and read "$VAR"`);
                }
                if (typeof step.uses === 'string')
                {
                    const u = step.uses.trim();
                    const owned = /^(actions|github)\//.test(u) || u.startsWith('./');
                    const pinned = /@[0-9a-f]{40}$/.test(u) || /^docker:\/\/.+@sha256:[0-9a-f]{64}$/.test(u);
                    if (!owned && !pinned) out.push(`${where}: \`${u}\` floats on a tag - pin the 40-hex commit, the tag as a trailing comment`);
                }
                const ref = isObject(step.with) && typeof step.with.ref === 'string' ? step.with.ref : '';
                if (prTarget && /github\.(event\.pull_request\.head|head_ref)/.test(ref))
                    out.push(`${where}: pull_request_target checks out the PR head (\`${ref}\`) - fork code with the base repo's secrets`);
            });
        }
    }
    return out;
}
function workflowFiles(): { file: string; text: string }[]
{
    const dir = path.join(ROOT, '.github', 'workflows');
    let names: string[] = [];
    try { names = fs.readdirSync(dir).filter((n) => /\.ya?ml$/.test(n)).sort(); } catch { return []; }
    return names.map((n) => ({ file: `.github/workflows/${n}`, text: fs.readFileSync(path.join(dir, n), 'utf8') }));
}

// 27. No artifact may put a skill into a project's install by NAMING it. The `suggests:`
// frontmatter did exactly that: the guided walk offered `dotnet-aspire` on a devops project with
// no Aspire in it, `dotnet-authentication` on a browser extension, `angular-security` on a
// WinForms install. The mechanism is removed - a need is proven, never suggested. What a project
// actually uses comes from meta/evidence.json matched against ITS OWN manifests; what a stack
// always needs is a meta/recommendations.json seed. What a seat loads at RUNTIME stays a body
// matter, by description (checks 25 and 26), and reaches no install decision.
export function lintSuggestionEdges(label: string, text?: string): string[]
{
    const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text || '');
    if (!fm || !/^suggests:/m.test((fm[1] ?? ''))) return [];

    return [`${label} declares \`suggests:\` in its frontmatter - that mechanism is removed, because an `
        + `artifact naming a skill must never put it into a project's install (measured: dotnet-aspire offered `
        + `to a project with no Aspire). Prove the need with a meta/evidence.json signal against the project's `
        + `own manifests, or seed it per stack in meta/recommendations.json`];
}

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

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&');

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

// 15b. An AGENT description is capped far below check 15: the dispatcher's listing carries every enabled
// seat's description in the first call of every session (pilot 2, 2026-09-27: 13.5k chars for 30 seats).
// The description is the 'Use when...' sentence plus its 'Do NOT use' clause; the rest lives in the
// agent's body, which only a dispatched seat pays for.
const AGENT_DESC_LIMIT = 300;
export function lintAgentDescription(label: string, description: unknown): string[]
{
    if (typeof description !== 'string' || description.length <= AGENT_DESC_LIMIT) return [];
    return [`${label} description is ${description.length} chars (> ${AGENT_DESC_LIMIT}) - keep the 'Use when...' sentence and its 'Do NOT use' clause, and move the rest into the agent body`];
}
// 15b's shape (2.1.5 M55): the clause, and ONE `## Scope` section holding what the cap cut - code-style-analyzer
// had no clause, test-coverage-analyzer two Scope headings (the second its dispatch inputs), a resolver none.
export function lintAgentShape(label: string, description: unknown, body?: unknown): string[]
{
    const out: string[] = [];
    if (typeof description === 'string' && !/\b(Do NOT use|Not for)\b/.test(description))
        out.push(`${label} description has no 'Do NOT use' or 'Not for' clause - the listing is where a dispatcher learns when not to pick the seat`);
    const scopes = (String(body || '').match(/^## Scope[ \t]*$/gm) || []).length;
    if (scopes !== 1) out.push(`${label} has ${scopes} '## Scope' sections (want exactly 1) - the 'Use when...' paragraph and what the 300-char description left out live there`);
    return out;
}

// 15d (2.1.6 M59). A seat with a `## Loop` section runs until a gate turns green, and its prose bound ('5
// cycles', '3 attempts') is one the model can talk itself past. `maxTurns` is the runtime's backstop: at the
// cap Claude Code returns the output marked partial (code.claude.com/docs/en/sub-agents). A cap set anywhere
// must be a positive integer - a quoted or zero value is either ignored or no cap at all.
export function lintAgentTurnCap(label: string, meta: unknown, body?: unknown): string[]
{
    const out: string[] = [];
    const has = Boolean(meta) && Object.prototype.hasOwnProperty.call(meta, 'maxTurns');
    const turns: unknown = isObject(meta) ? meta['maxTurns'] : undefined;
    if (has && !(typeof turns === 'number' && Number.isInteger(turns) && turns > 0))
        out.push(`${label} maxTurns must be a positive integer (got ${JSON.stringify(turns)})`);
    if (!has && /^## Loop(?:[ \t]+\([^)\n]*\))?[ \t]*$/m.test(String(body || '')))
        out.push(`${label} has a '## Loop' section but no maxTurns - a loop seat carries a runaway cap, twice the most turns measured for its kind`);
    return out;
}

// 15c. A SKILL description is capped too, for the skill listing's own budget: Claude Code lists every
// model-invocable skill's description (with `when_to_use` appended) in every turn, within 1% of the
// context window - 8,000 chars on a 200K window - and past it drops whole descriptions, the trigger words
// with them (live check F3, 2026-09-29: '39 skills, 19901 chars > 8000'). The description is the trigger
// line - 'Use when' plus the strongest trigger phrases and one 'Not for' boundary; examples, version floors
// and 'Covers ...' lists live in the body's '## When to use' section. Manual skills are capped as well: the
// cap is one shape for every skill, and a flipped `disable-model-invocation` must not blow the budget.
export const SKILL_DESC_LIMIT = 160;
export function lintSkillDescription(label: string, description: unknown, whenToUse?: unknown): string[]
{
    if (typeof description !== 'string') return [];
    const extra = typeof whenToUse === 'string' ? whenToUse.length : 0;
    const total = description.length + extra;
    if (total <= SKILL_DESC_LIMIT) return [];
    const what = extra ? 'description + when_to_use' : 'description';
    return [`${label} ${what} is ${total} chars (> ${SKILL_DESC_LIMIT}) - keep 'Use when' / 'Load when' plus the strongest trigger phrases and one 'Not for' boundary, and move the rest into the body's '## When to use' section`];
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

// A skill body may point at a SIBLING skill's reference file as a locating pointer ('`csharp` (its
// `references/concurrency.md`)'). Nothing loads it, so a sibling rename dangles the pointer silently
// - the reader is sent to a file that no longer exists and nothing in the repo notices. Every
// `references/<file>.md` a skill names must resolve: in its own folder, in the sibling skill named
// beside it (a backticked skill name within the preceding ~160 chars), or - for a pointer that
// describes the owner by capability instead of naming it - in SOME skill folder.
export function lintReferencePointers(skillsDir: string, skillDirs: string[], fsLike: FsLike = fs): string[]
{
    const findings: string[] = [];
    const dirSet = new Set(skillDirs);
    const has = (d: string, rel: string): boolean => fsLike.existsSync(path.join(skillsDir, d, rel));
    for (const d of skillDirs)
    {
        const files = [path.join(skillsDir, d, 'SKILL.md')];
        const refDir = path.join(skillsDir, d, 'references');
        if (fsLike.existsSync(refDir)) for (const r of fsLike.readdirSync(refDir)) if (r.endsWith('.md')) files.push(path.join(refDir, r));
        for (const file of files)
        {
            if (!fsLike.existsSync(file)) continue;
            const text = fsLike.readFileSync(file, 'utf8');
            const re = /`(references\/[A-Za-z0-9._\/-]+\.md)`/g;
            let m: RegExpExecArray | null;
            while ((m = re.exec(text)) !== null)
            {
                const rel = (m[1] ?? '');
                if (has(d, rel)) continue;
                const ctx = text.slice(Math.max(0, m.index - 160), m.index);
                const named = [...ctx.matchAll(/`([a-z0-9-]+)`/g)].map(x => x[1] ?? '').filter(n => dirSet.has(n) && n !== d);
                const label = path.relative(skillsDir, file);
                if (named.length > 0)
                {
                    if (!named.some(n => has(n, rel)))
                        findings.push(`${label}: points at \`${rel}\` beside \`${named.join('`/`')}\` and none of them has that file - a sibling rename dangled the pointer; fix the path or the name`);
                }
                else if (![...dirSet].some(n => has(n, rel)))
                {
                    findings.push(`${label}: points at \`${rel}\` which no skill folder holds - the file was renamed or removed under the pointer`);
                }
            }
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

// 40. Every name in an agent's `tools:` allowlist must be a tool that exists. A dead entry is a
// SILENT no-op - the seat launches, the grant does nothing, and only a list where NOTHING resolves
// fails loudly - so a rename upstream or a typo here rots with no signal (the 2026-09-12 agents
// audit left `LSP` as an open verification item for exactly this reason: nothing in the repo could
// answer it). Verified against the Claude Code tools reference,
// https://code.claude.com/docs/en/tools-reference (fetched 2026-12-07): 'The tool names are the
// exact strings you use in permission rules'. `LSP` is in that table and is real. MCP grants are the
// documented `mcp__<server>`, `mcp__<server>__<tool>` and `mcp__<server>__*` shapes
// (https://code.claude.com/docs/en/sub-agents). Legacy spellings the reference no longer lists
// (`Task`, `MultiEdit`, `BashOutput`, `KillShell`, `SlashCommand`) are findings, not aliases.
export const TOOL_NAMES = new Set([
    'Agent', 'Artifact', 'AskUserQuestion', 'Bash', 'CronCreate', 'CronDelete', 'CronList', 'Edit',
    'EndConversation', 'EnterPlanMode', 'EnterWorktree', 'ExitPlanMode', 'ExitWorktree', 'Glob',
    'Grep', 'ListAgents', 'ListMcpResourcesTool', 'ListPlugins', 'ListSkills', 'LSP', 'Monitor', 'NotebookEdit',
    'PowerShell', 'PushNotification', 'Read', 'ReadMcpResourceTool', 'RemoteTrigger', 'REPL', 'ReportFindings',
    'ScheduleWakeup', 'SearchPlugins', 'SearchSkills', 'SendFeedback', 'SendMessage', 'SendUserFile',
    'ShareOnboardingGuide', 'Skill', 'SubagentHandback', 'SuggestPluginInstall', 'SuggestSkills',
    'TaskCreate', 'TaskGet', 'TaskList', 'TaskOutput', 'TaskStop', 'TaskUpdate', 'TodoWrite',
    'ToolSearch', 'WaitForMcpServers', 'WebFetch', 'WebSearch', 'Workflow', 'Write',
]);
const MCP_GRANT = /^mcp__[a-z0-9][a-z0-9_-]*(?:__(?:\*|[A-Za-z0-9_-]+))?$/;

export function lintAgentTools(label: string, text?: string): string[]
{
    const line = /^tools:\s*(.+)$/m.exec(text || '');
    if (!line) return [];

    return (line[1] ?? '').split(',').map(t => t.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean)
        .filter(t => !TOOL_NAMES.has(t) && !MCP_GRANT.test(t))
        .map(t => `${label} grants tool '${t}', which is not a Claude Code tool name or an `
            + `mcp__<server>[__<tool>] grant - a dead entry grants nothing and fails silently; fix the `
            + `spelling or drop it (tool names: https://code.claude.com/docs/en/tools-reference)`);
}

// 64. The installer knows an older stack copy of a skill from a project's own by its heading (frontmatter `name` +
// `description`): meta/skill-headings.json hashes every heading the stack has shipped, generated from git history by
// scripts/skill-headings.mts. A current heading missing from it means a description changed without the generator run -
// the copies made under it would read as the project's own once the next change lands (M3, 2026-10-16: 42 such copies
// in two installs were never updated).
export function lintSkillHeadings(root = ROOT)
{
    const past = pastHeadings(root);
    if (!past.size) return ['meta/skill-headings.json is missing or unreadable - run `npm run skill-headings` (check 64)'];
    const skillsDir = path.join(root, 'stack', 'skills');
    const out: string[] = [];
    for (const name of fs.readdirSync(skillsDir).sort())
    {
        const file = path.join(skillsDir, name, 'SKILL.md');
        if (!fs.existsSync(file)) continue;
        const heading = headingOf(fs.readFileSync(file, 'utf8'));
        const pastFor = past.get(name);
        if (heading && !(pastFor && pastFor.has(headingHash(heading))))
            out.push(`stack/skills/${name}/SKILL.md: its heading (name + description) is not in meta/skill-headings.json - run \`npm run skill-headings\` (check 64)`);
    }
    return out;
}

// 69. Every skill folder whose scripts/ holds a .js ships the CommonJS marker beside it (F12, the 2026-10-28 workspace
// run): the scripts are CommonJS, and copied into a project whose package.json says "type": "module" they died on their
// first require. The marker rides the copy, the hash and uninstall like any other file of the skill.
export function checkSkillScriptMarkers(root = ROOT)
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

// 43. A seat grants no MCP server, and a seat that runs the handoff bus holds Bash. The user's ruling of 2026-10-24:
// the stack depends on no MCP server - a seat navigates with the LSP and grep, checks docs with WebFetch, and hands off
// through `node .claude/hooks/handoff.js`, which needs Bash (the alfred-memory grant this check required before is
// gone). Tool preferences phase 4 is where a seat may hold a server again, behind its own gate. An agent with no
// `tools:` line inherits every tool, so it has nothing to fix.
// The one lift (the user, 2026-12-10, 'Read-only grant'): a seat may name serena's `jobs.navigation` tools
// (meta/tool-adapters.json) as exact names, and a seat that holds `LSP` holds all of them, so a new seat cannot miss one.
// Any other server, any other serena tool and a whole-serena grant still fail; a removal line names no server at all.
export function lintAgentServerFree(label: string, text: string, grants: string[] = navigationGrants()): string[]
{
    const out: string[] = [];
    const line = /^tools:\s*(.+)$/m.exec(text || '');
    if (!line) return out;
    const removed = /^disallowedTools:\s*(.+)$/m.exec(text || '');
    const tools = (line[1] ?? '').split(',').map(s => s.trim());
    const servers = [...tools.filter(s => !grants.includes(s)), ...(removed ? (removed[1] ?? '').split(',').map(s => s.trim()) : [])].filter(s => s.startsWith('mcp__'));
    if (servers.length) out.push(`${label} names MCP server tools (${servers.join(', ')}) - the stack depends on no MCP server, so a seat holds built-in tools and ${REGISTERED_SERVER}'s read-only navigation tools only`);
    const missing = grants.filter(g => !tools.includes(g));
    if (tools.includes('LSP') && missing.length)
        out.push(`${label} holds LSP but not ${missing.join(', ')} - a seat that navigates holds all of ${REGISTERED_SERVER}'s read-only navigation tools (meta/tool-adapters.json jobs.navigation); add them to its row in meta/seat-tools.json`);
    if (/handoff\.js (put|list)/.test(text) && !tools.includes('Bash'))
        out.push(`${label} runs \`node .claude/hooks/handoff.js\` but its tools: allowlist holds no Bash - the handoff bus runs through it`);
    return out;
}

// 43, the rows' side: a meta/seat-tools.json row names a server only for serena's `jobs.navigation` tools, and a row that
// holds LSP names all of them (the generator turns each into its exact registered-name tool).
export function lintSeatRowsServerFree(rows: Record<string, unknown[]> = loadSeatRows(), navigation: string[] = navigationTools()): string[]
{
    const out: string[] = [];
    const grant = (tool: string): string => `${REGISTERED_SERVER}:${tool}`;
    for (const [seat, row] of Object.entries(rows))
    {
        const tokens = row.map(String);
        const named = tokens.filter(t => t.includes(':') && !navigation.map(grant).includes(t));
        if (named.length) out.push(`meta/seat-tools.json: ${seat} names server tools (${named.join(', ')}) - a row names ${REGISTERED_SERVER}'s read-only navigation tools (${navigation.join(', ')}) and no other server tool`);
        const missing = navigation.filter(t => !tokens.includes(grant(t)));
        if (tokens.includes('LSP') && missing.length)
            out.push(`meta/seat-tools.json: ${seat} holds LSP but not ${missing.map(grant).join(', ')} - a row that navigates holds all of ${REGISTERED_SERVER}'s read-only navigation tools`);
    }
    return out;
}

// 41. A reference over 100 lines opens with a table of contents, inside the first 15 lines. Without
// one a seat has to read the whole file to find out whether the answer is in it, which is the exact
// cost a reference exists to avoid - and the 2026-09-12 audits counted 21 such files across the
// collection, the largest at 288 lines. A heading or bold line saying Contents / TOC / Table of
// contents counts, and so does a bare anchor list (two or more `[...](#...)` links).
export function lintReferenceContents(skillsDir: string, skillDirs: string[], fsLike: FsLike = fs): string[]
{
    const findings: string[] = [];
    for (const d of skillDirs)
    {
        const refDir = path.join(skillsDir, d, 'references');
        if (!fsLike.existsSync(refDir)) continue;
        for (const r of fsLike.readdirSync(refDir).filter(f => f.endsWith('.md')))
        {
            const lines = fsLike.readFileSync(path.join(refDir, r), 'utf8').split('\n');
            if (lines.length <= 100) continue;
            const head = lines.slice(0, 15);
            const named = head.some(l => /^(?:#{1,6}\s|\s*\*\*).*\b(?:contents|toc|table of contents)\b/i.test(l));
            const anchors = head.filter(l => /\[[^\]]+\]\(#[^)]+\)/.test(l)).length;
            if (named || anchors >= 2) continue;
            findings.push(`${d}/references/${r}: ${lines.length} lines with no table of contents in its first 15 - `
                + `open it with a Contents list of its own section anchors, so a seat can see what is in the file `
                + `without reading all of it`);
        }
    }

    return findings;
}

// 61. An ASK TEMPLATE - a fenced ```ask block: its first line the question, then one `- '<label>' - <why>` line per
// option - marks exactly one option `(Recommended)`, and offers at least two. Pilot 3's flow block measured 18 of
// ours' 40 asks with no mark: the approver took the first option, and one of those ('You run it, I'll continue
// after') ended a build half-done. The recommended option is listed FIRST, where the approver's pick lands. The three
// flow skills below carry their stops as templates in SKILL.md itself - the file every run reads - and the count is
// pinned per skill, so a rewrite that drops even one stop back to prose goes red (a new stop raises the pin). The
// AGENTS.md improve ask joined them (usage audit 2026-10-10: as prose it went out with no option marked), and its
// check-rows-only twin (audit 2026-10-11 SD04: with only check rows drafted the run ruled them itself, no ask). The
// three loops, task-implement and task-build-from-scratch joined them (audit 2026-10-14 SKF-06): auto-mode answers an
// ask only when it marks one option, and their prose stops carried no mark on four of them, so the run waited. The
// AGENTS.md create-mode write ask (audit 2026-10-14 SKC14) and task-build-from-scratch's commit ask (SKF-11) followed.
export const ASK_FLOW_TEMPLATES: Record<string, number> = {
    // +1 task-solve: the step-5 findings stop (usage audit 2026-11-03 U28: improvised, it marked 'Close now' over an in-area MATERIAL).
    // +1 task-solve: the asked-push twin (session audit 2026-11-27 N04: a push the user asked for marked Hold and waited 34 minutes).
    'task-solve': 12, 'task-solve-cross': 5, 'issue-diagnoser': 5, 'habits-adjust-agents-md': 3,
    // +1 task-implement (PF1): the foreign-start ask - a `start` that prints `!!`, another session started the task.
    'loop-architecture-quality': 10, 'loop-code-quality': 10, 'loop-test-coverage-quality': 8, 'task-implement': 11, 'task-build-from-scratch': 5,
    // capture-quality's chain (2026-10-29): one template per part state, the mode question and the description match's part pick.
    'capture-quality': 8, // R127: absent and unstamped ask apart
    // capture-awareness's router (2026-10-30): the chain's run ask and mode ask and the description match's part pick.
    'capture-awareness': 3,
    // stack audit 2026-10-20 row 13: task-solve's per-judgment ask, issue-diagnoser's 4a / 4c close, task-version-upgrade's
    // stamp-refused and hard-stop asks.
    'task-version-upgrade': 5,
    // stack audit 2026-10-20 agents #8: task-design's behaviour-change stop, task-verify-plan's keep-or-change and judgment-item asks.
    'task-design': 1, 'task-verify-plan': 2,
};
export const ASK_FLOW_SKILLS = Object.keys(ASK_FLOW_TEMPLATES);
// The init / configure walk's layer asks are templates too (2026-09-29: a walk with whole-layer verdicts only left every
// per-row change to typing). Pinned per file like the flow skills, so a layer ask dropped back to prose goes red.
export const SETUP_ASK_TEMPLATES: Record<string, number> = {
    // +1: the mobile-control ask (2026-10-13).
    // +1: the plugin settings ask (audit 2026-10-21 commands T2-12).
    // -4: the MCPs layer's browser, engine, desktop and mobile-control asks, with the layer (the no-MCP stack, 2026-10-24).
    'setup-plugin/references/walk.md': 10,
    // +1: screen B's compact-or-fresh-session ask (2026-10-14). The install phase of /alfred-code:init since setup merged
    // into it (2026-10-17).
    // +7: screen A's scope, root, profile and forge CLI asks (the GitHub CLI ask until 2026-10-23), step 2's permission mode, step 10's blockers and the
    // git-hygiene ask (audit 2026-10-21 commands T2-12). -1: the profile ask, with --space (the user's ruling of 2026-10-23).
    // -1: the forge CLI ask - the user picks their own tools (the user's report of 2026-11-10; --forge-cli stays for a hand run).
    // -1: screen B's data-root ask - the data root is always .alfred (the fixed root, 2026-11-11).
    'setup-plugin/references/init-install.md': 7,
    // a child install's scope ask and its local-scope git-hygiene ask, read only on `child=yes` (workspace layering,
    // 2026-10-26 - init-install.md is already past the Bash output cap, so a standalone install carries neither).
    'setup-plugin/references/init-child.md': 2,
    // the role ask, its own call before screen A, read beside `workspace.js role --when init` (workspace roles and
    // variables D2, 2026-10-27 - init-install.md stays at its size pin).
    'setup-plugin/references/init-role.md': 1,
    // screen B's second call - the environment rows past the first four (ALFRED_CODE_MAXIMUM_RUN_AGENTS, 2026-10-27).
    'setup-plugin/references/init-env-more.md': 1,
    // the instruction files' place, one template per `instructions:` case - read by init's step 1 and configure's step 12
    // (2026-10-21); +3: the name, one per `instructions-file:` files= case (the user's ask of 2026-10-21, after 2.9.0);
    // +1: update's rename-first name ask for a never-asked .claude/CLAUDE.md install (the user's rulings of 2026-10-22).
    // +1: the CLAUDE.local.md ask over an AGENTS.md answer, never written over unasked (review 2026-10-23, finding 5).
    'setup-plugin/references/instructions-place.md': 8,
    // the legacy-unstamped ask: update this install or install from scratch (2026-10-17).
    'setup-plugin/commands/init.md': 1,
    // +2: step 1's closing ask, one template per case (audit 2026-10-11, session 5e550055). +1: step 7's memory level,
    // its table inline (audit 2026-10-21 commands T2-04: it pointed at init's table, which configure never loads).
    // +3: step 2's areas, step 10's permission mode and step 11's pins (audit 2026-10-21 commands T2-12).
    // -1: step 12's old-seed rename ask, folded into instructions-place.md's name ask (2026-10-22).
    // -1: the memory level ask, with the memory server (the no-MCP stack, 2026-10-24).
    // +2: step 8's memory and navigation asks (spec P1 + P2, 2026-10-24).
    // +3: step 8's workspace role, one template per role (workspace roles and variables D2, 2026-10-27).
    // +1: step 8's copy of the old memory files to the new place (memory P3, 2026-11-04).
    // -2: step 8's data-root asks, the move and the keep-or-change one (the fixed root, 2026-11-11).
    // +2: step 8's agents-route ask, one template per current route (the agents route switch, 2026-11-18).
    // +1: step 8's children-included change ask (workspace child stacks, 2026-11-25).
    'setup-plugin/commands/configure.md': 16,
    // audit 2026-10-11: update's three asks plus step 6's re-spell of the project's own AGENTS.md (session 5e550051).
    // Audit 2026-10-20 C15: update.md is a router, so a gate-refused run carries none of them - the data-root and
    // instruction-file asks ride the walk (steps 1-3), the re-spell and git-hygiene asks the close (steps 6-8).
    'setup-plugin/commands/update.md': 0,
    // +1: the hand-set docs root ask (the user's answer of 2026-10-20).
    // +2: the new-items ask, one template per case (audit 2026-10-21 commands T2-12).
    // -1: the old-seed rename ask - the walk asks instructions-place.md's name templates instead (2026-10-22).
    // +2: the workspace join ask and the account's both-instruction-files ask (workspace layering, 2026-10-26).
    // The join ask became the role ask, one template over its five cases (workspace roles and variables D2, 2026-10-27).
    // -1: the data-root ask - the data root is always .alfred (the fixed root, 2026-11-11).
    'setup-plugin/references/update-walk.md': 5,
    // the rescan join (replaced 2026-11-19, see below), read only when the plan names a second project (workspace layering, 2026-10-26); the children's
    // asks became the scope ask - the children too, or only this project - one template with and one without them (2026-10-28).
    // 2026-11-19: the join ask is gone (every update joins what it finds below); a fit ask per joined child took its place, so 3.
    // 2026-11-19 (fix pass): +1, the one-item variant of the fit ask (two options, no Pick), so 4.
    // 2026-11-19: +1, the nested-install ask (remove it, or keep it), so 5.
    // +1: the re-check of children joined earlier, on the items this update added (the user's ruling of 2026-11-19).
    'setup-plugin/references/update-workspace.md': 6,
    'setup-plugin/references/update-close.md': 2,
    // +1: the one ask about the children no answer covers yet, read by every walk's include call (workspace child stacks, 2026-11-25).
    'setup-plugin/references/workspace-include.md': 1,
    // audit 2026-10-21 commands T2-12: the prune confirm and the guard-hook adoption ask; uninstall's confirm; status's
    // area pick; init's machine-install ask.
    'setup-plugin/references/update-slow-path.md': 2,
    // +1: the unedited instruction-file seed's own delete question (the user's ask of 2026-10-23).
    'setup-plugin/commands/uninstall.md': 2,
    'setup-plugin/commands/status.md': 1,
    // +2: step 4's memory and navigation asks (spec P1 + P2, 2026-10-24). +1: the account's both-instruction-files ask
    // in a joined child (workspace layering, 2026-10-26). +1: the marketplace auto-update ask, once per account (U01 of the
    // 2026-11-03 usage audit). +2: step 4's docs memory template beside the default one, and the copy ask (memory P3,
    // 2026-11-04).
    'setup-plugin/references/init-bootstrap.md': 7,
    // validate's AGENTS.md check ask, 'Leave them' recommended and first (audit 2026-10-11, session 5e550050). +2: step 2's
    // detection confirm and its dispute follow-up, which was asked in plain text (audit 2026-10-21 commands T2-08).
    // +3: the layer and environment consent rounds and the install audit's high-row ask (T2-12).
    'setup-plugin/commands/validate.md': 6,
};
// Every command file a commands folder holds: the `.md` files at its top and ONE folder down (a sub-folder is one more
// `:` segment of the typed name - `mode/scoring.md` is /alfred-code:mode:scoring), as sorted paths relative to `dir`
// with forward slashes. The manifest lists the folder, so this walk is the one list of the commands.
export function commandFiles(dir: string, fsLike: FsDirLike = fs): string[]
{
    const out: string[] = [];
    let entries: DirentLike[] = [];
    try { entries = fsLike.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
    for (const e of entries)
    {
        if (e.isFile() && e.name.endsWith('.md')) out.push(e.name);
        else if (e.isDirectory())
        {
            let inner: DirentLike[] = [];
            try { inner = fsLike.readdirSync(path.join(dir, e.name), { withFileTypes: true }); } catch { inner = []; }
            for (const f of inner) if (f.isFile() && f.name.endsWith('.md')) out.push(`${e.name}/${f.name}`);
        }
    }
    return out.sort();
}
// The setup-plugin files that carry ask templates, read from `root` (the repo, or a fixture).
export function setupAskFiles(root: string, fsLike: FsLike & FsDirLike = fs): AskFile[]
{
    const files: AskFile[] = [];
    for (const rel of Object.keys(SETUP_ASK_TEMPLATES))
    {
        const full = path.join(root, rel);
        if (fsLike.existsSync(full)) files.push({ skill: 'setup-plugin', file: rel, text: fsLike.readFileSync(full, 'utf8') });
    }
    for (const dir of ['references', 'commands'])
    {
        const d = path.join(root, 'setup-plugin', dir);
        if (!fsLike.existsSync(d)) continue;
        for (const f of dir === 'commands' ? commandFiles(d, fsLike) : fsLike.readdirSync(d))
        {
            const rel = `setup-plugin/${dir}/${f}`;
            if (f.endsWith('.md') && !files.some((x) => x.file === rel)) files.push({ skill: 'setup-plugin', file: rel, text: fsLike.readFileSync(path.join(d, f), 'utf8') });
        }
    }
    return files;
}
// A reference init reads with ONE `cat` is held at its size: init-install.md passed the Bash output cap (2026-10-27), so
// a new screen-B call went into a reference of its own, and growing this file again would cut its tail off that read.
const SETUP_SIZE_PINS = { 'setup-plugin/references/init-install.md': 30491 };
export function lintSetupAskPresence(files: AskFile[]): string[]
{
    const findings: string[] = [];
    for (const [rel, max] of Object.entries(SETUP_SIZE_PINS))
    {
        const f = files.find((x) => x.file === rel);
        const bytes = f ? Buffer.byteLength(f.text, 'utf8') : 0;
        if (bytes > max) findings.push(`${rel.split('/').pop()} is ${bytes} bytes, past its pin of ${max} - init reads it in one cat; trim it, or move the new part into a reference of its own`);
    }
    for (const [rel, pinned] of Object.entries(SETUP_ASK_TEMPLATES))
    {
        const f = files.find((x) => x.file === rel);
        const n = f ? [...f.text.matchAll(/^[ \t]*```ask[ \t]*$/gm)].length : 0;
        if (n !== pinned) findings.push(`${rel}: carries ${n} \`ask\` template(s), pinned at ${pinned} - `
            + (n < pinned ? 'a layer ask went back to prose (check 61)' : 'a new ask raises the pin in SETUP_ASK_TEMPLATES (check 61)'));
    }
    return findings;
}
// A label is the text between `- '` and the LAST quote before ` - `, so an apostrophe inside it ('Hold - don't commit')
// stays in the label; an option with no why ends at its closing quote.
const askLabel = (line: string): string => { const m = line.match(/^- '(.*)' - /) || line.match(/^- '(.*)'\s*$/); return m ? (m[1] ?? '') : ''; };
// An option that tells the user to TYPE INTO OTHER returns only its label, so the text never arrives - the stop contract
// denies such an ask on its first send (guard-stop-contract-command.mts OTHER_RE). The templates taught exactly that ('say what
// changes in Other', 14 lines in 10 skills) and every flow run paid one denied round trip (audit 2026-10-20 C01). The
// regex is READ from the hook's own line, never copied, so the two cannot drift; null when the line is gone.
const STOP_HOOK = path.join(import.meta.dirname, '..', 'stack', 'hooks', 'guard-stop-contract-command.mts');
export function hookOtherRe(file = STOP_HOOK, fsLike: FsLike = fs): RegExp | null
{
    try
    {
        const m = /^const OTHER_RE = \/(.+)\/([a-z]*);\s*$/m.exec(fsLike.readFileSync(file, 'utf8'));
        return m ? new RegExp((m[1] ?? ''), m[2]) : null;
    }
    catch { return null; }
}
export function lintAskTemplates(files: AskFile[], otherRe: RegExp | null = hookOtherRe()): string[]
{
    const findings: string[] = [];
    if (!otherRe) findings.push(`stack/hooks/guard-stop-contract-command.mts: no one-line \`const OTHER_RE = /.../;\` for check 61 to read - the ask templates' type-into-Other check cannot run`);
    for (const { file, text } of files)
    {
        // A template may sit indented inside a numbered step; its lines are read without that indent.
        for (const m of String(text).matchAll(/^[ \t]*```ask[ \t]*\n([\s\S]*?)^[ \t]*```/gm))
        {
            const lines = (m[1] ?? '').split('\n').map((l) => l.trim()).filter(Boolean);
            const question = lines[0] || '';
            const options = lines.filter((l) => /^- '/.test(l));
            const where = `${file}: the ask '${question.slice(0, 60)}'`;
            if (!question || /^- '/.test(question)) findings.push(`${where} opens with no question line - the first line is the question`);
            if (options.length < 2) findings.push(`${where} has fewer than two options - an ask with one option is a statement`);
            const marks = options.map((l, i) => (/\(Recommended\)$/.test(askLabel(l)) ? i : -1)).filter((i) => i >= 0);
            if (marks.length === 0) findings.push(`${where} has no option marked '(Recommended)' - mark exactly one, the move this stop's rule recommends`);
            else if (marks.length > 1) findings.push(`${where} has ${marks.length} options marked '(Recommended)' - exactly one carries the mark`);
            else if (marks[0] !== 0) findings.push(`${where}: the '(Recommended)' option is listed ${(marks[0] ?? 0) + 1}${['st', 'nd', 'rd'][marks[0] ?? 0] || 'th'} - list it first, where the approver's pick lands`);
            // the hook reads `${label} ${description}`; the template line carries both
            for (const l of otherRe ? options : [])
            {
                const label = askLabel(l);
                const why = l.slice(`- '${label}'`.length).replace(/^\s*-\s*/, '');
                if (otherRe?.test(`${label} ${why}`)) findings.push(`${where}: the option '${label}' tells the user to type into Other - a picked option returns only its label, so the stop contract denies the ask (guard-stop-contract-command.mts OTHER_RE); make it a label-only pick and ask for the detail in plain text after it`);
            }
        }
    }
    return findings;
}
// `texts` maps each flow skill to its SKILL.md text (undefined when the file is missing).
export function lintFlowAskPresence(texts: Record<string, string | undefined>): string[]
{
    const findings: string[] = [];
    for (const [d, pinned] of Object.entries(ASK_FLOW_TEMPLATES))
    {
        const n = [...String(texts[d] || '').matchAll(/^[ \t]*```ask[ \t]*$/gm)].length;
        if (n !== pinned) findings.push(`stack/skills/${d}/SKILL.md: carries ${n} \`ask\` template(s), pinned at ${pinned} - `
            + (n < pinned ? 'a stop went back to prose (check 61)' : 'a new stop raises the pin in ASK_FLOW_TEMPLATES (check 61)'));
    }
    return findings;
}

// 42. A plugin manifest that ENUMERATES a component directory owns two lists that must say the same
// thing. Claude Code loads exactly what the array names, so a file added to `commands/` and not to
// the array ships DEAD - it is in the package, downloaded by every install, and invisible to the
// user - while an array row whose file is gone fails the plugin's load. Neither is visible from
// either list alone, and the package has no test that would notice. A field the manifest leaves out
// is the default directory scan and has nothing to reconcile, so it is skipped rather than flagged.
// COMMANDS are the exception (2026-11-12): the manifest lists the FOLDER, which Claude Code scans a sub-folder deep,
// so no list can fall behind - and a listed file would drop its folder segment from the typed name.
export function lintPluginComponents(manifest: Record<string, unknown>, listings: Record<string, string[]>): string[]
{
    const findings: string[] = [];
    const norm = (v: unknown): string => String(v).replace(/^\.\//, '').replace(/\\/g, '/');
    for (const [field, actual] of Object.entries(listings))
    {
        const listed = manifest[field];
        if (!Array.isArray(listed)) continue;
        if (field === 'commands')
        {
            if (listed.length !== 1 || norm(listed[0]) !== 'commands/')
                findings.push("setup-plugin/.claude-plugin/plugin.json `commands` lists files, not the folder - it must be exactly ['./commands/'], so every command file ships and a sub-folder stays a segment of its name");
            continue;
        }
        const declared = new Set(listed.map(norm));
        const onDisk = new Set(actual.map(f => `${field}/${f}`));
        for (const d of [...declared].sort())
        {
            if (!onDisk.has(d)) findings.push(`setup-plugin/.claude-plugin/plugin.json \`${field}\` names '${d}', which is not on disk - the plugin fails to load`);
        }

        for (const a of [...onDisk].sort())
        {
            if (!declared.has(a)) findings.push(`setup-plugin/${a} is not in plugin.json's \`${field}\` array - an enumerated field is the WHOLE list, so this file ships dead in every install`);
        }
    }

    return findings;
}

// Check 19: every disable-model-invocation skill carries the "manual" row flag and every user-invocable: false
// skill the "model-only" one (2.1.6 M128 part 3), and no row claims a state its SKILL.md does not set.
export function lintInvocationFlags(skills: { manual: Set<string>; modelOnly: Set<string> }, html: Pick<HtmlRows, 'houseManual' | 'houseModelOnly'>): string[]
{
    const out: string[] = [];
    const pairs: [string, Set<string>, Set<string>, string][] = [
        ['manual', skills.manual, html.houseManual, 'disable-model-invocation'],
        ['model-only', skills.modelOnly, html.houseModelOnly, 'user-invocable: false'],
    ];
    for (const [word, set, rows, field] of pairs)
    {
        for (const name of set) if (!rows.has(name)) out.push(`alfred-code.html house row for '${name}' misses the "${word}" invocation flag (its SKILL.md sets ${field})`);
        for (const name of rows) if (!set.has(name)) out.push(`alfred-code.html marks '${name}' ${word} but its SKILL.md does not set ${field}`);
    }
    return out;
}

// Extract the stack HTML's view of the inventory: house skill names,
// third-party repo skill names, plugin names (from plugin-URL skill rows and
// "/plugin install X@" install cells), and MCP server names.
function parseStackHtml(): HtmlRows
{
    const html = fs.readFileSync(STACK_HTML, 'utf8');
    const houseBlock = ((html.split('const house = {')[1] ?? '').split('};')[0] ?? '');
    const house = new Set([...houseBlock.matchAll(/\["([a-z0-9-]+)","/g)].map(m => m[1] ?? ''));
    const houseManual = new Set([...houseBlock.matchAll(/\["([a-z0-9-]+)",[^\n]*"manual"\]/g)].map(m => m[1] ?? ''));
    const houseModelOnly = new Set([...houseBlock.matchAll(/\["([a-z0-9-]+)",[^\n]*"model-only"\]/g)].map(m => m[1] ?? ''));

    const repoBlock = ((html.split('const repository = [')[1] ?? '').split('\n];')[0] ?? '');
    const repoSkills = new Set<string>();
    const plugins = new Set<string>();
    for (const m of repoBlock.matchAll(/\["([a-zA-Z0-9:_-]+)","[^"]*","([^"]+)"/g))
    {
        if (PLUGIN_MARKETPLACE_URLS.has((m[2] ?? '')))
        {
            plugins.add(((m[1] ?? '').split(':')[0] ?? ''));
        }
        else
        {
            repoSkills.add((m[1] ?? ''));
        }
    }

    const otherBlock = ((html.split('const otherTools = [')[1] ?? '').split('\n];')[0] ?? '');
    const mcps = new Set<string>();
    for (const m of otherBlock.matchAll(/\["([a-z0-9-]+)", "([^"]+)", "[^"]*", "([^"]*)"/g))
    {
        if ((m[2] ?? '').startsWith('MCP server'))
        {
            mcps.add((m[1] ?? ''));
        }

        const install = (m[3] ?? '').match(/\/plugin install ([a-z0-9-]+)@/);
        if (install)
        {
            plugins.add((install[1] ?? ''));
        }
    }

    const hooksBlock = ((html.split('const hooks = [')[1] ?? '').split('\n];')[0] ?? '');
    const hooks = new Set([...hooksBlock.matchAll(/\["([a-z0-9-]+)"/g)].map(m => m[1] ?? ''));

    return { house, houseManual, houseModelOnly, repoSkills, plugins, mcps, hooks };
}

// Every manifest in `manifests` ({label -> Set}) must hold the same entries as
// the reference (the first). Flags both-direction diffs against the reference,
// which transitively proves all four agree.
function assertSameSet(what: string, manifests: Record<string, Set<string>>): void
{
    const labels = Object.keys(manifests);
    const refLabel = labels[0] ?? '';
    const refSet = manifests[refLabel] ?? new Set<string>();
    for (const label of labels.slice(1))
    {
        const set = manifests[label] ?? new Set<string>();
        for (const name of refSet)
        {
            if (!set.has(name))
            {
                flag(`${what} '${name}' is in ${refLabel} but not ${label}`);
            }
        }

        for (const name of set)
        {
            if (!refSet.has(name))
            {
                flag(`${what} '${name}' is in ${label} but not ${refLabel}`);
            }
        }
    }
}

function main(): void
{
    const dirs = localSkillDirs();

    // The one Node-side source is meta/stack-manifest.json.
    const raw = readStackManifest();
    const primary = manifestSkillMap(raw.skills);   // canonical SKILLS view
    // The manifest's SKILLS rows name this repo's own skills by its GitHub slug.
    const HOUSE_REPO = BRAND.slug;

    // 1. Every skill dir has a SKILL.md whose YAML frontmatter loads cleanly,
    //    names the skill after its directory, and carries a non-empty description.
    //    Also collects the manual-only set (disable-model-invocation) and the model-only set
    //    (user-invocable: false) for check 19.
    const manualSkills = new Set<string>();
    const modelOnlySkills = new Set<string>();
    for (const dir of dirs)
    {
        const skillFile = path.join(SKILLS_DIR, dir, 'SKILL.md');
        if (!fs.existsSync(skillFile))
        {
            flag(`skills/${dir}/ has no SKILL.md`);
            continue;
        }

        const fm = fs.readFileSync(skillFile, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (!fm)
        {
            flag(`skills/${dir}/SKILL.md has no YAML frontmatter block`);
            continue;
        }

        let meta: unknown;
        try
        {
            meta = yaml.load(fm[1] ?? '');
        }
        catch (err)
        {
            flag(`skills/${dir}/SKILL.md frontmatter is not valid YAML: ${yamlFailure(err)}`);
            continue;
        }

        if (!isObject(meta) || Array.isArray(meta))
        {
            flag(`skills/${dir}/SKILL.md frontmatter did not parse to a mapping`);
            continue;
        }

        if (meta.name !== dir)
        {
            flag(`skills/${dir}/SKILL.md frontmatter name is '${meta.name}', expected '${dir}'`);
        }

        if (typeof meta.description !== 'string' || meta.description.trim() === '')
        {
            flag(`skills/${dir}/SKILL.md frontmatter has no non-empty 'description'`);
        }

        if (meta['disable-model-invocation'] === true)
        {
            manualSkills.add(dir);
        }

        if (meta['user-invocable'] === false)
        {
            modelOnlySkills.add(dir);
        }
    }

    // 2. Every local skill is registered (uncommented) in the manifests. (The README no
    //    longer carries a skills list - the HTML inventory is the browsable catalog and
    //    its own checks below keep it in sync; the README keeps only the headline counts.)
    for (const dir of dirs)
    {
        if (!primary.active.has(dir))
        {
            flag(`skills/${dir} is not registered in the installer SKILLS block`);
        }
    }

    // 3. Every active envoydev manifest entry has a local directory.
    for (const [skill, repo] of primary.active)
    {
        if (repo === HOUSE_REPO && !dirs.includes(skill))
        {
            flag(`SKILLS registers ${HOUSE_REPO}|${skill} but skills/${skill}/ does not exist`);
        }
    }

    // 4/4b/5 retired: those checked the two frozen twins agreed with each other (same active set,
    // same order) and that the ps1 twin's own inventory comment matched its count. Phase 7b (R33)
    // deleted both twins - meta/stack-manifest.json is the only copy of the SKILLS list left, so
    // there is nothing left to diverge from.

    // 6. Every backticked hyphenated token in skill files resolves to a known
    //    skill (any manifest entry, active or commented, or a local dir) or the
    //    explicit non-skill allowlist. The regex now also accepts a leading
    //    uppercase letter and PascalCase/UPPER segments, so a real skill like
    //    `OpenTelemetry-NET-Instrumentation` is validated instead of skipped.
    //    Capitalized tokens unrelated to any skill (HTTP headers like
    //    `Content-Type`, ticket IDs like `PROJ7-4521`) are left alone; a
    //    capitalized token is only flagged when it case-insensitively COLLIDES
    //    with a known skill but the exact casing is wrong (a real reference typo).
    const known = new Set(dirs);
    for (const k of primary.active.keys()) known.add(k);
    for (const k of primary.commented.keys()) known.add(k);
    // A catalog MCP server is a known name too: the locked three carry the `alfred-` prefix since 2.2.0, so a body's
    // backticked `alfred-documentation` names the server, never a missing skill.
    for (const row of readStackManifest().mcps || []) if (row && row.name) known.add(row.name);
    const knownLower = new Map([...known].map(k => [k.toLowerCase(), k]));
    const matchedNonSkill = new Set<string>();   // for check 11 (dead-allowlist reverse check)
    for (const dir of dirs)
    {
        const files = [path.join(SKILLS_DIR, dir, 'SKILL.md')];
        const refsDir = path.join(SKILLS_DIR, dir, 'references');
        if (fs.existsSync(refsDir))
        {
            files.push(...fs.readdirSync(refsDir).filter(f => f.endsWith('.md')).map(f => path.join(refsDir, f)));
        }

        for (const file of files)
        {
            if (!fs.existsSync(file))
            {
                continue;
            }

            const text = fs.readFileSync(file, 'utf8');
            for (const m of text.matchAll(/`([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+)`/g))
            {
                const token = (m[1] ?? '');
                if (NON_SKILL_TOKENS.has(token))
                {
                    matchedNonSkill.add(token);
                    continue;
                }

                if (known.has(token))
                {
                    continue;   // exact match - a real skill reference, incl. PascalCase names
                }

                // Not an exact known skill. A lowercase token that is not known
                // is a typo/rename-rot. A capitalized token is only a finding
                // when it collides case-insensitively with a real skill (a
                // casing typo); otherwise it is an unrelated identifier/header.
                const collision = knownLower.get(token.toLowerCase());
                if (token === token.toLowerCase())
                {
                    flag(`${path.relative(ROOT, file)} references \`${token}\` - not a known skill (typo? add to NON_SKILL_TOKENS if intentional)`);
                }
                else if (collision)
                {
                    flag(`${path.relative(ROOT, file)} references \`${token}\` - wrong casing for skill '${collision}'`);
                }
            }
        }
    }


    // 8-10. The agent scripts are the source of truth for EVERYTHING in use: skills, plugins, and
    // MCPs. The stack HTML must agree with meta/stack-manifest.json.
    const html = parseStackHtml();
    const pluginsManifest = manifestFlatSet(raw.plugins, (r) => (r.id.split('@')[0] ?? ''));
    const mcpsManifest = manifestFlatSet(raw.mcps, (r) => r.name);

    // 18. Backticked skill names in the base template + claude rules must
    //     resolve too, or a renamed skill rots silently there (the gap check 6
    //     left open). Unlike a skill file, a template/rule legitimately names
    //     plugins (`csharp-lsp`, `claude-hud`), MCPs (`playwright`,
    //     `serena`), subagents (`ng-build-error-resolver`), and the
    //     superpowers workflow skills - so resolve against the full registration
    //     surface (skills + plugins + MCPs + agent names) plus NON_SKILL_TOKENS,
    //     and only flag a token that matches NONE of them. The same case-collision
    //     rule as check 6: a capitalized token is a finding only when it
    //     case-insensitively collides with a known skill (a casing typo).
    const resolvable = new Set(known);   // all skills (dirs + every manifest selector)
    for (const s of [...pluginsManifest.active, ...pluginsManifest.commented]) resolvable.add(s);
    for (const s of [...mcpsManifest.active, ...mcpsManifest.commented]) resolvable.add(s);
    if (fs.existsSync(AGENTS_DIR))
    {
        for (const f of fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md'))) resolvable.add(f.replace(/\.md$/, ''));
    }

    const resolvableLower = new Map([...resolvable].map(k => [k.toLowerCase(), k]));
    const templateFiles = [AGENTS_TEMPLATE];
    if (fs.existsSync(CLAUDE_RULES_DIR))
    {
        templateFiles.push(...fs.readdirSync(CLAUDE_RULES_DIR).filter(f => f.endsWith('.md')).map(f => path.join(CLAUDE_RULES_DIR, f)));
    }

    for (const file of templateFiles.filter(fs.existsSync))
    {
        const text = fs.readFileSync(file, 'utf8');
        for (const m of text.matchAll(/`([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+)`/g))
        {
            const token = (m[1] ?? '');
            if (NON_SKILL_TOKENS.has(token))
            {
                matchedNonSkill.add(token);
                continue;
            }

            if (resolvable.has(token))
            {
                continue;
            }

            const collision = resolvableLower.get(token.toLowerCase());
            if (token === token.toLowerCase())
            {
                flag(`${path.relative(ROOT, file)} references \`${token}\` - not a known skill/plugin/MCP/agent (typo? add to NON_SKILL_TOKENS if intentional)`);
            }
            else if (collision)
            {
                flag(`${path.relative(ROOT, file)} references \`${token}\` - wrong casing for '${collision}'`);
            }
        }
    }

    // 8. HTML skills vs manifests (house section vs dirs; repo rows vs third-party inventory).
    for (const name of html.house)
    {
        if (!dirs.includes(name))
        {
            flag(`HTML house row '${name}' has no skills/${name}/ directory`);
        }
    }

    for (const dir of dirs)
    {
        if (!html.house.has(dir))
        {
            flag(`skills/${dir} is missing from the HTML house section`);
        }
    }

    const thirdPartyActive = new Set([...primary.active.keys()].filter(s => primary.active.get(s) !== HOUSE_REPO));
    const inventory = new Set([...thirdPartyActive, ...primary.commented.keys()]);
    for (const name of thirdPartyActive)
    {
        if (!html.repoSkills.has(name))
        {
            flag(`manifest skill '${name}' is missing from the HTML repository section`);
        }
    }

    for (const name of html.repoSkills)
    {
        if (!inventory.has(name))
        {
            flag(`HTML repository row '${name}' is not in the installer manifests (active or commented)`);
        }
    }

    // 9. Plugins: every active plugin appears in the HTML (and vice versa). Twin-vs-twin parity
    //    retired with the twins (Phase 7b, R33) - one manifest, nothing left to compare it against.
    for (const name of pluginsManifest.active)
    {
        if (!html.plugins.has(name))
        {
            flag(`active plugin '${name}' is missing from the HTML inventory`);
        }
    }

    for (const name of html.plugins)
    {
        if (!pluginsManifest.active.has(name) && !pluginsManifest.commented.has(name))
        {
            flag(`HTML references plugin '${name}' which is not in the installer PLUGINS block (active or commented)`);
        }
    }

    // 10. MCPs: the HTML MCP rows equal the manifest set exactly.
    for (const name of mcpsManifest.active)
    {
        if (!html.mcps.has(name))
        {
            flag(`active MCP '${name}' is missing from the HTML inventory`);
        }
    }

    for (const name of html.mcps)
    {
        if (!mcpsManifest.active.has(name) && !mcpsManifest.commented.has(name))
        {
            flag(`HTML lists MCP '${name}' which is not in the installer MCPS block (active or commented)`);
        }
    }

    // 11. Reverse allowlist check: every NON_SKILL_TOKENS entry must actually
    //     appear as a backtick in some scanned surface - a skill file (check 6)
    //     or the base template / a claude rule (check 18), both of which
    //     record matches. A never-matched entry is dead config (e.g. a `dev-log` left
    //     behind after the trigger word stopped being backticked) - prune it.
    for (const token of NON_SKILL_TOKENS)
    {
        if (!matchedNonSkill.has(token))
        {
            flag(`NON_SKILL_TOKENS lists '${token}' but no skill file / template / rule backticks it - dead allowlist entry, remove it`);
        }
    }

    // 12. The active manifest set sizes (and the installer's HOOKS/AGENTS/RULES
    //     arrays) are the single source of truth; the headline counts in the
    //     claude README must equal them so the prose cannot silently drift.
    //     The README spells the count two ways: a table cell ('| 67 |') and an
    //     inline '(67)'. Hook / agent / rule counts come from the installer
    //     array sizes; the Rules count is validated against CLAUDE_RULES.
    const skillCount = primary.active.size;
    const pluginCount = pluginsManifest.active.size;
    // Count unique hook FILES, not matcher entries - one hook wired on two tools
    // (guard-read-whole-file on Read + Bash) is still one hook.
    const claudeHookCount = new Set(manifestFileList(raw.hooks)).size;
    const claudeAgentCount = manifestFileList(raw.agents).length;
    const claudeRuleCount = manifestFileList(raw.rules).length;

    // 12b. Stack hooks in alfred-code.html: the 'Stack hooks' section rows and the
    //      c-hooks count must match the manifest's `hooks` list (names stripped of
    //      their .js, both directions; count tied to the array size - same rigor as
    //      the README hook count above).
    const installerHooks = new Set(manifestFileList(raw.hooks).map((f) => f.replace(/\.js$/, '')));
    for (const name of installerHooks)
    {
        if (!html.hooks.has(name))
        {
            flag(`active hook '${name}' is missing from the alfred-code.html Stack hooks section`);
        }
    }

    for (const name of html.hooks)
    {
        if (!installerHooks.has(name))
        {
            flag(`alfred-code.html Stack hooks row '${name}' is not in the installer HOOKS block`);
        }
    }

    const htmlHookCount = (fs.readFileSync(STACK_HTML, 'utf8').match(/id="c-hooks">(\d+)</) || [])[1];
    if (htmlHookCount == null)
    {
        flag('alfred-code.html: no c-hooks count element found to verify against the HOOKS array');
    }
    else if (Number(htmlHookCount) !== claudeHookCount)
    {
        flag(`alfred-code.html: c-hooks count is ${htmlHookCount} but the installer holds ${claudeHookCount} hooks`);
    }

    const readmeCount = (file: string, label: string, rowLabel: string): number | null =>
    {
        const text = fs.readFileSync(file, 'utf8');
        // '| **Skills** | 67 |' (table cell) or '| **Skills** (67) |' (inline).
        const m = text.match(new RegExp(`\\*\\*${rowLabel}[^*]*\\*\\*\\s*(?:\\((\\d+)\\)|\\|\\s*(\\d+))`));
        if (!m)
        {
            flag(`${label}: no headline '${rowLabel}' count found to verify against the manifests`);
            return null;
        }

        return Number(m[1] ?? m[2]);
    };

    const headlineCounts: [string, number][] = [
        ['Skills', skillCount],
        ['Plugins', pluginCount],
        ['Hooks', claudeHookCount],
        ['Agents', claudeAgentCount],
        ['Rules', claudeRuleCount],
    ];
    for (const [rowLabel, expected] of headlineCounts)
    {
        const got = readmeCount(README, 'README.md', rowLabel);
        if (got !== null && got !== expected)
        {
            flag(`README.md: headline ${rowLabel} count is ${got} but the installer holds ${expected}`);
        }
    }

    // 12b. The on-disk agents/*.md set must equal the agents the manifest carries. A drift means a
    //      committed subagent never installs, or the seed fetches an agent that no longer exists.
    const agentManifest = new Set(manifestFileList(raw.agents));
    const agentDiskSet = fs.existsSync(AGENTS_DIR)
        ? new Set(fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')))
        : new Set<string>();
    assertSameSet('agent file', { 'agents/': agentDiskSet, 'stack-manifest.json agents': agentManifest });

    // 12d. Same parity for the CLAUDE rules: the on-disk rules/*.md set must equal the manifest's
    //      `rules` list. A drift means a committed rule never installs, or the seed fetches a rule
    //      that no longer exists.
    const ruleManifest = new Set(manifestFileList(raw.rules));
    assertSameSet('rule file', {
        'rules/': new Set(fs.existsSync(CLAUDE_RULES_DIR) ? fs.readdirSync(CLAUDE_RULES_DIR).filter(f => f.endsWith('.md')) : []),
        'stack-manifest.json rules': ruleManifest,
    });

    // 13. The Claude subagents reference house skills by backticked name (e.g.
    //     `csharp`, `dotnet-testing`). Each backticked hyphenated token must
    //     resolve to a local skill dir or a manifest selector. Tool names
    //     (`Edit`, `Read`) and code identifiers (`fakeAsync`, `setTimeout`) are
    //     single words, not hyphenated, so they are not scanned here.
    if (fs.existsSync(AGENTS_DIR))
    {
        for (const agentFile of fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')))
        {
            const text = fs.readFileSync(path.join(AGENTS_DIR, agentFile), 'utf8');
            for (const m of text.matchAll(/`([a-z][a-z0-9]*(?:-[a-z0-9]+)+)`/g))
            {
                const token = (m[1] ?? '');
                if (!known.has(token) && !NON_SKILL_TOKENS.has(token))
                {
                    flag(`agents/${agentFile} references skill \`${token}\` - not a local skill dir or a manifest selector`);
                }
            }
        }
    }

    // 13b. Preload claims must match the frontmatter skills: block (see
    //      lintPreloadClaims for the measured regression this guards).
    if (fs.existsSync(AGENTS_DIR))
    {
        const skillDirSet = new Set(dirs);
        for (const agentFile of fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')))
        {
            const text = fs.readFileSync(path.join(AGENTS_DIR, agentFile), 'utf8');
            for (const finding of lintPreloadClaims(agentFile, text, skillDirSet))
            {
                flag(finding);
            }
        }
    }

    // 14. House dotnet-* skills are original work, not vendored copies. Guard
    //     against the CONTRADICTORY 'Vendored from <kit>' inventory label
    //     reappearing on a dotnet-* SKILL.md (or its references) or the stack
    //     HTML in a dotnet-* context. Scoped to the false 'vendored from' label
    //     only - an honest 'Adapted from' / third-party notice is NOT blocked, so
    //     a future genuinely-incorporated skill can still carry its MIT credit.
    //     (The ponytail row's vendoring note is unrelated and lives on a
    //     non-dotnet row, so scope the HTML scan to dotnet-* lines.)
    const provenance = /\bvendored from\b/i;
    for (const dir of dirs.filter(d => d.startsWith('dotnet')))
    {
        const files = [path.join(SKILLS_DIR, dir, 'SKILL.md')];
        const refsDir = path.join(SKILLS_DIR, dir, 'references');
        if (fs.existsSync(refsDir))
        {
            files.push(...fs.readdirSync(refsDir).filter(f => f.endsWith('.md')).map(f => path.join(refsDir, f)));
        }

        for (const file of files.filter(fs.existsSync))
        {
            if (provenance.test(fs.readFileSync(file, 'utf8')))
            {
                flag(`${path.relative(ROOT, file)} contains a 'Vendored from' label - house dotnet-* skills are original work, drop the provenance note`);
            }
        }
    }

    for (const line of fs.readFileSync(STACK_HTML, 'utf8').split('\n'))
    {
        if (/dotnet-/.test(line) && provenance.test(line))
        {
            flag(`alfred-code.html has a dotnet-* line with a 'Vendored from' label - house dotnet-* skills are original work`);
        }
    }

    // 15. A description over 1,000 chars FAILS the build - skills and agents alike. Every
    //     description is loaded into every session before a single message (check 33 sums them),
    //     so past that bar the routing prose is paid for on every turn of every install. This was a
    //     warning at 1,100: nine descriptions sat between 1,004 and 1,146 and it fired on none of
    //     them. It is the backstop now: 15b caps an agent at 300 and 15c a skill at 160 (2.1.2 moved
    //     the Companions, version floors and negative scope into each skill's '## When to use').
    const DESC_LIMIT = 1000;
    const descriptionFiles: [string, string][] = [
        ...dirs.map((dir): [string, string] => [`skills/${dir}/SKILL.md`, path.join(SKILLS_DIR, dir, 'SKILL.md')]),
        ...fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')).sort().map((f): [string, string] => [`agents/${f}`, path.join(AGENTS_DIR, f)]),
    ];
    for (const [label, file] of descriptionFiles)
    {
        if (!fs.existsSync(file))
        {
            continue;
        }

        const source = fs.readFileSync(file, 'utf8');
        const fm = source.match(/^---\r?\n([\s\S]*?)\r?\n---/);
        if (!fm)
        {
            continue;
        }

        let meta: unknown;
        try
        {
            meta = yaml.load(fm[1] ?? '');
        }
        catch
        {
            continue;   // checks 1 and 18 already flagged the YAML failure
        }

        const description = isObject(meta) ? meta['description'] : undefined;
        const whenToUse = isObject(meta) ? meta['when_to_use'] : undefined;
        if (typeof description === 'string' && description.length > DESC_LIMIT)
        {
            flag(`${label} description is ${description.length} chars (> ${DESC_LIMIT}) - trim it; every description is always-on context in every install`);
        }
        if (label.startsWith('agents/')) for (const finding of [...lintAgentDescription(label, description), ...lintAgentShape(label, description, source.slice(fm[0].length)), ...lintAgentTurnCap(label, meta, source.slice(fm[0].length))]) flag(finding);
        if (label.startsWith('skills/')) for (const finding of lintSkillDescription(label, description, whenToUse)) flag(finding);
    }

    // 16. An agent told to invoke the Skill tool must carry 'Skill' in its tools:
    //     allowlist - otherwise it deadlocks on the very convention gate the
    //     instruction exists to satisfy (the exact regression this guards against).
    if (fs.existsSync(AGENTS_DIR))
    {
        for (const agentFile of fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')))
        {
            const text = fs.readFileSync(path.join(AGENTS_DIR, agentFile), 'utf8');
            const toolsLine = text.match(/^tools:\s*(.+)$/m);
            const tools = toolsLine ? (toolsLine[1] ?? '').split(',').map(t => t.trim()) : [];
            if (/invoke the Skill tool/i.test(text) && !tools.includes('Skill'))
            {
                flag(`agents/${agentFile} tells the agent to invoke the Skill tool but 'Skill' is not in its tools: allowlist - it would deadlock on the convention gate`);
            }

            // 40. ... and every name in that allowlist resolves to a real tool.
            for (const finding of lintAgentTools(`agents/${agentFile}`, text)) flag(finding);

            // 43. ... and no allowlist names an MCP server, and a seat running the handoff bus holds Bash.
            for (const finding of lintAgentServerFree(`agents/${agentFile}`, text)) flag(finding);
        }
    }

    // 18. rules/*.md and agents/*.md frontmatter must be strict
    //     YAML - the same failure mode check 1 guards for skills: an unquoted
    //     scalar containing ': ' breaks GitHub rendering AND any strict
    //     frontmatter parser. Rules need a non-empty description (pathless
    //     baseline) or a paths string array (path-scoped). Agents need
    //     name (= filename) plus the house keys: description, model, effort, tools.
    let rulesChecked = 0;
    let agentsChecked = 0;
    for (const target of [
        { dir: path.join(ROOT, 'stack', 'rules'), kind: 'rule' },
        { dir: path.join(ROOT, 'stack', 'agents'), kind: 'agent' },
    ])
    {
        for (const file of fs.readdirSync(target.dir).filter(f => f.endsWith('.md')).sort())
        {
            const rel = `${target.kind === 'rule' ? 'rules' : 'agents'}/${file}`;
            if (target.kind === 'rule') rulesChecked++; else agentsChecked++;
            const fm = fs.readFileSync(path.join(target.dir, file), 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
            if (!fm)
            {
                flag(`${rel} has no YAML frontmatter block`);
                continue;
            }

            let meta: unknown;
            try
            {
                meta = yaml.load(fm[1] ?? '');
            }
            catch (err)
            {
                flag(`${rel} frontmatter is not valid YAML: ${yamlFailure(err)}`);
                continue;
            }

            if (!isObject(meta) || Array.isArray(meta))
            {
                flag(`${rel} frontmatter did not parse to a mapping`);
                continue;
            }

            if (target.kind === 'rule')
            {
                const hasDesc = typeof meta.description === 'string' && meta.description.trim() !== '';
                const hasPaths = Array.isArray(meta.paths) && meta.paths.length > 0 && meta.paths.every((p: unknown) => typeof p === 'string');
                if (!hasDesc && !hasPaths)
                {
                    flag(`${rel} frontmatter needs a non-empty 'description' (pathless) or a 'paths' string array (path-scoped)`);
                }
            }
            else
            {
                const expected = file.replace(/\.md$/, '');
                if (meta.name !== expected)
                {
                    flag(`${rel} frontmatter name is '${meta.name}', expected '${expected}'`);
                }

                for (const key of ['description', 'model', 'effort', 'tools'])
                {
                    if (typeof meta[key] !== 'string' || meta[key].trim() === '')
                    {
                        flag(`${rel} frontmatter has no non-empty '${key}'`);
                    }
                }
            }
        }
    }

    // 19. The HTML house-skills invocation column must match frontmatter (lintInvocationFlags).
    for (const msg of lintInvocationFlags({ manual: manualSkills, modelOnly: modelOnlySkills }, html))
    {
        flag(msg);
    }

    // 20. The committed dependency graph (meta/stack-graph.json) must match a
    //     fresh build from the current skills/agents/rules/manifests. Lazy-require
    //     avoids a load-time cycle (stack-graph.mts requires this module back).
    const stackGraph = require('./stack-graph.mts') as typeof import('./stack-graph.mts');
    if (stackGraph.readCommitted() !== stackGraph.serialize(stackGraph.buildStackGraph()))
    {
        flag('stack-graph: meta/stack-graph.json is stale - run `node scripts/stack-graph.mts --write` and commit it');
    }

    // 21. ONE version everywhere: setup-plugin's plugin.json (the release workflow tags each
    //     release v<version> from it) and the root plugin.json the catalog serves from main
    //     must agree, so a release never ships a manifest naming another version.
    const pluginManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'setup-plugin', '.claude-plugin', 'plugin.json'), 'utf8'));
    let rootManifestVersion;
    try { rootManifestVersion = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin', 'plugin.json'), 'utf8')).version; }
    catch { rootManifestVersion = undefined; }
    if (!pluginManifest.version)
    {
        flag('setup-plugin/.claude-plugin/plugin.json has no version - the release workflow tags each release from it');
    }
    else if (pluginManifest.version !== rootManifestVersion)
    {
        flag(`version drift: setup-plugin plugin.json '${pluginManifest.version}' vs .claude-plugin/plugin.json '${rootManifestVersion}' - run \`npm run plugin-manifest\`; the plugin and the release must carry ONE version`);
    }

    //     package.json carries the same version: it is the repo's own metadata, and a
    //     third number would read as a release nobody cut.
    const repoPackage = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    if (pluginManifest.version && repoPackage.version !== pluginManifest.version)
    {
        flag(`version drift: package.json '${repoPackage.version}' vs setup-plugin plugin.json '${pluginManifest.version}' - package.json carries the plugin's version`);
    }

    // 42. What the manifest ENUMERATES must equal what is on disk - see lintPluginComponents.
    const pluginComponentDirs: Record<string, string[]> = {};
    for (const field of ['commands', 'agents', 'hooks'])
    {
        const dir = path.join(ROOT, 'setup-plugin', field);
        if (fs.existsSync(dir)) pluginComponentDirs[field] = field === 'commands' ? commandFiles(dir) : fs.readdirSync(dir).filter(f => f.endsWith('.md')).sort();
    }

    for (const finding of lintPluginComponents(pluginManifest, pluginComponentDirs)) flag(finding);

    // 22. The evidence catalog names only real artifacts, and every regex signal
    //     carries a display label. Rosters: skill dirs; MCPs/plugins from the
    //     installer blocks (active + commented - a commentable entry is still real).
    const evidencePath = path.join(ROOT, 'meta', 'evidence.json');
    let evidenceCatalog = null;
    try
    {
        evidenceCatalog = JSON.parse(fs.readFileSync(evidencePath, 'utf8'));
    }
    catch (err)
    {
        flag(`meta/evidence.json is unreadable: ${errorMessage(err)}`);
    }

    if (evidenceCatalog)
    {
        const rosters = {
            skills: new Set(dirs),
            mcps: new Set([...mcpsManifest.active, ...mcpsManifest.commented]),
            plugins: new Set([...pluginsManifest.active, ...pluginsManifest.commented]),
        };
        for (const finding of lintEvidenceCatalog(evidenceCatalog, rosters))
        {
            flag(finding);
        }

        // 28. The plugin-settings catalog - rows must name an installed plugin and carry a why.
        const pluginSettingsPath = path.join(ROOT, 'meta', 'plugin-settings.json');
        try
        {
            const pluginSettings = JSON.parse(fs.readFileSync(pluginSettingsPath, 'utf8'));
            for (const finding of lintPluginSettings(pluginSettings, rosters.plugins)) flag(finding);
        }
        catch (err)
        {
            flag(`meta/plugin-settings.json is unreadable: ${errorMessage(err)}`);
        }

        // 30. Capability sentences in the stack's own source carry their probe.
        try
        {
            for (const finding of lintCapabilityClaims(capabilityClaimFiles())) flag(finding);
        }
        catch (err)
        {
            flag(`the capability-claim sweep could not run: ${errorMessage(err)}`);
        }

        // 32. House voice in the SHIPPED text: no em-dash. The guided walks and the rules are the
        //     only voice source on a fresh install (the alfred-interaction rule is not there yet),
        //     so a dash that reaches a project teaches the wrong one - measured, a first-run
        //     narration line opened with an em-dash on exactly that surface.
        //     The same walk flags characters nobody can see (hiddenChars), over scripts/ too (voiceSweep).
        try
        {
            const { dashed, hidden } = voiceSweep();
            for (const site of dashed) flag(`house voice: an em-dash in shipped text at ${site} - single dashes only`);
            for (const line of hidden) flag(line);
        }
        catch (err)
        {
            flag(`the em-dash sweep could not run: ${errorMessage(err)}`);
        }

        // 29. The deliberate-only roster vs the fresh-session hook's ORCHESTRATION list.
        try
        {
            const deliberate = localSkillDirs()
                .filter((d) => /^\s*disable-model-invocation:\s*true\s*$/m.test(fs.readFileSync(path.join(SKILLS_DIR, d, 'SKILL.md'), 'utf8')));
            const hookSrc = fs.readFileSync(path.join(ROOT, 'stack', 'hooks', 'guard-fresh-session-start-command.mts'), 'utf8');
            for (const finding of lintOrchestrationRoster(deliberate, hookSrc)) flag(finding);
        }
        catch (err)
        {
            flag(`the deliberate-only roster check could not run: ${errorMessage(err)}`);
        }

        // 23. The judgment catalog (meta/judgment.json) - same silent-miss
        //     class: refs must resolve, overlaps carry both gaps, thresholds parse.
        const judgmentPath = path.join(ROOT, 'meta', 'judgment.json');
        let judgmentCatalog = null;
        try
        {
            judgmentCatalog = JSON.parse(fs.readFileSync(judgmentPath, 'utf8'));
        }
        catch (err)
        {
            flag(`meta/judgment.json is unreadable: ${errorMessage(err)}`);
        }

        if (judgmentCatalog)
        {
            const agentNames = fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, ''));
            for (const finding of lintJudgmentCatalog(judgmentCatalog, { ...rosters, agents: new Set(agentNames) }))
            {
                flag(finding);
            }
        }
    }

    // 31. guard-secret-value-words.mts (a part of guard-secret-value-command.mts) judges a key by meta/environment.json's `secret_key_pattern`, and layout-variables.mts names a
    //     `.variables` key by it (D7); both ship into projects without meta/, so each carries a copy - and the copy
    //     must be byte-identical, or a key the catalog calls secret is one the guard lets through.
    try
    {
        const envCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'environment.json'), 'utf8'));
        for (const file of ['guard-secret-value-words.mts', 'layout-variables.mts'])
        {
            const hookSrc = fs.readFileSync(path.join(ROOT, 'stack', 'hooks', file), 'utf8');
            const m = hookSrc.match(/const SECRET_KEY_SOURCE = '([^']*)'/);
            if (!m)
            {
                flag(`${file}: no \`const SECRET_KEY_SOURCE = '...'\` literal - the environment.json parity check has nothing to compare`);
            }
            else if (m[1] !== envCatalog.secret_key_pattern)
            {
                flag(`${file} SECRET_KEY_SOURCE '${m[1]}' differs from meta/environment.json secret_key_pattern '${envCatalog.secret_key_pattern}'`);
            }
        }
    }
    catch (err)
    {
        flag(`the secret_key_pattern parity check (guard-secret-value-words.mts, layout-variables.mts) could not read its inputs: ${errorMessage(err)}`);
    }

    // 29. The capabilities usage policy carries a content stamp, and the stamp matches the block.
    //     That block ships VERBATIM into every project's generated awareness/AGENTS-AWARENESS.md,
    //     and nothing could tell a project carrying a two-release-old copy from a current one - the
    //     generated rule is never re-fetched, only re-generated by a user re-run. The stamp is what
    //     `/alfred-code:validate` compares a project's copy against, so it has to be true here first.
    try
    {
        const capPath = path.join(SKILLS_DIR, 'capture-awareness', 'references', 'agents.md');
        const capLines = fs.readFileSync(capPath, 'utf8').split('\n');
        const start = capLines.findIndex((l) => l.startsWith('## Usage policy (fixed'));
        if (start < 0) { flag('capture-awareness/references/agents.md has no `## Usage policy (fixed ...)` heading - the stamped block moved or was renamed'); }
        else
        {
            const revLine = capLines[start + 1] || '';
            const declared = (revLine.match(/policy-rev:\s*([0-9a-f]{8})/) || [])[1];
            let end = start + 2;
            while (end < capLines.length && !(capLines[end] ?? '').startsWith('## ')) end += 1;
            const block = capLines.slice(start + 2, end).join('\n').trim();
            const actual = crypto.createHash('sha1').update(block).digest('hex').slice(0, 8);
            if (!declared) flag('capture-awareness/references/agents.md: the usage-policy block carries no `<!-- policy-rev: ... -->` line directly under its heading');
            else if (declared !== actual) flag(`capture-awareness/references/agents.md: policy-rev is ${declared} but the block hashes to ${actual} - the stamped policy changed, so bump the rev (projects compare their generated copy against it)`);
        }
    }
    catch (err)
    {
        flag(`capture-awareness/references/agents.md is unreadable: ${errorMessage(err)}`);
    }

    // 24. The shared-rules registry (meta/shared-rules.json) - the sanctioned multi-home
    //     rules. Any copy edited without its marker (and its sibling copies) updated fails
    //     here, so the multi-home sync is mechanical, not remembered.
    const sharedRulesPath = path.join(ROOT, 'meta', 'shared-rules.json');
    let sharedRules: SharedRules | null = null;
    try
    {
        sharedRules = JSON.parse(fs.readFileSync(sharedRulesPath, 'utf8'));
    }
    catch (err)
    {
        flag(`meta/shared-rules.json is unreadable: ${errorMessage(err)}`);
    }

    // 58. The environment catalog (meta/environment.json) against what the Node seed actually
    //     seeds - scripts/install/settings.mts, the one place that writes an ALFRED_CODE_ key into
    //     settings.json - plus the rename targets migrations.json names. (25 and 26 are the
    //     optional-cite checks CLAUDE.md names by number - do not renumber those; this was itself
    //     mislabeled 27, the suggests-edge check's own number, until F4.)
    try
    {
        const envCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'environment.json'), 'utf8'));
        // The writer is settings.mts and the settings-*.mts files it re-exports from.
        const installDir = path.join(ROOT, 'scripts', 'install');
        const seedSrc = fs.readdirSync(installDir).filter((name) => /^settings(-[a-z-]+)?\.mts$/.test(name)).sort()
            .map((name) => fs.readFileSync(path.join(installDir, name), 'utf8')).join('\n');
        let migrationsCatalog = null;
        try { migrationsCatalog = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'migrations.json'), 'utf8')); }
        catch { /* its own lint reports an unreadable migrations.json */ }
        const commandSrc: Record<string, string> = {};
        // init's install phase lives in a reference file it reads (2026-10-17: setup merged into init).
        for (const rel of ['references/init-install.md', 'commands/configure.md', 'commands/validate.md'])
        {
            commandSrc[rel] = fs.readFileSync(path.join(ROOT, 'setup-plugin', rel), 'utf8');
        }
        for (const finding of lintEnvironmentCatalog(envCatalog, seedSrc, migrationsCatalog, commandSrc))
        {
            flag(finding);
        }
    }
    catch (err)
    {
        flag(`meta/environment.json is unreadable: ${errorMessage(err)}`);
    }

    let sharedRuleCount = 0;
    let sharedRuleCopies = 0;
    if (sharedRules)
    {
        sharedRuleCount = Object.keys(sharedRules.rules || {}).length;
        sharedRuleCopies = Object.values(sharedRules.rules || {}).reduce((n, r) => n + (r.owner ? 1 : 0) + (r.sites || []).length, 0);
        for (const finding of lintSharedRules(sharedRules, f => fs.readFileSync(path.join(ROOT, f), 'utf8')))
        {
            flag(finding);
        }
    }

    // 25. Cross-skill LOAD directives must not name a skill the install can lack.
    //     Optional skills (not reachable from any seed closure - evidence-gated or
    //     opt-in only) are absent in most projects, so an unguarded 'load `x`' makes
    //     the model call a skill that is not there and take an 'Unknown skill' error.
    try
    {
        const recs = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'recommendations.json'), 'utf8'));
        const graph = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'stack-graph.json'), 'utf8'));
        const skillDirs = new Set(dirs);
        const agentNames = new Set(fs.existsSync(AGENTS_DIR)
            ? fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')).map(f => f.replace(/\.md$/, ''))
            : []);
        const optional = optionalSkills(recs, graph, skillDirs);
        const optionalSeats = optionalAgents(recs, graph, agentNames);
        const closures = seedClosures(recs, graph);
        const pluginNames = new Set([...pluginsManifest.active, ...pluginsManifest.commented]);
        // each scanned file with the artifact that OWNS it, so check 26 can ask which stacks
        // ship it: a skill's references belong to the skill, an agent/rule to itself.
        const scanned: ([string, string, null, null] | [string, string, ClosureKind, string])[] = [];
        for (const dir of dirs)
        {
            const skillFile = path.join(SKILLS_DIR, dir, 'SKILL.md');
            if (fs.existsSync(skillFile)) scanned.push([`skills/${dir}/SKILL.md`, skillFile, 'skills', dir]);
            const refDir = path.join(SKILLS_DIR, dir, 'references');
            if (fs.existsSync(refDir))
            {
                for (const f of fs.readdirSync(refDir).filter(f => f.endsWith('.md')))
                {
                    scanned.push([`skills/${dir}/references/${f}`, path.join(refDir, f), 'skills', dir]);
                }
            }
        }

        if (fs.existsSync(AGENTS_DIR))
        {
            for (const f of fs.readdirSync(AGENTS_DIR).filter(f => f.endsWith('.md')))
            {
                scanned.push([`agents/${f}`, path.join(AGENTS_DIR, f), 'agents', f.replace(/\.md$/, '')]);
            }
        }

        if (fs.existsSync(CLAUDE_RULES_DIR))
        {
            for (const f of fs.readdirSync(CLAUDE_RULES_DIR).filter(f => f.endsWith('.md')))
            {
                scanned.push([`rules/${f}`, path.join(CLAUDE_RULES_DIR, f), 'rules', f.replace(/\.md$/, '')]);
            }
        }

        scanned.push(['AGENTS.template.md', AGENTS_TEMPLATE, null, null]);

        for (const [label, file, kind, owner] of scanned)
        {
            const text = fs.readFileSync(file, 'utf8');
            for (const finding of lintOptionalCites(label, text, optional, { agents: optionalSeats, self: owner }))
            {
                flag(finding);
            }

            // 27. No install edge from a name: the removed `suggests:` frontmatter must not return.
            for (const finding of lintSuggestionEdges(label, text)) flag(finding);

            // 37. A plugin-qualified name carries its content clause or it teaches nothing.
            for (const finding of lintPluginCites(label, text, pluginNames)) flag(finding);

            // 26 + 36. Cross-stack coupling: a load directive naming a skill (26) or a seat (36)
            //     that is absent from at least one stack the CITING artifact itself ships into.
            //     Check 25 is the special case where the target reaches no stack at all; this is the
            //     one that bit in practice - a cross-cutting agent installed in every project naming
            //     `angular-security`, which a .NET-only install never has.
            if (!kind) continue;
            const absent = absentSkillsFor(closures, kind, owner, skillDirs);
            for (const s of absent) if (optional.has(s)) absent.delete(s);   // already reported above
            const absentSeats = absentAgentsFor(closures, kind, owner, agentNames);
            for (const a of absentSeats) if (optionalSeats.has(a)) absentSeats.delete(a);
            const host = [...hostStacks(closures, kind, owner)];
            const opts: CiteOptions = {
                agents: absentSeats,
                self: owner,
                citerKind: kind === 'skills' ? 'skill' : kind.replace(/s$/, ''),
                absentIn: (name: string, layer: 'agents' | 'skills'): string[] => host.filter(t => !closureOf(closures, t)[layer].has(name)),
            };
            for (const finding of lintOptionalCites(label, text, absent, opts)) flag(finding);
        }
    }
    catch (err)
    {
        flag(`optional-cite check could not run: ${errorMessage(err)}`);
    }

    // 34. Every `references/<file>.md` a skill names resolves - own folder, the sibling named beside
    //     it, or some skill folder for a capability-described owner. A sibling rename used to dangle
    //     these locating pointers silently (surface-4 audit: 69 cross-skill pointers, none checked).
    for (const finding of lintReferencePointers(SKILLS_DIR, localSkillDirs())) flag(finding);

    // 41. A reference over 100 lines opens with a table of contents in its first 15.
    for (const finding of lintReferenceContents(SKILLS_DIR, localSkillDirs())) flag(finding);
    // 61. Every ask template marks exactly one option (Recommended), and the flow skills keep theirs.
    {
        const askFiles = [];
        for (const d of localSkillDirs())
        {
            const files = [path.join(SKILLS_DIR, d, 'SKILL.md')];
            const refDir = path.join(SKILLS_DIR, d, 'references');
            if (fs.existsSync(refDir)) for (const r of fs.readdirSync(refDir)) if (r.endsWith('.md')) files.push(path.join(refDir, r));
            for (const f of files) if (fs.existsSync(f)) askFiles.push({ skill: d, file: path.relative(ROOT, f), text: fs.readFileSync(f, 'utf8') });
        }
        const setupFiles = setupAskFiles(ROOT);
        for (const finding of lintAskTemplates([...askFiles, ...setupFiles])) flag(finding);
        for (const finding of lintSetupAskPresence(setupFiles)) flag(finding);
        const flowTexts: Record<string, string | undefined> = {};
        for (const d of ASK_FLOW_SKILLS) { const f = path.join(SKILLS_DIR, d, 'SKILL.md'); flowTexts[d] = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : undefined; }
        for (const finding of lintFlowAskPresence(flowTexts)) flag(finding);
    }

    // 33. The ALWAYS-ON surface has a budget, and the number is printed every run. Everything here
    //     is re-sent on EVERY message of every session and every subagent of an install that takes
    //     it: the pathless baseline rules load like CLAUDE.md, each agent's and model-invocable skill's
    //     `description` rides the dispatch/skill inventory, and every generated capabilities rule carries
    //     the same fixed text. An audit of 164 sessions measured the standing floor at 87k-134k tokens per
    //     message and the stack-owned share at roughly a third of it, with nothing in the repo measuring -
    //     so a paragraph added here costs more than the same paragraph anywhere else, and it used to cost
    //     it invisibly. What is counted is what the model is SENT (alwaysOnSurface, below).
    let alwaysOn = null;
    try
    {
        alwaysOn = alwaysOnSurface({ rulesDir: CLAUDE_RULES_DIR, agentsDir: AGENTS_DIR, skillsDir: SKILLS_DIR });
        // A budget to DEFEND, not a target to grow into; raising it is a deliberate edit with a reason, which is the
        // point. 70,000 sat about 40% over the measured surface (48,977 on 2026-09-30); 80,000 since the seats'
        // '(Tools: ...)' listing counts (the user's 2026-10-13 ruling, 'Count them, cap 80k': 76,449 measured, the
        // tools lists 21,955 of it after the navigation server's memory tools left every grant).
        const ALWAYS_ON_MAX = 80000;
        if (alwaysOn.total > ALWAYS_ON_MAX)
        {
            flag(`always-on surface ${alwaysOn.total} chars (~${Math.round(alwaysOn.total / 4000)}k tokens) is over the ${ALWAYS_ON_MAX} budget`
                + ` - ${alwaysOnParts(alwaysOn)}.`
                + ` Every one of those characters is re-sent on every message of every session and subagent: trim, or raise the budget deliberately.`);
        }
    }
    catch (err)
    {
        flag(`the always-on surface measurement could not run: ${errorMessage(err)}`);
    }

    // 73. The rule loader (rules-session-command.mts) carries what ships: the shipped pathless rules fit three of its five parts,
    //     every shipped glob compiles, and its locked list is recommendations.json's `always.rules`.
    try
    {
        const files = fs.readdirSync(CLAUDE_RULES_DIR).filter((f) => f.endsWith('.md')).sort();
        const texts = files.map((f): [string, string] => [f, fs.readFileSync(path.join(CLAUDE_RULES_DIR, f), 'utf8')]);
        const always = texts.filter(([, t]) => !rulesSession.pathsOf(t).length)
            .map(([f, t]) => ({ name: f.replace(/\.md$/, ''), rel: `.alfred/stack/rules/${f}`, text: rulesSession.render(t) }));
        // Packed with the canary's natives line, as an install's part 1 carries it (2026-11-22: lint read 3 parts, an install 4).
        const n = rulesSession.parts(always, { natives: ['alfred-rules'] }).parts.length;
        if (n > 3) flag(`the shipped pathless rules take ${n} rule-loader parts, over 3 of its 5 - trim a rule (check 73)`);
        for (const [f, t] of texts)
            for (const g of rulesSession.pathsOf(t))
                if (!rulesSession.pathGlob(g)) flag(`${f}: glob '${g}' uses ? [ { or !, which the rule loader cannot match (check 73)`);
        const locked = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta', 'recommendations.json'), 'utf8')).always.rules;
        if ([...locked].sort().join() !== [...rulesSession.LOCKED_RULES].sort().join())
            flag(`rules-session-command.mts LOCKED_RULES (${rulesSession.LOCKED_RULES.join(', ')}) differs from recommendations.json always.rules (check 73)`);
    }
    catch (err)
    {
        flag(`the rule-loader check could not run: ${errorMessage(err)} (check 73)`);
    }

    // 44 + 45. Plugin placement is computed: the core is the only plugin, and the generated entries are current.
    // 46. The repo root carries no default component path the plugin would auto-discover (spike S9c).
    // 47. The root plugin manifest passes `claude plugin validate`, warnings included.
    for (const finding of lintPluginPlacement()) flag(finding);
    for (const finding of lintRepoRootReserved()) flag(finding);
    // 48. The core's hooks block matches the manifest's own wiring table.
    for (const finding of lintHooksEntry()) flag(finding);
    // 49. The LIVE root plugin.json matches the generated core entry - a hand edit is drift, not a change - and no
    // marketplace.json is back at the root: the catalog lives in BRAND.catalog since 2026-11-14.
    for (const finding of lintMarketplaceEntries()) flag(finding);
    // 50. Every agent's `skills:` preload is spelled as the placement homes it - bare, the project copy.
    for (const finding of lintAgentPreloads()) flag(finding);
    // 51. The seed's CORE_DEP_PLUGINS mirrors the manifest's parked cross-marketplace dependencies.
    for (const finding of lintCoreDependencies()) flag(finding);
    // 52. Nothing the plugin ships depends on a plugin `bin/` entry (spike S4: Windows NOT RUN).
    for (const finding of lintNoPluginBin()) flag(finding);
    // 53. The plugin declares no MCP server and the manifest lists none.
    for (const finding of lintMcpEntries()) flag(finding);
    // 54. No shipped file names an MCP tool by its BARE server spelling - it would never resolve.
    for (const finding of lintMcpToolNames()) flag(finding);
    // 59. No shipped file names a plugin tool whose plugin carries no server - a renamed server's old spelling.
    for (const finding of lintStaleMcpToolNames()) flag(finding);
    // 67. No shipped skill, rule, seat or command body names an MCP tool or a server the stack retired (spec N8).
    for (const finding of lintServerFreeBodies()) flag(finding);
    // 63. Every seat's tools: / disallowedTools: lines are what meta/seat-tools.json generates (scripts/seat-tools.mts):
    // a server granted whole, the tools the seat must not hold removed - so a hand edit, a new seat with no row, or a
    // pin that adds a tool (which reaches no seat until the json names it) is a finding until --write runs.
    let seatDrift: string[];
    try { seatDrift = seatToolsDrift(); }
    catch (err) { seatDrift = [`meta/seat-tools.json or meta/mcp-tools.json could not be read (${errorMessage(err)}), so no seat's tool lines were checked`]; }
    for (const finding of seatDrift) flag(finding);
    // 43, the rows' side: a row names serena's navigation tools and no other server tool, and an LSP row names all of them.
    let rowFindings: string[];
    try { rowFindings = lintSeatRowsServerFree(); }
    catch (err) { rowFindings = [`meta/seat-tools.json or meta/tool-adapters.json could not be read (${errorMessage(err)}), so no row was checked for server tools`]; }
    for (const finding of rowFindings) flag(finding);
    // 66. The adapter table the capture skill and the hooks read is what meta/tool-adapters.json builds
    // (scripts/tool-adapters.mts): a stale copy, or a job or edit tool its pinned server does not have, is a finding.
    let adapterDrift: string[];
    try { adapterDrift = toolAdaptersDrift(); }
    catch (err) { adapterDrift = [`meta/tool-adapters.json or meta/mcp-tools.json could not be read (${errorMessage(err)}), so the adapter table was not checked`]; }
    for (const finding of adapterDrift) flag(finding);
    // 68. Every claim of meta/conformance.json cites the line that states its behaviour (scripts/conformance.mts): a marker
    // that left its file sends the claim to review with the change that moved it.
    let conformanceDrift: string[];
    try { conformanceDrift = lintConformance(loadClaims()); }
    catch (err) { conformanceDrift = [`meta/conformance.json could not be read (${errorMessage(err)}), so no claim's marker was checked (check 68)`]; }
    for (const finding of conformanceDrift) flag(finding);
    // 69. Each skill's scripts/ folder carries the CommonJS marker.
    for (const finding of checkSkillScriptMarkers()) flag(finding);
    // 64. meta/skill-headings.json holds every stack skill's CURRENT heading, so the next description change still knows
    // this one (the installer's M3 claim of an older copy the stamp does not record, scripts/install/skill-headings.mts).
    for (const finding of lintSkillHeadings()) flag(finding);
    // 60. The inventory page's inline script parses - a broken string there renders an empty page.
    for (const finding of lintPageScripts()) flag(finding);
    // 60b. The inventory page shows every seat at its frontmatter pin.
    for (const finding of lintHtmlSeatPins()) flag(finding);
    // 55. Our own workflows: no event field spliced into run, no floating third-party action, no
    //     pull_request_target checkout of the PR head.
    for (const finding of lintWorkflows(workflowFiles())) flag(finding);
    // 56. No retired plugin's name is left in shipped stack text.
    for (const finding of lintRetiredNames(stackTextFiles())) flag(finding);
    // 57. No tracked line spells the retired 1.x name.
    for (const finding of lintLegacyNames(repoTextFiles())) flag(finding);
    // 65. No text names a home the 2.8.0 layout moved (stack/hooks/layout.mts LAYOUT_MOVES).
    for (const finding of lintOldLocations(repoTextFiles())) flag(finding);
    // 70. No tracked text names a retired quality name.
    for (const finding of lintRetiredQuality(repoTextFiles())) flag(finding);
    // 70b. Each umbrella's parts have one home.
    {
        const { renamed } = loadManifest(ROOT);
        const umbrellas = Object.entries(renamed.parts).map(([name, parts]) =>
        {
            let routerText = '';
            try { routerText = fs.readFileSync(path.join(SKILLS_DIR, name, 'SKILL.md'), 'utf8'); }
            catch { flag(`umbrellaParts ${name}: no stack/skills/${name}/SKILL.md (check 70b)`); }
            return { name, routerText, parts, ...(name === 'capture-quality' ? { topics: QUALITY_TOPICS } : {}) };
        });
        for (const finding of lintUmbrellaTopics({ umbrellas, renamedTopics: renamed.topics, renamedSkills: renamed.skills })) flag(finding);
    }
    // 71. A test compares paths through scripts/test-paths.mts; the older non-native realpath calls stay pinned.
    for (const finding of lintRealpathPins(repoTextFiles())) flag(finding);
    // 72. No tracked comment cites a file under the machine-local docs/superpowers/.
    for (const finding of lintSuperpowersCites(repoTextFiles())) flag(finding);
    for (const finding of lintMarketplaceSchema()) flag(finding);

    if (findings.length > 0)
    {
        for (const finding of findings)
        {
            console.error(`LINT: ${finding}`);
        }

        console.error(`\n${findings.length} finding(s).`);
        process.exit(1);
    }

    console.log(`lint-skills: clean (${dirs.length} skills, ${primary.active.size} active manifest entries, `
        + `${pluginsManifest.active.size} plugins, ${mcpsManifest.active.size} MCPs; manifest + HTML in sync; `
        + `${rulesChecked} rules + ${agentsChecked} agents frontmatter-clean; `
        + `${sharedRuleCount} shared rule(s), ${sharedRuleCopies} copies in sync; `
        + `always-on surface ~${Math.round((alwaysOn ? alwaysOn.total : 0) / 4000)}k tokens${alwaysOn ? ` - ${alwaysOnParts(alwaysOn)} = ${alwaysOn.total} chars` : ''}).`);
}

// ---------------------------------------------------------------------------------------------
// 44 + 45. Placement is COMPUTED from meta/recommendations.json + meta/stack-graph.json, so the
// generated entries are derivable - and a drift between what the rule computes and what is committed
// is exactly the failure this pair exists to catch. Since 1.3.0 the rule has ONE plugin, the core; since
// 2.1.0 it carries every seat and no skill, every skill is library, copied per pick, and a seat nobody
// picked is denied - so a project pays exactly its per-item closure by construction and the old cost
// gate has nothing left to measure.
export function lintPluginPlacement(placeIn?: Placement): string[]
{
    const out: string[] = [];
    let place = placeIn;
    if (!place)
    {
        try { place = placeMod.placement(); }
        catch (err) { return [`plugin placement could not run: ${errorMessage(err)}`]; }
    }

    if (Object.keys(place.plugins).length !== 1 || !place.plugins[placeMod.CORE])
        out.push(`the placement ships plugins other than ${placeMod.CORE} - every skill and every seat is library, copied per pick, and the core carries none.`);

    const core = place.plugins[placeMod.CORE];
    if (core && ((core.agents || []).length || (core.skills || []).length))
        out.push(`the ${placeMod.CORE} entry carries ${[...(core.skills || []).map((x) => `skill ${x}`), ...(core.agents || []).map((x) => `agent ${x}`)].join(', ')} - it carries no skill and no seat; each is library, copied per pick.`);

    const seen = new Map<string, string>();
    const note = (key: string, where: string): void =>
    {
        if (seen.has(key)) out.push(`${key} has two homes: ${seen.get(key)} and ${where} - placement puts every item in exactly one.`);
        else seen.set(key, where);
    };
    for (const [name, plug] of Object.entries(place.plugins))
    {
        for (const s of plug.skills) note('skill:' + s, name);
        for (const a of plug.agents) note('agent:' + a, name);
    }
    for (const s of place.library.skills) note('skill:' + s, placeMod.LIBRARY);
    for (const a of place.library.agents) note('agent:' + a, placeMod.LIBRARY);
    const graph = JSON.parse(fs.readFileSync(path.join(ROOT, 'meta/stack-graph.json'), 'utf8'));
    for (const s of Object.keys(graph.skills)) if (!seen.has('skill:' + s)) out.push(`skill ${s} is in no plugin and not in the library - placement must be total.`);
    for (const a of Object.keys(graph.agents)) if (!seen.has('agent:' + a)) out.push(`agent ${a} is in no plugin and not in the library - placement must be total.`);

    try
    {
        const wanted = buildMod.serialize(buildMod.buildEntries({ placement: place }));
        const have = fs.existsSync(buildMod.ENTRIES_FILE) ? fs.readFileSync(buildMod.ENTRIES_FILE, 'utf8') : null;
        if (have !== wanted) out.push('meta/plugin-entries.json is STALE - run `npm run plugin-manifest`; it is generated, never hand-edited.');
    }
    catch (err) { out.push(`the plugin entries could not be generated: ${errorMessage(err)}`); }

    return out;
}

// 46. Every marketplace entry that shares this repo as its `source` also gets whatever sits at the
// ROOT under a component name, whatever that entry lists - measured in spike S9, assert (c): a root
// `agents/` loaded once PER ENTRY, a root `.mcp.json` and `hooks/hooks.json` loaded once and were
// attributed to a different entry each. An explicit path list does NOT suppress it. So these names
// are reserved at the repo root. `.mcp.json` is the one exception: this repo is itself a consuming
// project, so a machine-local one is expected - but it must stay UNTRACKED, or every install from a
// local-path marketplace registers this repo's own servers into the consuming project.
// M21: the reference's standard layout also auto-loads `bin/` (on every entry's Bash PATH), `output-styles/`,
// `workflows/`, `themes/` and a root SKILL.md (a single-skill plugin) - code.claude.com/docs/en/plugins-reference.
export const RESERVED_ROOT_NAMES = ['skills', 'commands', 'agents', 'hooks', 'monitors', 'settings.json', '.lsp.json', 'bin', 'output-styles', 'workflows', 'themes', 'SKILL.md'];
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

// 51. The core declares no dependencies (a missing one disables it at load), so the installer puts
// its cross-marketplace companion beside it on every run - the seed from CORE_DEP_PLUGINS in
// install/plugins-command.mts. Until Phase 7b this also had to agree with each twin's own copy of that list;
// the twins are gone, so the remaining agreement is with the manifest: a core dependency is a plugin
// row PARKED (`active: false`) rather than picked - the seed's list and the manifest's parked rows
// have to name the same plugins, or a companion the seed installs is invisible to the catalog (a
// stamp / `--installed-only` derivation would not know it shipped), or the manifest parks a plugin
// the seed never installs (a row parked for no reason a fresh install can act on).
export function lintCoreDependencies(manifestFile?: string, seedList?: string[]): string[]
{
    const out: string[] = [];
    let rows;
    try { rows = readStackManifest(manifestFile).plugins; }
    catch (err) { return [`meta/stack-manifest.json plugins[] could not be read: ${errorMessage(err)}`]; }
    if (!Array.isArray(rows) || !rows.length) return ['meta/stack-manifest.json has no plugins[] - the core would silently lose its cross-marketplace companion.'];

    // Empty since 2.2.0: claude-hud became an optional pick (the user's ruling of 2026-10-06), so both lists are empty.
    const want = (seedList || CORE_DEP_PLUGINS).map((n) => n.split('@')[0]).sort();

    const parked = rows.filter((r) => r.active === false).map((r) => r.id.split('@')[0]).sort();
    if (want.join(',') !== parked.join(','))
        out.push(`CORE_DEP_PLUGINS is [${want.join(', ')}] in the seed but the manifest parks [${parked.join(', ') || 'nothing'}] as active:false - keep them in sync.`);

    for (const name of want)
        if (!rows.some((r) => r.id.split('@')[0] === name))
            out.push(`CORE_DEP_PLUGINS names '${name}', which has no row in meta/stack-manifest.json plugins - the seed depends on a plugin the manifest never lists.`);

    return out;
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
        const e = JSON.parse(fs.readFileSync(path.join(base, '.claude-plugin', 'plugin.json'), 'utf8'));
        for (const key of ['commands', 'skills', 'agents', 'hooks', 'mcpServers'])
            for (const v of [].concat(e[key] || []))
                if (typeof v === 'string' && /(^|\/)bin(\/|$)/.test(v))
                    out.push(`the plugin manifest lists \`${v}\` under ${key}, which reaches a bin/ path - unproven on Windows (spike S4).`);
    }
    catch { /* the schema check owns an unreadable manifest */ }
    return out;
}

// 53. The stack ships NO MCP server (2026-10-24, the user's ruling - the record of what it shipped is
// stack/mcp/shipped-mcps.json): the plugin manifest declares no `mcpServers`, and the manifest's `mcps` list is
// empty, every name it held in `retired.mcps`, so an update prunes what an older release installed.
function lintMcpEntries(): string[]
{
    const out: string[] = [];
    let core;
    try { core = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin/plugin.json'), 'utf8')); }
    catch (err) { return [`.claude-plugin/plugin.json could not be read: ${errorMessage(err)}`]; }
    if (core && core.mcpServers)
        out.push(`the \`${core.name}\` plugin manifest declares mcpServers - the stack ships no MCP server; run \`npm run plugin-manifest\`, which writes none.`);
    const manifest = readStackManifest();
    for (const row of manifest.mcps || [])
        out.push(`meta/stack-manifest.json lists MCP '${(row && row.name) || row}' - the stack ships no MCP server; move it to retired.mcps.`);
    return out;
}

// 60. The inventory page builds every table from ONE inline script, so a row string that does not
// parse (an unescaped double quote) leaves the page blank in the browser - and every other check reads
// that script as text. Each inline script goes through `node --check` on stdin; the finding maps the
// parser's line back onto the page. A `src=` script has no body here and is not ours to check.
export function lintPageScripts({ file = 'docs/alfred-code.html', html }: { file?: string; html?: string } = {}): string[]
{
    let text = html;
    if (text === undefined)
    {
        try { text = fs.readFileSync(path.join(ROOT, file), 'utf8'); }
        catch (err) { return [`${file}: unreadable, so its script was not checked (${errorMessage(err)})`]; }
    }
    const out: string[] = [];
    for (const m of text.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g))
    {
        const r = spawnSync(process.execPath, ['--check', '-'], { input: m[1], encoding: 'utf8' });
        if (r.status === 0) continue;
        const bodyStart = text.slice(0, m.index + m[0].indexOf('>') + 1).split('\n').length;
        const at = /^\[stdin\]:(\d+)/m.exec(r.stderr || '');
        const line = at ? bodyStart + Number(at[1]) - 1 : bodyStart;
        const why = ((r.stderr || '').split('\n').find((l) => /Error/.test(l)) || `exit ${r.status}`).trim();
        out.push(`${file}:${line} - its inline script fails node --check (${why}), so the page renders no table`);
    }
    // R139: a row string goes into insertAdjacentHTML unescaped, so a placeholder written raw (`<data root>`, `<id>`,
    // `IOptions<T>`) is parsed as an element and the browser drops it. Inside each string literal of each inline script,
    // a `<name ...>` whose name is no tag the page renders is flagged with its escape.
    const BODY = new Set(['a', 'b', 'br', 'code', 'details', 'div', 'em', 'h2', 'h3', 'hr', 'i', 'kbd', 'li', 'ol', 'p', 'pre', 'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul']);
    for (const m of text.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g))
    {
        const bodyAt = (m.index ?? 0) + m[0].indexOf('>') + 1;
        for (const lit of (m[1] ?? '').matchAll(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g))
            for (const tag of lit[0].matchAll(/<([A-Za-z][\w-]*)([^<>]*)>/g))
            {
                if (BODY.has((tag[1] ?? '').toLowerCase()) && /^(?:\s+[\w-]+(?:=(?:\\?"[^"]*?\\?"|'[^']*'|[^\s>]+))?)*\s*$/.test(tag[2] ?? '')) continue;
                const line = text.slice(0, bodyAt + (lit.index ?? 0) + (tag.index ?? 0)).split('\n').length;
                const inner = tag[0].slice(1, -1);
                out.push(`${file}:${line} - a row string holds \`${tag[0]}\`, which the browser drops as an element - write &lt;${inner}&gt;`);
            }
    }
    return out;
}

// 60b (2.1.5 M57). The page states each seat's pin twice - the `mdl` badge (text and tier class) and the row's
// 'Pinned <model>/<effort>' - and nothing compared them with the frontmatter: architecture-analyzer read
// 'sonnet · low' for two weeks after its pin moved to medium. A badge in a shape this cannot read is flagged too,
// so a changed markup cannot pass as an empty check.
export function lintHtmlSeatPins(html?: string, pins?: Map<string, SeatPin>): string[]
{
    const page = 'docs/alfred-code.html';
    let text = html;
    if (text === undefined)
    {
        try { text = fs.readFileSync(STACK_HTML, 'utf8'); }
        catch (err) { return [`${page}: unreadable, so its seat pins were not checked (${errorMessage(err)})`]; }
    }
    const pinOf = pins || new Map(fs.readdirSync(AGENTS_DIR).filter((f) => f.endsWith('.md')).map((f): [string, SeatPin] =>
    {
        const fm = /^---\r?\n([\s\S]*?)\r?\n---/.exec(fs.readFileSync(path.join(AGENTS_DIR, f), 'utf8'));
        const loaded = fm ? yaml.load((fm[1] ?? '')) || {} : {};
        const meta: Record<string, unknown> = isObject(loaded) ? loaded : {};
        return [f.slice(0, -3), { model: meta['model'], effort: meta['effort'], maxTurns: meta['maxTurns'] }];
    }));
    const out: string[] = [];
    const badges = [...text.matchAll(/class="agent [^"]*">([a-z0-9-]+)<span class="role">[^<]*<\/span><span class="mdl ([a-z]+)">([^<]*)<\/span>/g)];
    const all = (text.match(/class="mdl /g) || []).length;
    if (badges.length !== all) out.push(`${page}: ${all - badges.length} model badge(s) are not in the seat-badge shape this check reads`);
    for (const [, seat, tier, shown] of badges)
    {
        const pin = pinOf.get(seat ?? '');
        if (!pin) { out.push(`${page}: a model badge names '${seat}', which is no seat in stack/agents`); continue; }
        if (shown !== `${pin.model} · ${pin.effort}`) out.push(`${page}: the model badge for '${seat}' reads '${shown}' but its frontmatter pins ${pin.model} · ${pin.effort}`);
        if (tier !== pin.model) out.push(`${page}: the model badge for '${seat}' carries class 'mdl ${tier}' but the seat runs ${pin.model}`);
    }
    for (const [, seat, model, effort, turns] of text.matchAll(/\["([a-z0-9-]+)", "subagent",[^\n]*?\bPinned (\w+)\/(\w+)(?:, max (\d+) turns)?/g))
    {
        const pin = pinOf.get(seat ?? '');
        if (!pin) { out.push(`${page}: an inventory row names '${seat}', which is no seat in stack/agents`); continue; }
        if (model !== pin.model || effort !== pin.effort) out.push(`${page}: the inventory row for '${seat}' says 'Pinned ${model}/${effort}' but its frontmatter pins ${pin.model}/${pin.effort}`);
        // 2.1.6 M59: the cap is frontmatter too, stated after the pin as ', max <n> turns'.
        const cap = pin.maxTurns === undefined ? null : String(pin.maxTurns);
        if (turns === undefined && cap !== null) out.push(`${page}: the inventory row for '${seat}' shows no turn cap but its frontmatter sets maxTurns: ${cap}`);
        else if (turns !== undefined && turns !== cap) out.push(`${page}: the inventory row for '${seat}' says 'max ${turns} turns' but its frontmatter sets ${cap === null ? 'no maxTurns' : `maxTurns: ${cap}`}`);
    }
    return out;
}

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
const OLD_LOCATION_EXEMPT = /^stack\/hooks\/layout(-plans)?\.mts$|^scripts\/install\/docs(-[a-z]+)?\.mts$|\.test\.(js|mts)$|^setup-plugin\/references\/update-history\.md$|^docs\/.*-evidence\.md$|^docs\/[^/]*-\d{4}-\d{2}-\d{2}\.md$|^docs\/superpowers\/|^scripts\/fixtures\//;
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
// 71. A test compares two paths through scripts/test-paths.mts (samePath / realLong), never a JS-resolver realpath
// (O1, burn-down 2026-11-04): Windows spells one folder several ways (a slash, a drive letter's case, CI's 8.3 temp
// RUNNER~1) and `fs.realpathSync` keeps the spelling it was handed, so such a compare went red on Windows only - 3.7.1's
// drive-less roots, bdf3b1c1's RUNNER~1. The calls already in the tree stay pinned per file (some meet a value production
// computes with the same resolver, so a blanket switch would break them); a file over its pin is a new call, a file under
// it lowers the pin. `node scripts/lint-skills.mts --print-realpath-pins` prints the table from the tree.
const REALPATH_TEST_FILE = /(?:\.test\.[cm]?[jt]s|-fixture\.mts)$/;
export const REALPATH_PINS = {
    'tests/analyze-usage-scorecard.test.mts': 1,
    'tests/audit-2026-10-30-fixpass-gaps.test.mts': 2,
    'tests/audit-2026-10-30-fixpass-receipts.test.mts': 2,
    'tests/audit-2026-10-30-fixpass-shell.test.mts': 2,
    'tests/audit-2026-11-03-guard-asks-fixture.mts': 3,
    'tests/audit-2026-11-03-guard-asks-openers.test.mts': 3,
    'tests/audit-2026-11-03-guard-asks-review.test.mts': 4,
    'tests/code-quality.test.mts': 1,
    'tests/docs-engine.test.mts': 2,
    'tests/docs-fixture.mts': 1,
    'tests/docs-versioning-rule.test.mts': 1,
    'tests/guard-commit-gate.test.mts': 1,
    'tests/guard-hooks.test.mts': 6,
    'tests/guard-read-write.test.mts': 7,
    'tests/guard-secret-value.test.mts': 3,
    'tests/guard-sensitive-data.test.mts': 2,
    'tests/habits-scoring-card-grade.test.mts': 2,
    'tests/handoff-engine.test.mts': 1,
    'tests/history-session-status.test.mts': 3,
    'tests/hook-prelude-fixture.mts': 1,
    'tests/hook-prelude-process.test.mts': 2,
    'tests/hook-prelude-review.test.mts': 1,
    'tests/hook-prelude-setup.test.mts': 4,
    'tests/hook-prelude-stand.test.mts': 1,
    'tests/hook-prelude-sweep.test.mts': 2,
    'tests/hooks-entry.test.mts': 1,
    'tests/init-plan.test.mts': 1,
    'tests/install-args.test.mts': 1,
    'tests/install-mcp-migrate.test.mts': 3,
    'tests/install-renames-renamed-map.test.mts': 2,
    'tests/install-runtime.test.mts': 1,
    'tests/install-uninstall-fixture.mts': 1,
    'tests/install-workspace-mcp.test.mts': 5,
    'tests/layout-variables.test.mts': 2,
    'tests/lsp-coverage.test.mts': 1,
    'tests/mcp-prose.test.mts': 2,
    'tests/memory-docs-hooks.test.mts': 1,
    'tests/mode-flags.test.mts': 1,
    'tests/preferences-audit.test.mts': 1,
    'tests/preferences-check.test.mts': 1,
    'tests/preferences-fixture.mts': 1,
    'tests/preferences-lint-docs.test.mts': 1,
    'tests/preferences-session-fixture.mts': 1,
    'tests/preferences-session-hold.test.mts': 1,
    'scripts/profile-fixture.mts': 1,
    'tests/profile-fixture.test.mts': 1,
    'tests/scan-evidence-orientation.test.mts': 1,
    'tests/secrets-run.test.mts': 1,
    'tests/session-scope.test.mts': 1,
    'tests/session-status.test.mts': 2,
    'tests/session-surface.test.mts': 1,
    'tests/shell-guards-fixture.mts': 1,
    'tests/shell-guards-own-checks.test.mts': 1,
    'tests/shell-guards-seat-writes.test.mts': 4,
    'tests/shell-guards-slow-and-cache.test.mts': 1,
    'tests/shell-writes-fixture.mts': 1,
    'tests/source-cache.test.mts': 2,
    'tests/tools-doc.test.mts': 1,
    'tests/tools-inventory.test.mts': 1,
    'tests/tools-order-fixture.mts': 1,
    'tests/tools-refresh.test.mts': 1,
    'tests/workspace.test.mts': 1,
};
export function nonNativeRealpathCalls(text: unknown): number
{
    return (String(text).match(/(?<![\w$])realpathSync\s*\(/g) || []).length;
}
export function realpathPinsFor(files: TextFile[]): Record<string, number>
{
    const pins: Record<string, number> = {};
    for (const { file, text } of [...files].sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0)))
    {
        if (!REALPATH_TEST_FILE.test(file)) continue;
        const n = nonNativeRealpathCalls(text);
        if (n > 0) pins[file] = n;
    }
    return pins;
}
export function lintRealpathPins(files: TextFile[], pins: Record<string, number> = REALPATH_PINS): string[]
{
    const out: string[] = [];
    const seen = new Set();
    for (const { file, text } of files)
    {
        if (!REALPATH_TEST_FILE.test(file)) continue;
        seen.add(file);
        const n = nonNativeRealpathCalls(text);
        const pin = pins[file] || 0;
        if (n > pin)
        {
            const lines = String(text).split('\n');
            let last = 0;
            lines.forEach((l, i) => { if (nonNativeRealpathCalls(l) > 0) last = i + 1; });
            out.push(`${file}:${last} holds ${n} non-native realpath calls, its pin is ${pin} - compare paths with samePath from scripts/test-paths.mts (check 71)`);
        }
        else if (n < pin) out.push(`${file} holds ${n} non-native realpath calls - lower its pin from ${pin} to ${n} in REALPATH_PINS (check 71)`);
    }
    for (const [file, pin] of Object.entries(pins))
        if (!seen.has(file) && pin > 0) out.push(`${file} holds 0 non-native realpath calls - lower its pin from ${pin} to 0 in REALPATH_PINS (check 71)`);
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

// 48. The stack hooks ride the CORE entry (2.0.0, 'Fold into core'), GENERATED from the manifest's
// own hooks[] wiring table, so the plugin route and the settings.json route cannot drift while both
// exist. A matcher edited in one place and not the other is exactly the bug this catches: the copied
// hook would still gate a tool the plugin hook no longer sees, or the reverse. `liveIn` is a parsed
// plugin manifest for a test; the lint reads the committed file.
export function lintHooksEntry(liveIn?: Record<string, unknown>): string[]
{
    const out: string[] = [];
    let wanted;
    let stack;
    try { wanted = buildMod.coreEntry(); stack = buildMod.hooksBlock(buildMod.parseHookWirings()); }
    catch (err) { return [`the core's hooks could not be generated: ${errorMessage(err)}`]; }

    let live = liveIn;
    if (!live)
    {
        try { live = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude-plugin/plugin.json'), 'utf8')); }
        catch (err) { return [`.claude-plugin/plugin.json could not be read: ${errorMessage(err)}`]; }
    }

    if (!live || live.name !== wanted.name) return [`.claude-plugin/plugin.json is not the \`${wanted.name}\` manifest - run \`npm run plugin-manifest\`.`];
    if (JSON.stringify(live.hooks) !== JSON.stringify(wanted.hooks))
        out.push(`the \`${wanted.name}\` plugin manifest's hooks are STALE against the manifest's hooks table - run \`npm run plugin-manifest\` (\`node scripts/build-marketplace.mts --hooks-entry\` prints the wanted block).`);

    // Every wired hook file exists, and every hook file that exists is either wired or an engine.
    const ENGINES = new Set(['docs.js', 'docs-command.mts', 'docs-base.mts', 'docs-sections.mts', 'history.js', 'layout.mts', 'handoff.js', 'secret-chain.mts', 'secrets-run.js', 'secrets-run-command.mts', 'hook-prelude.mts', 'hook-prelude-constants.mts', 'hook-prelude-layout.mts', 'hook-prelude-gates.mts', 'hook-prelude-twin.mts', 'hook-prelude-transcript.mts', 'hook-prelude-approval.mts', 'hook-prelude-modes.mts', 'hook-prelude-flow.mts', 'hook-prelude-host.mts', 'hook-prelude-park.mts', 'hook-prelude-verdict.mts', 'hook-prelude-stop.mts', 'hook-prelude-scoring.mts', 'hook-prelude-review.mts', 'fresh-session.mts', 'fresh-session-types.mts', 'fresh-session-state.mts', 'fresh-session-window.mts', 'fresh-session-settle.mts', 'fresh-session-verdict.mts', 'shell-writes.mts', 'shell-writes-state.mts', 'shell-writes-constants.mts', 'shell-writes-lex.mts', 'shell-writes-quote.mts', 'shell-writes-walk.mts', 'shell-writes-words.mts', 'shell-writes-rules.mts', 'shell-writes-verbs.mts', 'shell-writes-interp.mts', 'shell-writes-carried.mts', 'shell-writes-scripts.mts', 'shell-writes-make.mts', 'shell-writes-vars.mts', 'shell-writes-alias.mts', 'shell-writes-git.mts', 'hidden-chars.mts', 'forge.mts', 'forge-types.mts', 'forge-vocab.mts', 'forge-api.mts', 'forge-shell.mts', 'forge-mcp.mts', 'forge-remote.mts', 'agent-cap.mts', 'agent-models.mts', 'session-status.mts', 'session-status-types.mts', 'session-status-constants.mts', 'session-status-base.mts', 'session-status-managed.mts', 'session-status-remove.mts', 'workspace-file.mts', 'plan-status.js', 'history-command.mts',
        'mode-settings.mts', 'json-file.mts', 'reply-budget.mts', 'rules-summary.mts', 'rules-session-read.mts', 'cross-read.mts', 'asked-calls.mts', 'discard-consent.mts', 'check-turn-build-command.mts', 'instrument-tool-usage-command.mts', 'plan-status-command.mts', 'plan-status-model.mts', 'plan-status-store.mts', 'plan-status-plan.mts', 'plan-status-mutate.mts', 'plan-status-verbs.mts', 'plan-status-view.mts', 'plan-status-time.mts', 'file-guards-command.mts', 'forge-session-command.mts', 'handoff-command.mts', 'history-session-command.mts', 'communication-reminder-command.mts', 'communication-reminder-types.mts', 'communication-reminder-state.mts', 'communication-reminder-turns.mts', 'communication-reminder-modes.mts', 'guard-unapproved-dispatch-command.mts', 'shell-guards-command.mts', 'shell-guards-types.mts', 'shell-guards-base.mts', 'shell-guards-merge.mts', 'shell-guards-runner.mts', 'shell-guards-wait.mts', 'shell-guards-checks.mts', 'shell-guards-runner-line.mts', 'rules-session-command.mts', 'guard-data-class-command.mts', 'guard-data-class-types.mts', 'guard-data-class-pii.mts', 'guard-data-class-brief.mts', 'guard-protected-force-push-command.mts', 'guard-protected-force-push-types.mts', 'guard-protected-force-push-refs.mts', 'guard-protected-force-push-git.mts', 'guard-protected-force-push-head.mts', 'guard-protected-force-push-judge.mts', 'guard-catastrophic-rm-command.mts', 'guard-catastrophic-rm-types.mts', 'guard-catastrophic-rm-base.mts', 'guard-catastrophic-rm-target.mts', 'guard-catastrophic-rm-runtime.mts', 'guard-catastrophic-rm-loss.mts', 'guard-config-protection-command.mts', 'guard-config-protection-helpers.mts', 'guard-config-protection-base.mts', 'guard-config-protection-state.mts', 'guard-config-protection-types.mts', 'guard-config-protection-switches.mts', 'guard-config-protection-landed.mts', 'guard-cross-project-write-command.mts', 'guard-cross-project-write-helpers.mts', 'guard-cross-project-write-base.mts', 'guard-cross-project-write-state.mts', 'guard-cross-project-write-types.mts', 'guard-cross-project-write-roots.mts', 'guard-cross-project-write-plugin.mts', 'guard-cross-project-write-reads.mts', 'guard-read-whole-file-command.mts', 'guard-read-whole-file-types.mts', 'guard-read-whole-file-state.mts', 'guard-read-whole-file-base.mts', 'guard-read-whole-file-constants.mts', 'guard-read-whole-file-heredoc.mts', 'guard-read-whole-file-rules.mts', 'guard-read-whole-file-size.mts', 'guard-read-whole-file-verbs.mts', 'guard-read-whole-file-spans.mts', 'guard-fresh-session-start-command.mts', 'guard-fresh-session-start-state.mts', 'guard-fresh-session-start-types.mts', 'guard-fresh-session-start-base.mts', 'guard-fresh-session-start-ticks.mts', 'guard-fresh-session-start-hold.mts', 'guard-fresh-session-start-mode.mts', 'guard-fresh-session-start-flow.mts', 'guard-fresh-session-start-banner.mts', 'guard-fresh-session-start-block.mts', 'guard-secret-value-command.mts', 'guard-secret-value-types.mts', 'guard-secret-value-state.mts', 'guard-secret-value-base.mts', 'guard-secret-value-words.mts', 'guard-secret-value-pairs.mts', 'guard-secret-value-text.mts', 'guard-secret-value-paths.mts', 'guard-secret-value-mask.mts', 'guard-secret-value-stores.mts', 'guard-secret-value-collect.mts', 'guard-secret-value-scan.mts', 'preferences-session-command.mts', 'preferences-session-types.mts', 'preferences-session-base.mts', 'preferences-session-consts.mts', 'preferences-session-paths.mts', 'preferences-session-docs.mts', 'preferences-session-needs.mts', 'preferences-session-marks.mts', 'preferences-session-shell.mts', 'preferences-session-seats.mts', 'preferences-session-push.mts', 'guard-stop-contract-command.mts', 'guard-stop-contract-types.mts', 'guard-stop-contract-io.mts', 'guard-stop-contract-runs.mts', 'guard-stop-contract-closes.mts', 'guard-stop-contract-credentials.mts', 'guard-stop-contract-patterns.mts', 'guard-ungated-commit-command.mts', 'guard-ungated-commit-types.mts', 'guard-ungated-commit-receipts.mts', 'docs-session-command.mts', 'docs-session-types.mts', 'docs-session-state.mts', 'docs-session-base.mts', 'docs-session-constants.mts', 'docs-session-store.mts', 'docs-session-record.mts', 'docs-session-start.mts', 'docs-session-ledger.mts', 'docs-session-seats.mts', 'docs-session-writes.mts', 'docs-session-hold.mts', 'docs-session-pretool.mts', 'docs-session-finish.mts', 'guard-web-command-types.mts', 'guard-web-command-constants.mts', 'guard-web-command-critical.mts', 'guard-web-command-forms.mts', 'guard-web-command-powershell.mts', 'guard-web-command-lines.mts', 'guard-web-command-effects.mts', 'guard-web-command-screen.mts', 'guard-web-command-command.mts', 'permission-park-types.mts', 'permission-park-constants.mts', 'permission-park-paths.mts', 'permission-park-git.mts', 'permission-park-effects.mts', 'permission-park-command.mts', 'permission-park-decide.mts', 'permission-park-shell.mts', 'permission-park-runbook.mts', 'guard-fresh-session-start-permissions.mts', 'guard-fresh-session-start-permissions-constants.mts', 'plan-status-wip.mts', 'plan-status-wip-store.mts', 'plan-time.js', 'plan-time-command.mts', 'plan-time-steps.mts', 'plan-time-constants.mts', 'plan-time-types.mts', 'guard-ungated-commit-wip.mts', 'guard-ungated-commit-wip-types.mts', 'guard-ungated-commit-wip-constants.mts', 'layout-plans.mts', 'layout-chain.mts', 'layout-variables.mts', 'layout-memory.mts', 'layout-docs-memory.mts', 'workspace-file-types.mts', 'workspace-file-checks.mts', 'workspace-file-legacy.mts', 'history-base.mts', 'history-start.mts']);
    const wired = new Set<string>();
    for (const [event, blocks] of Object.entries(stack))
        for (const block of blocks)
            for (const entry of block.hooks)
            {
                // The launcher shape is part of the contract: exec form, `node` itself with the script its first
                // argument - no shell, so Windows starts one process per hook and never a Git Bash console; a bare
                // script path needs the exec bit, which git carries into the plugin cache as committed.
                const m = entry.command === 'node' && Array.isArray(entry.args) ? String(entry.args[0] || '').match(/^\$\{CLAUDE_PLUGIN_ROOT\}\/stack\/hooks\/([a-z-]+\.js)$/) : null;
                if (!m)
                {
                    out.push(`the core's stack hooks run \`${[entry.command, ...(entry.args || [])].join(' ')}\` - every hook launches in exec form: command node, args ["\${CLAUDE_PLUGIN_ROOT}/stack/hooks/<file>"].`);
                    continue;
                }
                const file = (m[1] ?? '');
                wired.add(file);
                if (!fs.existsSync(path.join(ROOT, 'stack/hooks', file)))
                    out.push(`the core wires ${file}, which is not in stack/hooks/.`);
            }
    // The shell- and file-guard dispatchers run their guards in-process: a guard one lists is wired through it.
    if (wired.has(`${shellGuards.SELF}.js`))
        for (const guard of shellGuards.GUARDS) wired.add(`${guard}.js`);
    if (wired.has(`${fileGuards.SELF}.js`))
        for (const guard of fileGuards.NAMES) wired.add(`${guard}.js`);
    // So does history-session's Stop process, for the hooks that ride it (the turn build check, 2026-10-16).
    if (wired.has('history-session.js'))
        for (const rider of RIDERS) wired.add(`${rider}.js`);
    for (const file of fs.readdirSync(path.join(ROOT, 'stack/hooks')))
    {
        if (!/\.(js|mts)$/.test(file) || ENGINES.has(file) || wired.has(file)) continue;
        out.push(`stack/hooks/${file} is wired by nothing - add it to the installer's HOOKS table or name it an engine.`);
    }

    // The two gates belong to every wired hook, and to no engine.
    for (const file of wired)
    {
        const text = ((p) => [p, p.replace(/\.js$/, '-command.mts')].filter((q, i) => i === 0 || (q !== p && fs.existsSync(q))).map((q) => fs.readFileSync(q, 'utf8')).join('\n'))(path.join(ROOT, 'stack/hooks', file));
        if (!text.includes('STACK HOOK GATES'))
            out.push(`stack/hooks/${file} carries no stand-down gate - a plugin copy would fire beside a still-wired project copy.`);
        else if (file === `${shellGuards.SELF}.js` || file === `${fileGuards.SELF}.js`)
        {
            // Its guards gate themselves; its own gate is the copied-twin stand-down alone.
            const self = file.replace(/\.js$/, '');
            if (!text.includes(`yieldToCopiedTwin('${self}')`))
                out.push(`stack/hooks/${file} does not step aside for its copied twin - yieldToCopiedTwin('${self}').`);
        }
        // Options may follow the name (the dispatch guard's `{ setUp: false }`, M9); the name is what is held.
        else if (!new RegExp(`standDown\\('${file.replace(/\.js$/, '').replace(/[-]/g, '\\-')}'[,)]`).test(text))
            out.push(`stack/hooks/${file} names another hook in standDown() - the gate must name itself.`);
    }
    return out;
}

// 50. A preload's spelling is computed from the placement (2.1.0: every house skill is a project copy,
// so every house cite is bare - spike S6 measured a plugin seat's bare preload load the project copy),
// and a manual-only skill is never preloadable. This only checks that the files agree with it.
function lintAgentPreloads(): string[]
{
    let rows: ReturnType<typeof scopedFor>;
    try { rows = scopedFor(); }
    catch (err) { return [`the agent preloads could not be checked: ${errorMessage(err)}`]; }
    const findings: string[] = [];
    for (const r of rows)
    {
        if (r.problem) { findings.push(`agent preload: ${r.file} - ${r.problem}`); continue; }
        if (r.block !== r.wanted)
            findings.push(`agent preload: ${r.file} is not scoped to the placement - run \`npm run scope-preloads\``);
    }
    return findings;
}

// 49. The root plugin.json is GENERATED - the placement decides what the core ships - so a hand-edited path list,
// description or hook is drift. The catalog left this repo on 2026-11-14 (BRAND.catalog serves the `envoydev`
// marketplace and lists the core from here by its GitHub source), so a marketplace.json back at the root is a finding:
// Claude Code would read this repo as a second catalog and `--plugin-dir .` would see two manifests. `liveIn` is a parsed
// plugin manifest for a test; the lint reads the committed file.
export function lintMarketplaceEntries(liveIn?: Record<string, unknown>, root?: string): string[]
{
    const base = root || ROOT;
    const findings: string[] = [];
    let live = liveIn;
    let wanted;
    try
    {
        if (!live) live = JSON.parse(fs.readFileSync(path.join(base, '.claude-plugin/plugin.json'), 'utf8'));
        wanted = buildMod.buildEntries().find((e) => e.name === placeMod.CORE);
    }
    catch (err)
    {
        return [`the plugin manifest could not be checked: ${errorMessage(err)}`];
    }
    if (JSON.stringify(live) !== JSON.stringify(wanted))
        findings.push('.claude-plugin/plugin.json does not match the generated core entry - run `npm run plugin-manifest`; it is generated, never hand-edited');
    if (live && Object.prototype.hasOwnProperty.call(live, 'renames'))
        findings.push('.claude-plugin/plugin.json carries a `renames` key - a rename strands an install with no hooks and no skills (docs/plugin-cli-evidence.md S11, S16); update migrates a renamed id instead');
    if (fs.existsSync(path.join(base, '.claude-plugin', 'marketplace.json')))
        findings.push(`.claude-plugin/marketplace.json is back at the root - the catalog lives in ${BRAND.catalog}; list a plugin there, never here`);
    return findings;
}

// 47. The plugin manifest has to pass the CLI's own check. The CLI is not present everywhere (a CI image, a fresh
// clone), and a missing tool is reported as NOT RUN rather than laundered into a pass - the rule the stack applies to
// every other probe. Every warning of the manifest's own section counts, the one on a root CLAUDE.md included: this
// repo's own instruction file is AGENTS.md (2026-11-15), which the validator says nothing about, and a CLAUDE.md beside
// it would stop Claude Code reading AGENTS.md. The plugin-directory section below it (an icon, OS metadata files on
// disk) does not change the result and is not read. Claude Code 2.1.327 also prints a 'Provides:' block above it, one
// `\u276f` row per component the plugin ships (119 here) - a listing, never a warning, so the block is skipped: it opens
// at the `Provides:` line and closes at the first line that is neither blank nor a `\u276f` row, and a `\u276f` line
// anywhere else still counts.
const VALIDATE_ACCEPTED: RegExp[] = [];
export function validateFindings(text: unknown): string[]
{
    const out: string[] = [];
    const own = (String(text).split(/\n\s*Plugin directory checks/)[0] ?? '');
    let listing = false;
    for (const line of own.split(/\r?\n/))
    {
        if (/^\s*Provides:\s*$/.test(line)) { listing = true; continue; }
        const m = /^\s*\u276f\s+(.*)$/.exec(line);
        if (listing)
        {
            if (m || !line.trim()) continue;
            listing = false;
        }
        if (m && !VALIDATE_ACCEPTED.some((re) => re.test(m[1] ?? ''))) out.push(`\`claude plugin validate\` warns on the plugin manifest: ${m[1]}`);
    }
    return out;
}
function lintMarketplaceSchema(): string[]
{
    const out: string[] = [];
    try { rt.execCommand('claude', ['--version'], { stdio: 'ignore' }); }
    catch
    {
        console.log('lint-skills: the claude CLI is absent - `claude plugin validate` NOT RUN.');
        return out;
    }
    let text = '';
    try { text = String(rt.execCommand('claude', ['plugin', 'validate', ROOT], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }) || ''); }
    catch (err)
    {
        const failure: Record<string, unknown> = isObject(err) ? err : {};
        const said = (String(failure['stdout'] || '') + String(failure['stderr'] || '')).trim().split('\n').filter(Boolean).slice(-4).join(' | ');
        return [`\`claude plugin validate\` failed on .claude-plugin/plugin.json: ${said}`];
    }
    return validateFindings(text);
}

// The environment catalog (meta/environment.json) is the ONE list the three guided commands read
// for the settings.json `env` block - and the Node seed (scripts/install/settings.mts) is what
// actually seeds it. Unlike the frozen twins, settings.mts seeds most rows GENERICALLY, looping over
// this very catalog (applyEnv's absent-only pass) - so there is nothing to compare there, that
// direction is true by construction. The four rows it names LITERALLY - the two `written: true` keys
// it sets outside that loop, and the two DECISIONS (docs versioning, hooks-off) it special-cases by
// name - are the ones a rename can desync, so those are checked against the seed's own source text.
export function lintEnvironmentCatalog(catalog: EnvCatalog, seedSrc: string, migrations?: EnvMigrations | null, commandSrc?: Record<string, string>): string[]
{
    const out: string[] = [];
    // The three guided commands must READ the catalog, not a list typed into their prose - that is
    // the whole point of having one: a variable a release adds is asked about, shown and reconciled
    // without touching three command files.
    for (const [name, src] of Object.entries(commandSrc || {}))
    {
        if (!src.includes('meta/environment.json'))
        {
            out.push(`${name} does not read meta/environment.json - its environment step would go stale the next time a variable is added`);
        }
    }
    const rows = Array.isArray(catalog.env) ? catalog.env : null;
    if (!rows)
    {
        return ['environment.json has no `env` array - the guided commands would read an empty environment layer'];
    }

    const namedInSeed = new Set([...seedSrc.matchAll(/ALFRED_CODE_[A-Z0-9_]+/g)].map((m) => m[0]));
    const keys = new Set();
    for (const row of rows)
    {
        if (!row.key) { out.push('environment.json has a row with no `key`'); continue; }
        if (keys.has(row.key)) { out.push(`environment.json lists ${row.key} twice`); }
        keys.add(row.key);
        if (typeof row.default !== 'string') { out.push(`environment.json ${row.key} has no string \`default\` - the seed value and the walk's shown default come from it`); }
        if (!row.what) { out.push(`environment.json ${row.key} has no \`what\` - the walks print it, so a row without one cannot be asked about`); }
        if (Object.hasOwn(row, 'seed') && typeof row.seed !== 'boolean') { out.push(`environment.json ${row.key} has a \`seed\` that is not true or false - the installers skip a row only on \`seed: false\``); }
        // A row whose answer travels as its own installer flag (`flag`) is written by that flag, never by the seed.
        if (row.seed === false && row.ask && !row.flag) { out.push(`environment.json ${row.key} is never written (seed: false), so it cannot be asked - init would write the answer nowhere`); }
        if (row.written && !namedInSeed.has(row.key)) { out.push(`environment.json ${row.key} is marked written, but scripts/install/settings.mts never names it literally - the Node seed would never set it`); }
    }
    // The two DECISIONS are special-cased by literal key name, never fed through the generic loop -
    // both a catalog row and a mention in the seed's own source are required, or the special case
    // silently stops applying on one side.
    for (const key of ['ALFRED_CODE_DOCS_VERSIONING', 'ALFRED_CODE_HOOKS_OFF'])
    {
        if (!keys.has(key)) { out.push(`scripts/install/settings.mts special-cases ${key}, which environment.json does not list`); }
        if (!namedInSeed.has(key)) { out.push(`${key} is a catalog row, but scripts/install/settings.mts does not name it - the special case moved or was removed`); }
    }
    // init's install phase asks the `ask: true` rows on its environment screen, and the tool caps a call at four
    // questions; a row with `asked_with` rides along with another row's question. The screen goes in calls of four, the
    // second from init-env-more.md (2026-10-27, ALFRED_CODE_MAXIMUM_RUN_AGENTS), so past eight a question has no call.
    const asked = rows.filter(r => r.ask && !r.asked_with).length;
    if (asked > 8) { out.push(`environment.json asks ${asked} questions on init's environment screen - init asks them in calls of four, at most two calls (8 rows); fold one row into another with asked_with, or stop asking it`); }
    // A rename in migrations.json must land on a key the catalog owns, or validate would offer to
    // migrate a value into a variable nothing reads.
    for (const m of (migrations && migrations.migrations) || [])
    {
        const r = m.rename_settings_env;
        if (!r) { continue; }
        if (!keys.has(r.to)) { out.push(`migrations.json '${m.id}' renames ${r.from} to ${r.to}, which environment.json does not list`); }
        const row = rows.find(x => x.key === r.to);
        if (row && row.renamed_from !== r.from) { out.push(`environment.json ${r.to} does not record renamed_from '${r.from}' - validate reads it to spot the old spelling on disk`); }
    }

    return out;
}

export const paths = { ROOT, SKILLS_DIR, MANIFEST_JSON, AGENTS_DIR, CLAUDE_RULES_DIR };
export { hiddenChars, lintMcpToolNames, lintStaleMcpToolNames, lintServerFreeBodies };

if (process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === import.meta.filename)
{
    if (process.argv.includes('--print-realpath-pins'))
    {
        const pins = realpathPinsFor(repoTextFiles());
        process.stdout.write(Object.entries(pins).map(([file, n]) => `    '${file}': ${n},\n`).join(''));
    }
    else
    {
        blockingStdio();
        // After module evaluation: check 20 requires stack-graph.mts, which imports this module back, and a require of an
        // ES module that is still evaluating is a cycle error.
        Promise.resolve().then(main).catch((err: unknown) =>
        {
            process.stderr.write(`${err instanceof Error ? err.stack : String(err)}\n`);
            process.exit(1);
        });
    }
}
