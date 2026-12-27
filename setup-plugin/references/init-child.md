# /alfred-code:init - the install phase in a child of an installed folder

Read on the role ask's 'Child of `<rel> (<name>)`' answer (`init-role.md`): a folder above this project holds an install it
joins. A child takes that install's set and values, adds its own picks, and can ignore any item it inherits. Every
step of `init-install.md` runs as written, with the changes below; say once in the narration `<rel> (<name>) holds an install -
this project installs as its child`.

## Screen A

- **Scope** - this template in place of the scope one, `local` first: a child inside a team's folder is usually one
  person's checkout, and its committed settings are the team's.

  ```ask
  Where should the stack's plugins be enabled in this child of <rel> (<name>)? The library copies, rules, settings and stamp live in this project's .claude/ at every scope.
  - 'local (Recommended)' - this checkout only; the plugins are enabled for you alone and the committed settings.json is left as it is
  - 'project' - the plugins are enabled in .claude/settings.json for everyone who clones this repo; the stack's settings stay in .claude/settings.local.json
  - 'user' - every project of this account
  ```

- **The instruction file** - no name or place question: a child's file is `.claude/AGENTS.md`, so the installer call
  passes `--instructions-file agents --instructions-at claude`. Cursor does not read that file as the project's
  instructions: where the run serves Cursor, the installer says so in one `instructions: Cursor ...` line on each install
  and update, and `--instructions-at root` or configure's place row moves it.

## The parent's set - read once, right after screen A

Two calls, with `<rel>` written as the `..`-shaped path the workspace line prints. The first prints the parent's scope word:

```bash
(cd "<rel>" && node "$TMP/repo/scripts/install/stamp.js" scope .)
```

The second writes that word where `<scope>` stands:

```bash
(cd "<rel>" && node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope <scope> --installed-only --print-plan --plan-out "$TMP/parent.json" > "$TMP/parent.out" 2>&1) && node "$TMP/repo/scripts/stack-select.js" --inherited-check "$TMP/parent.json" ; echo "parent-read: $?"
```

`--print-plan` writes nothing there; the check fails a read-back that ran but reported failures, unreadable files or a
blind listing. `parent-read: 0` -> go on as a child. Anything else -> paste its `!! inherited:` line when it printed one,
say `the install at <rel> (<name>) could not be read - installing standalone; /alfred-code:update offers the join later` and run
`init-install.md` as a standalone install, none of the rest of this file.

## The walk and screen B

- Every `--table` call adds `--inherited "$TMP/parent.json"`, so a row the parent holds reads `from root` (`walk.md`).
  A `from root` row stays unless the user unpicks it, and is never this project's own pick. An unpick is an IGNORE,
  never a drop: leave the row out of `raw.json` and append one `<category> <name>` line to `$TMP/ignores.txt`
  (`rule`, `agent`, `skill`, `hook` or `plugin`).
- Screen B reads the parent's values with `node "$TMP/repo/scripts/variables.js" show --root "<rel>"; node
  "$TMP/repo/scripts/variables.js" recommend --root . --scope <screen A's scope> --child` - one `<KEY>=<value>
  (<source>)` line per key, and its `docs-versioning:` line replaces the detection's. Each question shows the parent's value as its default, marked `from root` (the docs-versioning one is below).
  An answer equal to it writes nothing, since this project reads the parent's value through the workspace - the
  installer writes nothing when the answer equals the parent's value; only a different answer is set, and that key is
  this project's own from then on. The data root is never inherited - every project's is its own `.alfred`.
  `ALFRED_CODE_DOCS_VERSIONING` follows its own line: `docs-versioning: from root <v>` makes the parent's value the
  default, and an answer equal to it passes no `--docs-versioning` (the child inherits); a different answer passes the
  flag and is this project's own. A line reading `recommend <v>` while the parent holds a value makes `<v>` the default
  instead, since the child's layout outranks the workspace (a local-scope child, say): an answer equal to the parent's
  value then passes `--docs-versioning` too, or `<v>` wins silently.

## Before the install call - the join, then the ignores

Two steps. The join, one call:

```bash
node "$TMP/repo/scripts/workspace.js" role --root . --answer child ; echo "join: $?"
```

Then, when the walk wrote any ignore, read the file, and run the ignore call once per line it holds, with that line as
`<category> <name>`:

```bash
cat "$TMP/ignores.txt"
```

```bash
node "$TMP/repo/scripts/workspace.js" ignore --root . --add "<category> <name>"
```

`join: 0` -> the install call (step 10) adds `--parent-plan "$TMP/parent.json"`, and its `derive-state.js` call adds
`--inherited "$TMP/parent.json" --ignores "$TMP/ignores.txt"`, so the preview counts what this project inherits. Any other code -> paste its `!!`
line and install standalone, without `--parent-plan`; on `3` (the parent's file was locked) say the join is offered
again at the next update. The ignores are written either way, so they apply once the join comes back.

## Git hygiene at `local` scope

At `local` scope the post-check's git-hygiene ask is this template, the clone's own exclude file first; at `project` or
`user` scope it stays as `init-install.md` writes it. Its lines are `.claude/*`, with no `!.claude/AGENTS.md` re-include,
plus `/<path>` for each `git-hygiene: offer <path>` line of `node "$TMP/repo/scripts/git-hygiene.js" --root . --local-child`:
here it offers the data root whatever the docs mode, and a `.prettierignore` the install created.

```ask
Ignore these machine-local paths in this clone? <the exact lines>. The install is local, so the committed .gitignore is the team's.
- '.git/info/exclude (Recommended)' - this clone only, no committed file touched
- 'The committed .gitignore' - one block the team shares, so no clone lists them as untracked
- 'Skip' - nothing is written
```

The offered lines go through ONE call of
`node "$TMP/repo/scripts/git-hygiene.js" --root . --local-child --apply exclude|gitignore`; write `.claude/*` to the chosen file as `init-install.md` does only after that call's `applied` or `current` line. With no offered line, or a `none` result, skip the call and still write `.claude/*`. A `refused <file> (<why>)` line (exit 1) means nothing was written and skips the hand write: report it verbatim. The fix: make the file a regular writable file, or pick the other home in `/alfred-code:configure`.
