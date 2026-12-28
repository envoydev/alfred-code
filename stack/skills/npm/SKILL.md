---
name: npm
description: "Use when working on package.json, package-lock.json, .npmrc, npm install/ci/publish, an ERESOLVE conflict, updates or audits. Not for TS style or CI authoring."
---

# npm - professional consuming, securing, publishing

npm's dominant risk is the supply chain: self-replicating worm campaigns (Shai-Hulud and successors, 2025-2026) spread through install-time scripts and stolen publish tokens across hundreds of packages. The defenses below are cheap and mechanical - treat them as the baseline, not as hardening for later. History, numbers, and the full tooling landscape: `references/supply-chain.md`.

## When to use

Use for consuming and publishing packages: package.json / package-lock.json / .npmrc work, npm install/ci/publish questions, dependency updates or vulnerability reports, supply-chain concerns, 'set up npm for this repo'.

Covers lockfile and npm ci discipline, the supply-chain baseline (npm 12 `allowScripts` approvals or npm 11 ignore-scripts, min-release-age, allow-git, allow-remote, allow-file, OIDC publishing), honest npm-audit gating, peer-conflict resolution, and ESM-first publishing.

Not for language-level TypeScript style or a framework's own conventions - those are their own skills where the project has them - or for authoring CI pipelines beyond npm's own steps, which is the pipeline-authoring skill's ground.

## Non-negotiables (any repo that has a package.json)

- **Commit `package-lock.json`; install with `npm ci` in every non-interactive context** - CI, Docker, reproducible local resets. `npm ci` installs strictly from the lockfile and fails on package.json drift; `npm install` is only for intentionally changing dependencies. Lockfile merge conflict: resolve package.json, regenerate with `npm install` (or `--package-lock-only`) - never hand-edit, never delete-and-regenerate blindly (that discards the pinned integrity hashes).
- **Project `.npmrc` baseline** (committed, non-secret). Read `npm -v` first: npm 12 moved dependency install scripts behind an approval list, so the baseline branches on the major.

  **npm >= 12** - dependency install scripts are blocked by default unless the root package.json's `allowScripts` approves them, and `allow-git=none` / `allow-remote=none` are already the defaults. `allow-file` is not: without the line a dependency from a local tarball still installs. That `allow-remote=none` also stops two installs that name no URL, both with `EALLOWREMOTE`: a registry whose tarballs sit on another host or port, and `npm ci` with a lockfile whose `resolved` names another registry host. A `resolved` on registry.npmjs.org is not stopped: `replace-registry-host` defaults to `npmjs`, which rewrites it to your registry. For another host, set `replace-registry-host=<that host>` or fix the lockfile. `allow-remote=all` comes last: it opens every remote dependency, so say why.

  ```ini
  min-release-age=7
  allow-file=none
  engine-strict=true
  ```

  No `ignore-scripts=true` here: it overrides `allowScripts` and would skip the approved scripts too. Landing it, in order:

  1. Install, then list the packages whose install scripts were skipped - the install names them in `npm warn install-scripts` lines, and `npm install-scripts ls` (read-only) prints every one `allowScripts` does not cover yet.
  2. Vet each one: a known publisher, and a script that only builds native code - anything that fetches or runs more stays out of the list.
  3. Adding the baseline is its own change: when the task did not ask for it, propose it through ONE AskUserQuestion naming the vetted list:

     ```ask
     Add the npm 12 baseline and approve the vetted install scripts: <the vetted list>?
     - 'Add the baseline and approve the list (Recommended)' - merged into an existing `.npmrc`, never an overwrite
     - 'Leave npm config as it is' - nothing is written
     ```

  4. Write the three lines, then `npm install-scripts approve <name> ...` for the vetted list - it writes pinned `pkg@version` entries into `allowScripts`, so a new version comes back to step 2.
  5. Verify: `npm install-scripts ls` no longer names a vetted package, and `npm config get min-release-age allow-file engine-strict` shows `min-release-age=7`, `allow-file=none` and `engine-strict=true` with no `npm warn Unknown project config` line above them.
  6. `npm rebuild <name>` runs the newly approved scripts the install skipped; later installs run them on their own (measured on npm 12.2.0, as is the `ignore-scripts=true` override above).
  7. Close on the project's build and test run with their result lines quoted, never on the config echo alone.

  **npm 11.10 - 11.x** - a six-line baseline (`ignore-scripts=true`, `min-release-age=7`, `allow-git=none`, `allow-remote=none`, `allow-file=none`, `engine-strict=true`) with its own landing steps: read `references/npm11-baseline.md` before writing `.npmrc` there.
- **`dependencies` vs `devDependencies` discipline.** Build/test-only tooling (typescript, CLIs, linters, bundlers, test libs) goes in devDependencies; production images install with `npm ci --omit=dev`. Misclassification bloats the attack surface, the image, and the SBOM.
- **Pin Node**: `.nvmrc` + `engines.node`; CI reads `node-version-file: '.nvmrc'` with `cache: 'npm'` so dev and CI match exactly.
- **Scope internal packages** (`@yourorg/...`), map the scope to the private registry in `.npmrc` (`@yourorg:registry=...`), and reserve the scope on public npm - closes dependency confusion. Never commit auth tokens; CI injects `${NODE_AUTH_TOKEN}` or, better, uses OIDC and has no token at all.
- **One package manager per repo**, pinned via the `packageManager` field - mixed lockfiles are the real hazard. Corepack is not bundled from Node 25+ - install the manager explicitly (mechanics in `references/ci-and-operations.md`).
- **CI install + audit as separate steps**: `npm ci --no-audit --no-fund --prefer-offline --ignore-scripts` (on npm >= 12 drop `--ignore-scripts` - `allowScripts` already gates dependency scripts, and the flag would skip the approved ones), then a dedicated gate - `npm audit --omit=dev --audit-level=high` with no `|| true`, plus `npm audit signatures` (verifies registry signatures and provenance for the installed tree). Never `npm audit fix --force` in automation - it silently takes breaking majors. npm audit sees only known CVEs with a high false-positive rate; the worm class needs a behavioral scanner on top - the layering is in `references/supply-chain.md`.

## Everyday dependency rules

- **Semver intent**: apps keep caret ranges in package.json and get reproducibility from the lockfile + `npm ci` - do not exact-pin package.json (it fights tooling and buries transitive drift). Exact pins only for a known-fragile package; tilde when you distrust a package's minors. The cooldown is the supply-chain lever, not pinning.
- **`overrides`** forces a transitive version (vulnerable indirect dep before the parent updates). Temporary by definition - document every override with its reason and remove it when upstream ships. A misspelled override key is silently ignored; verify with `npm ls <pkg>`. Changing code, not versions, is patch-package's job.
- **`--legacy-peer-deps` is a smell, not a fix** - it suppresses the peer check and can leave an unsupported combination installed. Fix order: align versions (upgrade the lagging package; check `npm info <pkg> peerDependencies`), then a targeted override, then wait for the compatible release. If unavoidable (Angular's tight peer ranges make it endemic; even `ng update` sometimes needs it): scope it to the single install and write down why. Never `legacy-peer-deps=true` globally.
- **Dead dependencies are found by a tool, not by eye**: `npx knip --dependencies` lists what package.json declares and no code imports, plus the reverse - an import package.json never lists, a transitive dependency you lean on by accident. `--production` scans only shipped code (tests, configs and devDependencies left out), so a package only tests use shows up there as an unused `dependencies` entry to move. A package referenced only from a tool's config (a lint plugin, a test preset) needs knip's plugin for that tool or an `ignoreDependencies` entry, never a delete on sight; `--fix` edits package.json, so read the report first. `depcheck` is archived and its own README points to knip - keep it only where a repo already runs it.
- **Scripts hygiene**: `FOO=bar` fails on Windows - use cross-env; use npm-run-all (`run-s`/`run-p`) over brittle `&&` chains; keep pre/post hooks shallow and predictable; prefer Node-based scripts for a mixed-OS team.

## Publishing (libraries)

The full authoring guide - exports maps, ESM-only vs dual, versioning, release automation - is `references/publishing.md`. The floor that applies to any publish:

- **`files` allowlist over `.npmignore`** - allowlists fail safe. Trap: `.npmignore` fully replaces `.gitignore` when both exist (not cumulative) - a common secret leak. Verify the exact tarball with `npm pack --dry-run` before every ship.
- **Scoped public packages need `"publishConfig": { "access": "public" }`** - scoped defaults to restricted.
- **Publish from CI via OIDC trusted publishing** - long-lived npm tokens are gone (classic tokens permanently revoked Dec 2025); OIDC generates provenance automatically, and staged publishing adds a human 2FA approval gate against stolen-credential republishing.

## CI, updates, and the wider toolbox

Cache keys per CI provider, Docker layering, Renovate/Dependabot cooldown + noise-reduction config, bundle/dedupe analysis, and the honest npm-vs-pnpm-vs-bun / monorepo-tooling state: `references/ci-and-operations.md`. Update bots need their own cooldown too - the package-manager cooldown fires at install time, the bot's at PR-open time. A security fix younger than the window is held back by `min-release-age` as well: `npm audit fix` keeps the vulnerable version, warns and exits non-zero. Exempt that one package with `min-release-age-exclude[]=<name>` rather than lowering the window for the whole tree.
