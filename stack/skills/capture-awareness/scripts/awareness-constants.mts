// awareness-constants.mts - the named values of awareness-state-command.mts: the doc names, the budgets, the rule path and the closed sets.
import path from 'node:path';
import type { DocKind, MapHome } from './awareness-types.mts';

export const SKILL_DIR = path.resolve(import.meta.dirname, '..');
// The agents reference is the ONE home of the doc's copy target, the stamped usage policy and the routing map;
// SKILL.md holds the rule's copy target.
export const AGENTS_REF = 'references/agents.md';
export const AWARENESS_DIR = 'awareness';
export const AGENTS_DOC = 'AGENTS-AWARENESS.md';
export const INFO_DOC = 'PROJECT-INFO-AWARENESS.md';
export const RESOURCES_DOC = 'RESOURCES-AWARENESS.md';
export const RELATED_DOC = 'RELATED-PROJECTS-AWARENESS.md';
export const USER_DOC = 'USER-AWARENESS.md';
export const MAP_DOC = 'ARCHITECTURE-AWARENESS.md';
// The map's home as the docs engine reads it (docs-repo.mts mapDomain): architecture/ while only it holds the map or its block,
// else awareness/ - so a provisional ORIENTATION.md alone leaves the map absent at the old home.
export const MAP_HOMES: Record<MapHome, string[]> = { awareness: [MAP_DOC, 'ARCHITECTURE-ORIENTATION-AWARENESS.md'], architecture: ['ARCHITECTURE.md', 'ORIENTATION.md'] };
// The run book's two names: RUN-AND-DEBUG-AWARENESS.md since the 2026-10-29 split, PROJECT-AWARENESS.md before an update
// renames it - the first that exists, else the first (layout.mts runBookKey answers the same; a test holds them equal).
export const RUN_BOOK_NAMES: [string, string] = ['RUN-AND-DEBUG-AWARENESS.md', 'PROJECT-AWARENESS.md'];
// The project part's byte budgets (spec 1.4): warned past, never trimmed.
export const BUDGETS: Record<string, number> = { [INFO_DOC]: 2000, [RESOURCES_DOC]: 1500, [USER_DOC]: 4000 };
export const RULE_REL = '.claude/rules/alfred-awareness.md';
// The rules the awareness rule replaces (the user's ruling of 2026-10-16: one rule of @ imports), each removed by --rule
// once what it pointed at is imported - the run book under either name - or, for the architecture marker, once the
// map's line is written (2026-10-29); the 1.x project-capabilities rule went the same way before them.
export const MAP_LINE_COVERS = 'map line';
export const SUPERSEDED_RULES: [string, string[]][] = [
    ['alfred-agent-awareness.md', [AGENTS_DOC]],
    ['alfred-project-awareness.md', RUN_BOOK_NAMES],
    ['alfred-related-context.md', [RELATED_DOC]],
    ['alfred-architecture.md', [MAP_LINE_COVERS]],
    ['baseline-project-capabilities.md', [AGENTS_DOC]],
];
// The orchestration skills that carry NO `disable-model-invocation` by design, so the architecture, code-quality
// and coverage loops can invoke them - they belong with the slash-only set in the rule, marked as the exception.
export const MODEL_INVOCABLE_BY_DESIGN = new Set(['capture-awareness', 'capture-quality']);
// The record registers the browser server once per engine (`playwright-chrome`, ...), the upstream docs once as
// `playwright`: every name maps to the one routing row.
export const PLAYWRIGHT_SERVER = /^playwright(?:-(?:chrome|msedge|firefox|webkit))?$/;
export const CORE_PLUGIN = 'alfred-code';
export const SEAT_ROLES = ['-solution-designer', '-implementer', '-verifier'];
export const REQUIRED_HEADINGS = ['## Orchestration skills', '## Subagent seats', '## MCP routing'];
// How bad a doc's state is: a part reads as the worst of its docs.
export const DOC_RANK: Record<DocKind, number> = { current: 0, stale: 1, unstamped: 2, absent: 3 };
export const DOCS_ENGINE_TIMEOUT_MS = 30_000;
export const MCP_LIST_TIMEOUT_MS = 45_000;
