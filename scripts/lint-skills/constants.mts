// The lint's paths, limits and named tables: the repo roots, the allowed non-skill tokens, the tool names, the reserved root names,
// the ask-template counts and the realpath pins. The patterns stand in constants-patterns.mts.
import path from 'path';

export const ROOT = path.resolve(import.meta.dirname, '..', '..');
export const SKILLS_DIR = path.join(ROOT, 'stack', 'skills');
export const MANIFEST_JSON = path.join(ROOT, 'meta', 'stack-manifest.json');
export const STACK_HTML = path.join(ROOT, 'docs', 'alfred-code.html');
export const AGENTS_TEMPLATE = path.join(ROOT, 'stack', 'AGENTS.template.md');
export const CLAUDE_RULES_DIR = path.join(ROOT, 'stack', 'rules');
export const PLUGIN_MARKETPLACE_URLS = new Set([
    'https://github.com/anthropics/claude-plugins-official',
    'https://github.com/jarrodwatts/claude-hud',
    'https://github.com/DietrichGebert/ponytail',
]);

// 15. A description over this many characters fails, a skill's and an agent's alike: every one is loaded into every session before a
// single message (check 33 sums them). It is the backstop: 15b caps an agent at 300 and 15c a skill at 160.
export const DESC_LIMIT = 1000;
// 15b. An AGENT description is capped far below check 15: the dispatcher's listing carries every enabled
// seat's description in the first call of every session (pilot 2, 2026-09-27: 13.5k chars for 30 seats).
// The description is the 'Use when...' sentence plus its 'Do NOT use' clause; the rest lives in the
// agent's body, which only a dispatched seat pays for.
export const AGENT_DESC_LIMIT = 300;
// 15c. A SKILL description is capped too, for the skill listing's own budget: Claude Code lists every
// model-invocable skill's description (with `when_to_use` appended) in every turn, within 1% of the
// context window - 8,000 chars on a 200K window - and past it drops whole descriptions, the trigger words
// with them (live check F3, 2026-09-29: '39 skills, 19901 chars > 8000'). The description is the trigger
// line - 'Use when' plus the strongest trigger phrases and one 'Not for' boundary; examples, version floors
// and 'Covers ...' lists live in the body's '## When to use' section. Manual skills are capped as well: the
// cap is one shape for every skill, and a flipped `disable-model-invocation` must not blow the budget.
export const SKILL_DESC_LIMIT = 160;

// The two decisions the seed special-cases by literal key name, never through its generic loop (check 58).
export const SEED_DECISIONS = ['ALFRED_CODE_DOCS_VERSIONING', 'ALFRED_CODE_HOOKS_OFF'];
// The AskUserQuestion tool caps a call at four questions, and init's environment screen goes in two calls (check 58).
export const MAX_ENV_QUESTIONS = 8;
// The rule loader's five parts hold 5 x 9,900 characters; the shipped pathless rules take about 29,800 of them, in at most
// four parts, and what the fourth leaves open is filled by a project's own rules - parts() cuts one at a line end rather
// than leave it out (check 73).
export const MAX_SHIPPED_RULE_PARTS = 4;
// 41. A reference over this many lines opens with its table of contents, inside the head.
export const LONG_REFERENCE_LINES = 100;
export const REFERENCE_HEAD_LINES = 15;
// 34. A sibling skill counts as named beside a pointer when it stands within this many characters before it.
export const POINTER_REACH = 160;
// 30. A capability sentence's proof stands within this many characters on either side of it.
export const PROOF_REACH = 800;

// The values Node's process.platform takes (nodejs.org/api/process.html#processplatform).
export const NODE_PLATFORMS = ['aix', 'darwin', 'freebsd', 'linux', 'openbsd', 'sunos', 'win32', 'android'];

// 30. The folders the capability sweep reads; 32. the folders the voice sweep reads, the two of them swept for hidden characters
// only, and a folder it leaves out: a RUN's own output is not shipped text - `setup-plugin/evals/results/` holds the eval report and
// its aggregate JSON, written by Claude Code with its own punctuation and re-dated on every run (gitignored for the same reason).
export const CAPABILITY_ROOTS = ['stack/rules', 'stack/hooks', 'scripts/install', 'setup-plugin'];
export const VOICE_ROOTS = ['stack', 'setup-plugin', 'meta', 'scripts', 'tests'];
export const HIDDEN_ONLY_ROOTS = ['scripts', 'tests'];
export const VOICE_SWEEP_SKIP = new Set(['setup-plugin/evals/results']);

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

// 60. The tags the inventory page renders; any other `<name>` in a row string is dropped by the browser.
export const PAGE_TAGS = new Set(['a', 'b', 'br', 'code', 'details', 'div', 'em', 'h2', 'h3', 'hr', 'i', 'kbd', 'li', 'ol', 'p', 'pre', 'small', 'span', 'strong', 'sub', 'summary', 'sup', 'table', 'tbody', 'td', 'th', 'thead', 'tr', 'ul']);

// The two umbrellas whose topic words also have a code home, quality-args.mts QUALITY_TOPICS (check 70b).
export const QUALITY_UMBRELLAS = ['capture-quality', 'loop-quality'];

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
    'allow-file',
    'allow-remote',
    'replace-registry-host',
    'allow-directory',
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

// 40. Every name in an agent's `tools:` allowlist must be a tool that exists. A dead entry is a
// SILENT no-op - the seat launches, the grant does nothing, and only a list where NOTHING resolves
// fails loudly - so a rename upstream or a typo here rots with no signal (the 2026-09-12 agents
// audit left `LSP` as an open verification item for exactly this reason: nothing in the repo could
// answer it). Verified against the Claude Code tools reference,
// https://code.claude.com/docs/en/tools-reference (fetched 2026-12-26): 'The tool names are the
// exact strings you use in permission rules'. `LSP` is in that table and is real. MCP grants are the
// documented `mcp__<server>`, `mcp__<server>__<tool>` and `mcp__<server>__*` shapes
// (https://code.claude.com/docs/en/sub-agents). Legacy spellings the reference no longer lists
// (`Task`, `MultiEdit`, `BashOutput`, `KillShell`, `SlashCommand`) are findings, not aliases.
export const TOOL_NAMES = new Set([
    'Agent', 'Artifact', 'AskUserQuestion', 'Bash', 'CodeHost', 'CronCreate', 'CronDelete', 'CronList', 'Edit',
    'EndConversation', 'EnterPlanMode', 'EnterWorktree', 'ExitPlanMode', 'ExitWorktree', 'Glob',
    'Grep', 'ListAgents', 'ListConnectors', 'ListMcpResourcesTool', 'ListPlugins', 'ListSkills', 'LSP', 'McpEvents', 'Monitor', 'NotebookEdit',
    'PowerShell', 'PushNotification', 'Read', 'ReadMcpResourceTool', 'ReadNotifications', 'RemoteTrigger',
    'REPL', 'ReportFindings', 'ScheduleWakeup', 'SearchMcpRegistry', 'SearchPlugins', 'SearchSkills', 'SendFeedback', 'SendMessage', 'SendUserFile',
    'ShareOnboardingGuide', 'Skill', 'SubagentHandback', 'SuggestConnectors', 'SuggestPluginInstall', 'SuggestSkills',
    'TaskCreate', 'TaskGet', 'TaskList', 'TaskOutput', 'TaskStop', 'TaskUpdate', 'TodoWrite',
    'ToolSearch', 'WaitForMcpServers', 'WebFetch', 'WebSearch', 'Workflow', 'Write',
]);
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
    'loop-quality': 6, 'task-implement': 11, 'task-build-from-scratch': 5,
    // capture-quality's run: one template per part state, the mixed ones, the mode, the projects and the description match's part pick.
    'capture-quality': 11, // R127: absent and unstamped ask apart
    // capture-awareness's router (2026-10-30): the chain's run ask and mode ask and the description match's part pick.
    'capture-awareness': 3,
    // stack audit 2026-10-20 row 13: task-solve's per-judgment ask, issue-diagnoser's 4a / 4c close, task-version-upgrade's
    // stamp-refused and hard-stop asks.
    'task-version-upgrade': 5,
    // stack audit 2026-10-20 agents #8: task-design's behaviour-change stop, task-verify-plan's keep-or-change and judgment-item asks.
    'task-design': 1, 'task-verify-plan': 2,
    // field-fixes W3.1: the commit checkpoint's commit, publish and asked-push asks, plus its findings ask and the push's findings ask.
    'habits-commit-checkpoint': 5,
};
export const ASK_FLOW_SKILLS = Object.keys(ASK_FLOW_TEMPLATES);
// The init / configure walk's layer asks are templates too (2026-09-29: a walk with whole-layer verdicts only left every
// per-row change to typing). Pinned per file like the flow skills, so a layer ask dropped back to prose goes red.
export const SETUP_ASK_TEMPLATES: Record<string, number> = {
    // +1: the mobile-control ask (2026-10-13).
    // +1: the plugin settings ask (audit 2026-10-21 commands T2-12).
    // -4: the MCPs layer's browser, engine, desktop and mobile-control asks, with the layer (the no-MCP stack, 2026-10-24).
    'setup-plugin/references/walk.md': 10,
    // the five asks of a line typed after a command's name (2026-12-27).
    'setup-plugin/references/typed-change.md': 5,
    // +1: screen B's compact-or-fresh-session ask (2026-10-14). The install phase of /alfred-code:init since setup merged
    // into it (2026-10-17).
    // +7: screen A's scope, root, profile and forge CLI asks (the GitHub CLI ask until 2026-10-23), step 2's permission mode, step 10's blockers and the
    // git-hygiene ask (audit 2026-10-21 commands T2-12). -1: the profile ask, with --space (the user's ruling of 2026-10-23).
    // -1: the forge CLI ask - the user picks their own tools (the user's report of 2026-11-10; --forge-cli stays for a hand run).
    // -1: screen B's data-root ask - the data root is always .alfred (the fixed root, 2026-11-11).
    'setup-plugin/references/init-install.md': 7,
    // +1: the agents ask (agent targets, 2026-12-20) - one multi-select template, read with the install file.
    // +2: configure's team-project asks, one at project scope and one at local scope (agents per developer, 2026-12-22).
    // +1: the one over an invalid own line, where Keep is not offered.
    // +1: the one over an invalid team value.
    'setup-plugin/references/agents-ask.md': 5,
    // The init ask, the configure ask, the two questions and the removal's second question.
    'setup-plugin/references/experience-ask.md': 5,
    // a child install's scope ask and its local-scope git-hygiene ask, read only on `child=yes` (workspace layering,
    // 2026-10-26 - init-install.md is already past the Bash output cap, so a standalone install carries neither).
    'setup-plugin/references/init-child.md': 2,
    // the role ask, its own call before screen A, read beside `workspace.js role --when init` (workspace roles and
    // variables D2, 2026-10-27 - init-install.md stays at its size pin).
    'setup-plugin/references/init-role.md': 1,
    // screen B's second call - the environment rows past the first four (ALFRED_CODE_MAXIMUM_RUN_AGENTS, 2026-10-27).
    'setup-plugin/references/init-env-more.md': 1,
    // the instruction files' place, one template per `instructions:` case - read by init's step 1 and configure's step 11
    // (2026-10-21); +3: the name, one per `instructions-file:` files= case (the user's ask of 2026-10-21, after 2.9.0);
    // +1: update's rename-first name ask for a never-asked .claude/CLAUDE.md install (the user's rulings of 2026-10-22).
    // +1: the CLAUDE.local.md ask over an AGENTS.md answer, never written over unasked (review 2026-10-23, finding 5).
    // +3: the place where the run serves Cursor - `none`, `claude` and `split`, each with the root marked.
    'setup-plugin/references/instructions-place.md': 11,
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
    // +1: step 9's git-versioning-over-ignored-docs ask, on the exit-3 line of variables.js set (kg-findings D9, 2026-12-19).
    // -1: step 10's pins ask, which moved with steps 10 and 11 into a file of their own (2026-12-27).
    'setup-plugin/commands/configure.md': 16,
    'setup-plugin/references/apply-selection.md': 1,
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
    // +1: the git hygiene ask of each updated child, after the cascade (field-fixes W4.3), so 7.
    'setup-plugin/references/update-workspace.md': 7,
    'setup-plugin/references/update-close.md': 3,
    // +1: the one ask about the children no answer covers yet, read by every walk's include call (workspace child stacks, 2026-11-25).
    'setup-plugin/references/workspace-include.md': 1,
    // audit 2026-10-21 commands T2-12: the prune confirm and the guard-hook adoption ask; uninstall's confirm; status's
    // area pick; init's machine-install ask.
    'setup-plugin/references/update-slow-path.md': 2,
    // +1: the unedited instruction-file seed's own delete question (the user's ask of 2026-10-23).
    // +1: the one confirmation of a line with item names (2026-12-27).
    'setup-plugin/commands/uninstall.md': 3,
    'setup-plugin/commands/status.md': 1,
    // +2: step 4's memory and navigation asks (spec P1 + P2, 2026-10-24). +1: the account's both-instruction-files ask
    // in a joined child (workspace layering, 2026-10-26). +1: the marketplace auto-update ask, once per account (U01 of the
    // 2026-11-03 usage audit). +2: step 4's docs memory template beside the default one, and the copy ask (memory P3,
    // 2026-11-04).
    'setup-plugin/references/init-bootstrap.md': 7,
    // validate's AGENTS.md check ask, 'Leave them' recommended and first (audit 2026-10-11, session 5e550050). +2: step 2's
    // detection confirm and its dispute follow-up, which was asked in plain text (audit 2026-10-21 commands T2-08).
    // +3: the layer and environment consent rounds and the install audit's high-row ask (T2-12).
    // +1: the layer round's second question for a user's own copies, 'Move mine aside' recommended and first (D5.2, 2026-12-19).
    // +1: step 9's judgment question, its row in the question (2026-12-28).
    'setup-plugin/commands/validate.md': 8,
};
// A reference init reads with ONE `cat` is held at its size: init-install.md passed the Bash output cap (2026-10-27), so
// a new screen-B call went into a reference of its own, and growing this file again would cut its tail off that read.
// The walk and the three typed-selection files are held under the 30,000 characters one Bash output shows.
export const SETUP_SIZE_PINS = {
    'setup-plugin/references/init-install.md': 30491, 'setup-plugin/references/walk.md': 29999,
    'setup-plugin/references/typed-change.md': 29999, 'setup-plugin/references/typed-init.md': 29999,
    'setup-plugin/references/typed-update.md': 29999,
};
// An option that tells the user to TYPE INTO OTHER returns only its label, so the text never arrives - the stop contract
// denies such an ask on its first send (guard-stop-contract-command.mts OTHER_RE). The templates taught exactly that ('say what
// changes in Other', 14 lines in 10 skills) and every flow run paid one denied round trip (audit 2026-10-20 C01). The
// regex is READ from the hook's own line, never copied, so the two cannot drift; null when the line is gone.
export const STOP_HOOK = path.join(ROOT, 'stack', 'hooks', 'guard-stop-contract-command.mts');
// 71. A test compares two paths through scripts/test-paths.mts (samePath / realLong), never a JS-resolver realpath
// (O1, burn-down 2026-11-04): Windows spells one folder several ways (a slash, a drive letter's case, CI's 8.3 temp
// RUNNER~1) and `fs.realpathSync` keeps the spelling it was handed, so such a compare went red on Windows only - 3.7.1's
// drive-less roots, bdf3b1c1's RUNNER~1. The calls already in the tree stay pinned per file (some meet a value production
// computes with the same resolver, so a blanket switch would break them); a file over its pin is a new call, a file under
// it lowers the pin. `node scripts/lint-skills.mts --print-realpath-pins` prints the table from the tree.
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
    'tests/guard-hooks.test.mts': 5,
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
