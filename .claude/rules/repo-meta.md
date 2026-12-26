---
paths:
  - "meta/**"
  - "scripts/lint*"
  - "scripts/lint*/**"
  - "scripts/build-*"
  - "scripts/build-*/**"
  - "scripts/analyze-usage*"
  - "scripts/analyze-usage*/**"
  - "scripts/scan-evidence*"
  - "scripts/scan-evidence*/**"
  - "scripts/skill-comply*"
  - "scripts/skill-comply*/**"
  - "scripts/plugin-*"
  - "scripts/plugin-*/**"
  - "scripts/gate*"
  - "scripts/gate*/**"
  - "scripts/session-surface*"
  - "scripts/session-surface*/**"
  - "scripts/profile-fixture*"
  - "scripts/profile-fixture*/**"
  - "scripts/skill-headings*"
  - "scripts/skill-headings*/**"
  - "scripts/git-hooks/**"
  - "tests/lint*"
  - "tests/build-*"
  - "tests/analyze-usage*"
  - "tests/scan-evidence*"
  - "tests/skill-comply*"
  - "tests/plugin-*"
  - "tests/gate*"
  - "tests/session-surface*"
  - "tests/profile-fixture*"
  - "tests/skill-headings*"
---

# meta/ and the repo scripts

What each meta file owns and what the repo-level scripts (lint, usage analysis, evidence scan) do. Moved here verbatim from the repo `AGENTS.md` so it loads only when you edit these files.

- `meta/` - never installed:
  - `meta/probes/` - host-behaviour probes against a local stand-in, never installed, re-run on a new Claude Code release.
  - `shared-rules.json` pins every deliberate multi-home rule (owner + marker-pinned copies); the lint
    goes red when a copy's marker breaks.
  - `stack-graph.json` - generated dependency graph read by `stack-select.js`; regenerate with
    `npm run graph` (lint fails when stale).
  - `plugin-entries.json` - the GENERATED core entry, computed by `scripts/build-marketplace.mts` from
    the placement rule in `scripts/plugin-placement.mts`: the core is the router skill and
    every stack hook; every stack skill and every seat is library (seats left the core on 2026-11-23). Regenerate with `npm run plugin-manifest` (which writes the root `.claude-plugin/plugin.json` too); lint
    checks 44 and 45 fail when the file is stale, a second plugin appears, or an item has no home or
    two. The 2.0.0 and 2.2.0 renamed MCP ids were listed as RETIRED aliases through 2.2.0; from 2.2.1 (the user's
    ruling of 2026-10-06) none is (the MCP prune drops each from the live file, lint 49 names one still there), and
    update still migrates an install that holds one. No MCP id is listed since 2.10.1 (`scripts/build-marketplace.mts` writes the core entry alone). No `renames` key - a rename strands an install
    (`docs/plugin-cli-evidence.md` S11); lint 49 fails on a `renames` key or an
    `alfred-code-hooks` entry.
  - `evals/library/` - one `claude plugin eval` case per stack profile, graded `arm: both`, plus the
    three `size-first-*` cases of `task-solve` (2.1.4 - a library skill only the bundle carries);
    `npm run eval-bundle -- <out>` puts the core and the whole library into ONE plugin named
    `alfred-code` so the eval CLI can load a library item, with the `scripts/`, `meta/`, `stack/` and
    `setup-plugin/references/` trees at the core's own relative paths, so every
    `${CLAUDE_PLUGIN_ROOT}/...` a bundled body names resolves. The core's own cases
    (`setup-plugin/evals/`) run against `build-eval-bundle.js --core <out>` - the core alone, these cases as its
    `evals/` - as a path target with `--allow-tools 'Bash(node:*)'`, never `setup-plugin/` alone (its plugin root holds
    no `scripts/`, and the `alfred-code@envoydev` id resolved it on 2.1.317 - D7). The run is billed.
  - `environment.json` - the ONE list of settings.json `env` values the stack owns; adding a variable is
    one row plus the seed's own (lint check 58 - not check 27, which is the `suggests:` removal
    check below).
  - `recommendations.json` - seeds + the never-flag `general` list (project-conditional opt-ins, e.g.
    `related-project-analyzer`: addable, never seeded or re-added); its
    `notes` give an opt-in row nothing selects its walk-table why.
    `unless_enabled` (`{ "<plugin>": ["<plugin that replaces it>"] }`, a name matches under any marketplace) leaves an
    `always.plugins` entry out of the recommendations while the named plugin is enabled in the user, project, local or
    managed settings - today `claude-hud` where `alfred-mods` is on; `unless_enabled_why` gives each one's reason, and
    one with none says only which plugin is enabled. The managed tier is read as Claude Code combines it (the server
    cache under 24 hours, MDM, the files, HKCU - the first that holds a key wins unless one sets
    `managedSourcesBehavior: "merge"`; `session-status.mts managedPlugins`), MDM and the registry on the installer's
    reads only; `stack-select.js --managed-file <f>` makes that file the whole tier, the tests' seam. `stack-select.js` applies it once, on every `--recs`
    read (`scripts/recs-conditions/`): the table marks the row `-` and prints the reason, and `--redundant` lists an
    installed one. Update never removes it.
  - `evidence.json` - need-signals `scripts/scan-evidence.js` matches against manifests; evidence rows
    arrive pre-selected, absence is advisory, evidence never creates a `required` lock.
  - `plugin-settings.json` - recommended config for INSTALLED plugins, applied by
    `scripts/plugin-settings.js`: walks report and ask in the plugins layer turn, apply after install;
    add-only by default (`--replace` overwrites); each row names the verified plugin VERSION (lint 28).
  - `mcp-pins.json` / `mcp-tools.json` - each KNOWN server type's pinned version and its tool names at that pin, the
    data `tool-adapters.json`'s built copy folds in (the stack ships no server since 2.10.1, so nothing launches at a
    pin), both written only by `node scripts/refresh-mcp-pins.mts --write`.
  - `skill-headings.json` - GENERATED by `npm run skill-headings` (`scripts/skill-headings.mts`): per skill folder
    name, a 16-hex sha256 of every SKILL.md heading (`name` + `description`) the stack has shipped, read from git
    history (`stack/skills/` and the older top-level `skills/`) plus the working tree, append-only. The installer's
    M3 claim and `library-check.js`'s `unrecorded` row read it to know an older stack copy from a project's own skill;
    lint check 64 fails when a current heading is missing, so run it after any description change.
  - `rule-openings.json` - GENERATED by `npm run rule-openings` (`scripts/install/rule-openings.mts`): per rule file
    name, a 16-hex sha256 of every opening line (the first non-blank line after the frontmatter) the stack has shipped,
    append-only - the rule twin of `skill-headings.json`. The installer's `ruleClaim` takes over a pre-stamp stack rule
    copy whose opening is listed (audit 2026-10-20 C23: two stack rules sat as the user's own across 2.2.0-2.5.0);
    `tests/rule-openings.test.mts` fails when a current opening is missing, so run it after a rule's first line changes.
  - `tool-adapters.json` - hand-edited, the one home of each known MCP server type (how a registration is recognised, the
    tools that serve each job, the ones that edit or act outward) and each job's defaults; `npm run tool-adapters`
    (`scripts/tool-adapters.mts`) builds the copy the capture skill and the hooks read,
    `stack/skills/capture-preferences/scripts/tool-adapters.json`, with each type's pinned version and tool list folded
    in from `mcp-tools.json` (check 66 fails a stale copy).
  - `seat-tools.json` - hand-edited, the one home of what each seat holds (`Read`, `<server>:<tool>`, `<server>:*`,
    `<server>:!<tool>`); the seats' `tools:` / `disallowedTools:` lines are its output (`scripts/seat-tools.mts`, check 63).
  - `model-prices.json` - the list prices `analyze-usage.js` bills its cost row from, with the source page and
    fetch date inside; refreshed from that page, never from memory (a unit test pins the page's multipliers). It
    keeps every row the page prices, retired ones included, and every model in `model-windows.json`, so a model with
    no row is reported 'not on the pricing page (fetched <date>)', never guessed (2.1.6 K3).
  - `judgment.json`, `migrations.json` - existence-detected retirements of GENERATED artifacts plus the
    `env` RENAMES the env pass applies every run (order pinned as `env-pass-order`). A renamed key is read
    under its old spelling as fallback until every install has it; the 1.x spellings are past that point
    and read nowhere (the user's ruling of 2026-10-07: every install had moved across).
  Commands reach `meta/` through the run's snapshot (`$TMP/repo/meta/`), never `${CLAUDE_PLUGIN_ROOT}`.
- `scripts/collect-session.js` - one session's stores into a bundle beside its transcript copy, one `collected.json` row per `scripts/collect-stores.mts` STORES row (never a secret file; text stores only where git ignores `--out` or on `--allow-tracked`), run by `capture-usage-report` and `/repo-audit-usage` before the analyzer.
- `scripts/lint-skills.mts` - the parity lint. `scripts/analyze-usage.js` - offline token/tool report over
  a session transcript (+ `subagents/`), with an EFFICIENCY scorecard (one measured number per practice);
  it reads `PowerShell` and `Monitor` as the shell route, writes with `--out <file>` (never a `>` redirect), and
  `--check-report <file>` re-reads a finished report, printing every judgment number that cites no
  machine row of that same report (judgment lines only, an ISO date never read as a locator - 2.1.7), and every judgment
  line saying a table printed nothing ('none printed', 'no rows', 'nothing flagged') while the key row (a count above 0)
  or column table it names has rows (audit 2026-10-20 C40). A slash run of a
  manual-only skill counts as a skill run, its body read from the expansion's `Base directory for this skill:` row. Its rollup skips the live session (`CLAUDE_CODE_SESSION_ID`,
  `--exclude-session <id>`) and counts a plugin only where a registry record reaches or it was used.
  With no path named it reads the USAGE SCOPE (`scripts/usage-scope.mts`, W2 of 3.11.0): at a workspace root the root
  and every project joined below it, anywhere else the project it runs in - each transcript kept by the folder it was
  started in (`startFolderOf`, the head only), a rollup with a `project` column and one `SUBTOTAL` per project, one
  inventory block and one advisory row per project, a project's probe lines from its own ledger folders, and a
  `left out:` line for an ignored, gone or elsewhere-joined child; `--scope` prints just those lines for the skill and
  status, and a named file or folder is read whole as before. The collector's `context.json` lists a key a member's
  `variables.json` answers with that member's `rel` as its `from`.
  `scripts/agents-md-check.js` - a project's AGENTS.md (and CLAUDE.md) files against the tree they describe, read-only
  and no model call. `scripts/profile-fixture.mts` - one throwaway project per tech profile (a `stacks` key or `bare`), installed
  from this tree on an isolated account dir: the export is registered as the stack's marketplace BEFORE the installer runs, or the
  installer takes the released core from GitHub (measured 2026-10-16) - through a one-entry `envoydev` catalog the run writes into the
  export (`standInCatalog`; the real catalog lives in envoydev/plugins-marketplaces since 2026-11-14, never a git checkout); its `MARKERS` must cover every `stacks` key (its test fails
  otherwise). `--clean <workdir>` deletes the test data it wrote (each fixture, the export, the shared home - a linked export as the
  link) and prints `removed:` / `left:`, refusing a filesystem root, the home dir or a git checkout. `scripts/session-surface.js` - what a fresh session in ONE install is sent, per load point (session start, a turn,
  per tool, path rule, seat dispatch, compaction, stop) and owner, with mechanical collision flags; read-only unless `--run-hooks`,
  which runs each hook once on a synthetic payload and fails (exit 1) on a write outside the project - for a fixture only. Its
  harness rules (load order, matchers, the listing budget) cite the docs page they came from; `/repo-audit-system` stands on both.
  `scripts/scan-evidence.js` - deterministic manifest-only
  evidence scan; `--orientation` prints the provisional `ARCHITECTURE-ORIENTATION-AWARENESS.md` that `capture-awareness`'s architecture part replaces. `scripts/skill-comply.mts` - grades whether a skill's steps were followed in a transcript (`check` / `grade`, offline, over the expectation files in `meta/skill-comply/`); `replay` runs the fixtures through `claude -p` only on `--live`, which is billed; `compare` applies the A/B ship rule over two replay outputs (a step failing on both arms is INCONCLUSIVE, never not-worse; one graded by nothing offline is NOT GRADED); reps are pooled by `compareReps`; `--token-keychain` reads the login inside the billed step. `scripts/gate.mts` - the local CI gate: lint + tests on the committed tree, the three legs in parallel, but the win test run starts after the mac and linux legs finish, since sharing the host CPU timed it out (macOS native on the Node major `ci.yml` pins, a `node:<major>` container as its `node` user, a Parallels VM through `prlctl exec` as SYSTEM - elevated like a runner, so symlinks work - with the bundle on a host shared folder and Git's `bin\bash.exe` launcher on PATH as the runner image has it, the VM put back stopped or suspended as found); each leg is `scripts/gate-leg.mts`, which fails on zero tests even when `npm test` exits 0. Fidelity rules, each one a measured false failure: the clone sits outside the temp tree, the machine's own temp dir and git config stay (an override broke a `HOME` alias test), and each leg's test workers are its share of the cores (three suites at full width ran 7 timing and output-size tests red that pass alone). Machine-local config only: `git config gate.windowsVm` (an isolated VM cannot be reached), `gate.legs` or `GATE_LEGS`. A pass is stamped per commit in `<git dir>/alfred-gate/pass/`, so a push after a manual run skips it; logs sit beside it. One gate runs per machine (a lock in the temp dir), since every clone and worktree shares the one VM. `scripts/git-hooks/pre-push` is the hook `--install-hook` points `core.hooksPath` at; it is off since 2026-11-03 (the user's ruling), so the gate runs by hand before a push that changes Windows path or process handling, and `--uninstall-hook` also clears an absolute spelling of the same folder. `README.md` stays compact (headline counts lint-checked; inventories live in the HTML).
