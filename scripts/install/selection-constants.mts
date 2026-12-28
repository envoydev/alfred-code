// The named values of the selection: the generated rules and files, the hook and rule exclusions, the items a release renamed
// or no longer offers, and the texts a re-spelling looks for.
import { BRAND } from './brand.mts';
import { AGENTS_DOC } from './docs-constants.mts';

// The rules a capture GENERATES into a project, by name - a list, never a prefix: the 2026-10-13 rename (the user's
// to-do: the alfred-project-* rules to alfred-*, the run book to alfred-project-awareness, agent capabilities to
// alfred-agent-awareness - three of which alfred-awareness replaced on 2026-10-16) left them beside the shipped alfred-*.md baseline, so a pattern would take one for the
// other. Keyed by the name the stack generated first (`baseline-project-<key>`, then `alfred-project-<key>`), which
// moveGeneratedRules carries forward; project-code-style is the code-style capture's (now /capture-awareness project-code-style) and never moved.
export const GENERATED_RULES = { 'agent-capabilities': 'alfred-agent-awareness', 'related-context': 'alfred-related-context', architecture: 'alfred-architecture', 'run-book': 'alfred-project-awareness' };
const GENERATED_RULE_NAMES = Object.keys(GENERATED_RULES) as (keyof typeof GENERATED_RULES)[];
// Newest legacy spelling first: a project holding both moves the newer file, and the older one is judged against it.
export const LEGACY_GENERATED: [string, string][] = GENERATED_RULE_NAMES.flatMap((key) => [[`alfred-project-${key}`, GENERATED_RULES[key]], [`baseline-project-${key}`, GENERATED_RULES[key]]]);
// The one awareness rule replaced three of them (the user's ruling of 2026-10-16): the capture-awareness script writes it,
// and an update writes it from the moved docs (docs-architecture.mts migrateAwareness). Its successors are named here for the text
// re-spell alone - the files are moved by migrateAwareness, never by moveGeneratedRules, since `alfred-project-awareness`
// is itself a current name there.
const AWARENESS_RULE = 'alfred-awareness';
export const AWARENESS_SUCCEEDS: Record<string, string> = { 'alfred-agent-awareness': AWARENESS_RULE, 'alfred-project-awareness': AWARENESS_RULE, 'alfred-related-context': AWARENESS_RULE };
// `alfred-preferences` is no generated rule since 2026-10-21: it ships, and a capture's copy is taken over by the library
// copy. `project-code-style` is no longer written (the code style is preferences/PROJECT-CODE-PREFERENCES.md, which
// docs-preferences.mts migratePreferences moves), but a copy the update kept as the project's own stays out of the read-back's picks.
export const GENERATED_FILES = new Set([...Object.values(GENERATED_RULES), AWARENESS_RULE, 'project-code-style', ...LEGACY_GENERATED.filter(([old]) => old.startsWith('alfred-project-')).map(([old]) => old)]);

// A generated, project-owned file is not a stack item: the captures rewrite those.
export const RULE_EXCLUDE = { test: (name: string): boolean => GENERATED_FILES.has(name) };
// docs.js / memory.js (retired) / handoff.js / layout.mts / workspace-file.mts / history.js / fresh-session.mts / shell-writes.mts / hidden-chars.mts / forge.mts /
// plan-status.js (PF1) are ENGINES, hook-prelude.mts the shared gate module and shell-guards.js / file-guards.js the dispatchers that run the picked shell
// and file guards - none is a hook item.
export const HOOK_EXCLUDE = /^(inject-code-style|docs|memory|handoff|layout|workspace-file|history|hook-prelude|fresh-session|shell-writes|hidden-chars|forge|plan-status|plan-time|quality-run|shell-guards|file-guards)$/;

// Workspace stage 4c: the rule loader and the config guard ride every selection that names hooks - no pick leaves them out.
// The one home of the list: selection-lines, stack-select and derive-state import it, so none loads selection.mts lazily for it.
export const LOCKED_HOOKS: string[] = ['rules-session', 'guard-config-protection'];

// The core (the hooks ride it) is never queued for a disable: a drop of it is refused before it gets there anyway.
export const NEVER_DISABLED = new Set([BRAND.core]);

// R109: plugins the stack once offered and no longer does, each with the release that dropped it. NOT a
// retirement: each belongs to another marketplace, so no run installs, refreshes, disables or
// uninstalls one - an installed copy is the user's own.
export const FORMER_PLUGINS = { superpowers: '2.0.0' };

// The category word of a selection line, to its key in the manifest's `renamed` map.
export const RENAMED_KIND: { skill: 'skills'; agent: 'agents'; rule: 'rules'; mcp: 'mcps'; hook: 'hooks' } = { skill: 'skills', agent: 'agents', rule: 'rules', mcp: 'mcps', hook: 'hooks' };

// The awareness docs an update re-spells beside the generated rules: the capture writes them, so they name the stack's
// own skills and docs root too - the run book under either name (the 2026-10-29 split renamed it), never the user's own
// USER-AWARENESS.md, which the stack never writes. AGENTS_DOC is the inventory, the one that names the seats.
export const AWARENESS_DOCS = [AGENTS_DOC, 'PROJECT-INFO-AWARENESS.md', 'RUN-AND-DEBUG-AWARENESS.md', 'PROJECT-AWARENESS.md', // the run book's legacy name
    'RESOURCES-AWARENESS.md', 'RELATED-PROJECTS-AWARENESS.md'];

// The inventory's two desktop rows, each with the call the 'no guard' claim stands behind.
export const DESKTOP_CALLS: readonly (readonly [string, string])[] = [
    ['- `windows-desktop` - ', '`App`\'s `launch_executable` mode starts any program'],
    ['- `macos-desktop` - ', '`Shell` runs any command'],
];
