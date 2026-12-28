// The lint's patterns: what a cite, a directive, a capability claim, a retired name, a moved place and an old file name look like.
// 6 + 18. A backticked hyphenated token of either case, so a real name in PascalCase is checked too; 13. an agent cites in lower case.
export const NAME_TOKEN = /`([A-Za-z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+)`/g;
export const AGENT_CITE = /`([a-z][a-z0-9]*(?:-[a-z0-9]+)+)`/g;
// 14. The false label alone: an honest 'Adapted from' or a third-party notice passes.
export const VENDORED_LABEL = /\bvendored from\b/i;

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
export const CAP_NOUN = /(deny (list|rule)|denial|permission|PreToolUse|PostToolUse|SessionStart|UserPromptSubmit|Stop hook|matcher|settings\.json|additionalContext|subagent|\.mcp\.json|allowlist)/i;
export const CAP_VERB = /(reaches|does not reach|never reaches|blocks|does not block|cannot|is not consulted|expands|does not expand|takes effect|inherits|does not inherit|propagates|never fires)/i;
export const CAP_PROOF = /\b(measured|replayed|reproduced|probed|verified|confirmed|proven|proved)\b/i;
// The files the capability sweep and the voice sweep read, and those the retired-name check reads.
export const CAPABILITY_SWEEP_FILE = /\.(md|js|mts|sh|ps1)$/;
export const VOICE_SWEEP_FILE = /\.(md|js|mts|sh|ps1|json|ya?ml)$/;
export const STACK_TEXT_FILE = /\.(md|mdc|js|mts|json|sh|ps1|ya?ml|txt)$/;

// 55. An event field spliced into a run script.
export const WORKFLOW_EVENT_SPLICE = /\$\{\{\s*github\.(event\.|head_ref)[^}]*\}\}/;
// 40. The documented grant shapes of an MCP server's tools.
export const MCP_GRANT = /^mcp__[a-z0-9][a-z0-9_-]*(?:__(?:\*|[A-Za-z0-9_-]+))?$/;

// 25. A load verb in the token's own sentence makes a cite a directive.
// `re-enter` / `re-invoke` are the flow twins' spelling ('re-enter `x`' measured unflagged in three
// always-on skills). `run` / `runs` / `see` were tried and rejected: 'Run migrations (mechanics in
// `x`)' and 'see `x`' are pointers, and the trial flagged 11 of them for zero directives.
export const LOAD_VERB = /\b(?:load|loads|invoke|invokes|reach for|pull in|add|consult|open|re-enter|re-invoke)\b/i;
// 35. A load verb is not the only shape a directive takes. Five more route the reader BY NAME with
// no verb at all, and the 2026-09-12 audits measured them walking straight past this scan: a
// `Companions:` list in a description (dotnet-architecture-tests:3, postgres:3), a `Points at ...`
// routing line (devops:3, ionic-security:3), a `routes to` / `routes through` sentence
// (a quality loop's body, four resolver seats named in an ALWAYS skill), a
// `hands off to` / `dispatches` hand-over, and a `that mechanism is x` pointer. Each one tells the
// reader which artifact owns the next step, which is a directive whatever the verb - and each one
// names something most installs do not have. `routes to` is included beside the brief's
// `routes through` because the measured miss uses it.
export const DIRECTIVE_SHAPE = /(?:\bcompanions?(?:\s+skills?)?\s*:|\bpoints?\s+at\b|\broutes?\s+(?:to|through)\b|\bthat\s+mechanism\s+is\b|\bhands?\s+off\s+to\b|\bdispatch(?:es|ed|ing)?\b)/i;
// 35b. The verb can also come AFTER the name, and the scan above only ever read the text BEFORE
// it - so two live directives walked straight past: 'belongs to `x` ... load both alongside this'
// and 'is owned by `x`; reach for it'. Both name a skill the citing install can lack. The trailing
// form is deliberately NARROW - the verb must be followed by a back-reference (both / it / them /
// the pair) rather than a fresh object - because a plain trailing verb turns every pointer into a
// directive ('mechanics live in `x`. Load the migration tool' is two different artifacts), and the
// pointer-versus-directive line is the whole thing this scan protects.
export const TRAILING_DIRECTIVE = /\b(?:load|loads|invoke|invokes|reach for|pull in|consult|re-enter|re-invoke)\s+(?:both|it|them|that one|those|the (?:one|pair|two)\b)/i;
export const AVAILABILITY_GUARD = /\b(?:in (?:your|the) skill list|not installed|never installed|is absent|are absent|installed only (?:where|when|if)|(?:when|where|if) installed)\b/i;
// A blanket guard covers every cite in its file, and it must be DELIBERATE: an explicit
// '**Availability**' callout carrying a guard phrase. The earlier form also accepted any
// line pairing a guard phrase with a common word ('every', 'rows', 'below'), which silenced
// 13 of 263 files by accident - the architecture capture's SKILL.md among them, the very
// file whose unguarded cite produced the measured 'Unknown skill' error. Proven by mutation:
// a fresh unguarded load directive added to a blanketed file was not flagged.
export const AVAILABILITY_BLANKET = /\*\*Availability\b/;
// 37. The clause that says what a named plugin gives, opening straight after the name or closing straight before it.
export const CLAUSE_AFTER = /^\s*[-:(]\s*\S[^\n]{11,}/;
export const CLAUSE_BEFORE = /\s-\s[^-]{12,}$/;

// 56. A retired plugin's NAME does not outlive the plugin in shipped text. The seats kept its
// disciplines inline under house terms; a leftover name points a seat at a plugin no install
// carries, and the interaction rule already bans its code markers.
export const RETIRED_TERMS = [
    { name: 'ponytail', re: /\bponytail/i, use: "the house terms are 'build lean' / 'question the need' / 'over-build review'" },
    // 2.0.0 (the plugins audit, 2026-09-26): two third-party picks no install used.
    { name: 'security-guidance', re: /\bsecurity-guidance\b/i, use: 'what took its place is `/security-review`, the security-auditor seat and the commit checkpoint\'s security half' },
    { name: 'claude-md-management', re: /\bclaude-md-management\b/i, use: 'what took its place is the AGENTS.md skill in the core (habits-adjust-agents-md)' },
];

// 57. The pattern is assembled from parts so this file never spells the name it looks for.
const OLD = ['claude', 'stack'];
export const LEGACY_NAME = new RegExp(`${OLD.join('[-_ ]?')}|${OLD[0]}_DOCS_PATH`, 'gi');

// 65. A skew-window read passes in code; the move map, the migration, the tests, the history, the evidence, a dated report and the
// retired-text fixtures name the old homes on purpose.
export const OLD_LOCATION_EXEMPT = /^stack\/hooks\/layout(-plans)?\.mts$|^scripts\/install\/docs(-(preferences|architecture|domains|root|keys|constants|respell))?\.mts$|\.test\.(js|mts)$|^setup-plugin\/references\/update-history\.md$|^docs\/.*-evidence\.md$|^docs\/[^/]*-\d{4}-\d{2}-\d{2}\.md$|^docs\/superpowers\/|^scripts\/fixtures\//;

// 74. The variables file's old name. The patterns are built from DOT_OLD, assembled from parts the way check 57 does for the 1.x
// name: the technique only keeps this file's own lines clean, it is no way past the check.
const DOT_OLD = '\\.' + 'variables';
export const OLD_VARIABLES_NAME = new RegExp(`(^|[^\\w.])${DOT_OLD}\\b`);
export const OLD_VARIABLES_EXEMPT: Readonly<Record<string, RegExp>> = {
    'stack/hooks/layout-variables-json.mts': new RegExp(`^export const OLD_VARIABLES_(?:FILE|LEDGER) = '${DOT_OLD}';$`),
    'scripts/install/stamp-ledger.mts': new RegExp(`^const OLD_VARIABLES_LEDGER = '${DOT_OLD}';$`),
    'scripts/install/variables-convert.mts': new RegExp(`^export const BACKUP_NAME = '${DOT_OLD}\\.bak';$`),
};
export const OLD_VARIABLES_BACKUP = new RegExp(`${DOT_OLD}\\.bak(?:\\.\\d+)?(?!\\w)`, 'g');
export const COMMENT_LINE = /^\s*(?:\/\/|\/\*|\*)/;

// 74b. The docs in scope, those out of it, the Records, the phrase a walk uses where the update converts the file, and a bench
// scaffold's one line.
export const OLD_VARIABLES_DOCS_SCOPE = /\.(?:md|json|html|sh)$/;
export const OLD_VARIABLES_DOCS_OUT = /^(?:tests|docs\/superpowers)\/|^scripts\/fixtures\/command-scripts\/(?:older-install|bodies)\//;
export const OLD_VARIABLES_DOCS_RECORD = /^docs\/(?:[^/]*-evidence|workspace-layering-matrix)\.md$/;
export const OLD_VARIABLES_PHRASE = new RegExp(`the old variables file \\(${DOT_OLD}\\)`, 'g');
export const OLD_VARIABLES_SCAFFOLD = /^meta\/skill-comply\/[^/]+\/scaffold\.sh$/;
export const OLD_VARIABLES_SCAFFOLD_LINE = new RegExp(`^OLD=\\.alfred/${DOT_OLD}$`);
export const UPDATE_HISTORY = 'setup-plugin/references/update-history.md';
export const UPDATE_HISTORY_ENTRY = "## after 3.28.0 - the stack's variables move to variables.json";
// The 3.29.0 entry's own shapes, stripped inside the entry only: the lead of the bullet on a file left beside
// variables.json, and the rollback command.
export const UPDATE_HISTORY_ENTRY_SHAPES = [
    new RegExp(`^- A \`${DOT_OLD}\` left beside \`variables\\.json\` \\(`),
    new RegExp(`^- To go back to 3\\.28\\.0: \`mv <data root>/${DOT_OLD}\\.bak <data root>/${DOT_OLD}\`, then install 3\\.28\\.0\\.$`),
];

// 72. A file cited under the machine-local docs/superpowers/.
export const SUPERPOWERS_CITE = /(?<![\w./-])docs\/superpowers\/(?:specs|plans|sdd)\/(?:[\w.-]+\/)*[\w.-]+\.md/;

// 75. The ways a text hands the user a `!` command; a prohibition and shell negation do not match.
export const BANG_HANDOFF = [/`! <[^`]*>`/, /\b(?:type|types|paste|pastes|enter|send)\b[^.\n]{0,80}`!(?:`| [^`]+`)/i, /`!`[^.\n]{0,20}\bprefix\b[^.\n]{0,30}\b(?:runs|session)/i, /\bprefix\w*\s+(?:it|them|the command)\s+with\s+`!/i,
    /\b(?:run|give|tell|ask)\b[^.\n]{0,80}`! (?!-)[^`]+`/i, /`!`[^.\n]{0,20}\bbefore\b[^.\n]{0,20}\bcommand\b/i];

// 70. The doc paths capture-quality moved, no skill name and so kept literal.
export const RETIRED_QUALITY_PATHS: [RegExp, string][] = [
    [/(?<![\w-])COVERAGE\.md/g, '`COVERAGE-QUALITY.md`'],
    [/test-coverage\/COVERAGE/g, '`quality/COVERAGE-QUALITY.md`'],
    [/`[^`\n]*(?<![\w-])test-coverage\/[^`\n]*`/g, '`quality/COVERAGE-QUALITY.md` and `quality/coverage-raw/`'],
];
// The awareness merge (2026-10-29) renamed FILES, which neither the skill tokens nor lint 65's docs-root paths reach: the
// map's two root files, the run book and the retired marker rule, each 'use' text its new name. A bare name right after
// `architecture/` is the folder token's, so a path is flagged once. These tokens alone are exempt by lint 65's files, the
// skew window's two-name readers and the scored transcripts, and by the word 'legacy' on the line or JSON value in any
// file (spec 2.3) - the seat lines name the old home on purpose.
export const RETIRED_AWARENESS_FILES: [RegExp, string, string][] = ([
    [/(?<![\w-])(?<!architecture\/)ARCHITECTURE\.md/g, '`awareness/ARCHITECTURE-AWARENESS.md`'],
    [/(?<![\w-])(?<!architecture\/)ORIENTATION\.md/g, '`awareness/ARCHITECTURE-ORIENTATION-AWARENESS.md`'],
    [/(?<![\w-])PROJECT-AWARENESS\.md/g, '`awareness/RUN-AND-DEBUG-AWARENESS.md`'],
    [/(?<![\w-])architecture\/ARCHITECTURE(?![\w-])/g, '`awareness/ARCHITECTURE-AWARENESS`'],
    [/(?<![\w-])architecture\/ORIENTATION(?![\w-])/g, '`awareness/ARCHITECTURE-ORIENTATION-AWARENESS`'],
    [/(?<![\w-])alfred-architecture\.md/g, '`alfred-awareness.md`'],
] satisfies [RegExp, string][]).map(([re, use]): [RegExp, string, string] => [re, use, 'file']);
export const RETIRED_FILE_EXEMPT = new RegExp([OLD_LOCATION_EXEMPT.source, '^stack/mcp/data-root\\.mts$', '^stack/skills/mode-output-scoring/scripts/scorecard(-command\\.mts|-constants\\.mts|\\.js)$', '^stack/skills/mode-output-scoring/references/outputs\\.md$',
    '^stack/skills/capture-awareness/scripts/(awareness-[a-z-]+\\.mts|awareness-state\\.js)$', '^scripts/scan-evidence(-command\\.mts|\\.js)$', '^meta/conformance\\.json$', '^meta/skill-comply/[^/]+/fixtures/'].join('|'));
export const RETIRED_QUALITY_EXEMPT = /^stack\/hooks\/layout(-plans)?\.mts$|^setup-plugin\/references\/update-history\.md$|\.test\.(js|mts)$|^tests\/install-renames-fixture\.mts$|^scripts\/fixtures\/|^docs\/.*-evidence\.md$|^docs\/[^/]*-\d{4}-\d{2}-\d{2}\.md$|^docs\/superpowers\/|^scripts\/lint-skills\.mts$/;
export const RETIRED_QUALITY_WORDS = /older copy|renamed|retired|\blayout\b|legacy/i;
const RETIRED_MANIFEST_KEYS: readonly unknown[] = ['renamed', 'renamedTopics', 'retired'];
export const RETIRED_QUALITY_JSON: Record<string, (at: unknown[]) => boolean> = {
    'meta/stack-manifest.json': (at) => RETIRED_MANIFEST_KEYS.includes(at[0]),
    'meta/conformance.json': (at) => at[0] === 'matchers' && at[1] === 'review_load' && at[2] === 'text_match',
};

// 71. The files the realpath check reads: a test, and a shared fixture.
export const REALPATH_TEST_FILE = /(?:\.test\.[cm]?[jt]s|-fixture\.mts)$/;
