# Workspace layering - probe evidence

Probes for the workspace layering design. Each probe is a logged-out `claude -p hi --debug --debug-file <one file per run>`
run with a throwaway `CLAUDE_CONFIG_DIR` and an allow-list environment, so it loads everything before it stops at auth
and nothing is billed. `<S>` is the throwaway tree and `<R>` its real path.

## A9 - `--settings` hooks fire logged out (2026-10-25, Claude Code 2.1.310, macOS)

Tree: `<S>/ws/.claude/rules/r1.md`, `r3.md` (the control), `<S>/ws/.claude/AGENTS.md`, `<S>/ws/a (b) [c]/.claude/rules/r2.md`,
and a git child `<S>/ws/a (b) [c]/kid`. Command, run from the kid:

```bash
env -i PATH="$PATH" HOME=<S>/home CLAUDE_CONFIG_DIR=<S>/acct TMPDIR="$TMPDIR" \
  claude -p hi --debug --debug-file <S>/<run>.log --settings <S>/hooks-<run>.json
```

`hooks-<run>.json` holds one `InstructionsLoaded` command hook. The hook writes each payload to its own file in `<S>/ev-<run>/`.

- The baseline, with no excludes, gave the events `session_start <S>/ws/.claude/rules/r1.md` and
  `session_start <S>/ws/a (b) [c]/.claude/rules/r2.md`. So A9 holds: hooks from `--settings` fire before the auth stop.
- The ancestor AGENTS.md raises no `InstructionsLoaded` event. The built-in plugin logs it instead.
- The debug-log strings `check-loads` reads, verbatim:
  - no credentials: `[Bootstrap] Skipped: no usable OAuth, WIF, or API key`
  - each hook run: `InstructionsLoaded:session_start [<command>] completed with status 0`
  - AGENTS.md: `[cc-plugin-agents-md] $.ui.log (to debug): no CLAUDE.md found; AGENTS.md loaded: <path>`
  - nothing found: `$.fs.ancestors (cc-plugin-agents-md): AGENTS.md, .claude/AGENTS.md found 0 of 10 directories`

## The AGENTS.md lines with and without the account key (2026-10-26, Claude Code 2.1.310, macOS)

The release 1 matrix (AC30) ran `check-loads` with the real CLI on a root `<S>/ws` (a filled `AGENTS.md`, the seeded
`.claude/AGENTS.md`) and its git child `<S>/ws/api` (its own `.claude/AGENTS.md`), no CLAUDE.md anywhere:

- No `pluginConfigs` key: one line names every file loaded, `', '`-separated -
  `[cc-plugin-agents-md] $.ui.log (to debug): no CLAUDE.md found; AGENTS.md loaded: <S>/ws/AGENTS.md, <S>/ws/api/.claude/AGENTS.md`.
- The account's `instructionFiles: claude-md-and-agents-md` passed through `--settings`: no `loaded:` line and no
  CLAUDE.md scan line, only the count the scan kept after the excludes -
  `$.fs.ancestors (cc-plugin-agents-md): AGENTS.md, .claude/AGENTS.md found 2 of 9 directories` with the child's
  excludes, `found 3 of 9` with the seed's row taken out. The project is 10 folders deep: the filesystem root is not
  scanned.

So `check-loads` splits the list, and with no list compares the count with the files on disk the excludes leave.

## The exclude-glob escape (2026-10-25 22:08Z, Claude Code 2.1.310, macOS)

`claudeMdExcludes` in the kid's `.claude/settings.local.json` named `r1.md`, `.claude/AGENTS.md` and `r2.md`, all by
real path (`<R>`, with `/private/tmp`):

| Form | r1 | AGENTS.md | r2 (under `a (b) [c]`) | r3 (control) |
|---|---|---|---|---|
| none | loaded | loaded | loaded | loaded |
| a class per letter, metacharacters as `[(]` `[[]` | excluded | excluded | excluded | loaded |
| backslash escape (`\(` `\[`) | excluded | excluded | LOADED | loaded |

The verdict: write a metacharacter as a one-character class, never as a `\` escape. The space and the `.` need nothing.

## Plain folder versus git child - skills (2026-10-25 21:59Z, Claude Code 2.1.310, macOS)

- A plain sub-folder logs `Loading skills from: ... project=[<child>/.claude/skills, <root>/.claude/skills]` and then
  `Loaded 2 unique skills`.
- A git child logs only `<child>/.claude/skills`, and then `Loaded 1`.

## Windows (2026-10-25, Claude Code 2.1.309, Windows 11 VM)

The same tree sat under `C:\wsprobe\Ünï dir\`: a space, a non-ASCII letter, and `a (b) [c]` below it. The run was
`claude -p hi --debug --debug-file "<log>" --settings "<hooks>"`, through `cmd` with every argument quoted. An unquoted
path with a space failed with `Settings file not found`. The environment held only `PATH`, `SystemRoot`, `TEMP`,
`TMP`, `USERPROFILE`, `APPDATA`, `LOCALAPPDATA` and `CLAUDE_CONFIG_DIR`. Every run logged the no-credentials line.

| cwd typed | Form | Loaded (`InstructionsLoaded`) | AGENTS.md loaded |
|---|---|---|---|
| lowercase | none | r1, r2, r3 | yes |
| lowercase | a class per cased letter (`[üÜ]` too), metacharacters as `[(]` `[[]` | r3 | no |
| lowercase | backslash escape, real case | r1, r2, r3 | yes |
| all caps | none | r1, r2, r3 | yes |
| all caps | class form | r3 | no |
| all caps | backslash escape, real case | r2, r3 | no |

The verdict matches macOS. The class form excludes from either typed case, non-ASCII letters included. The backslash
form misses on case and on brackets. A9 holds on Windows too.

## Release 2 - MCP probes A7, A8, A10, A11 (2026-10-26, Claude Code 2.1.310 macOS, 2.1.309 Windows 11 VM)

`docs/workspace-layering-matrix/mcp-probe.js`, each run in a throwaway `CLAUDE_CONFIG_DIR` and `HOME`, logged out. `<S>`
is the throwaway tree. The test server writes its cwd and whether `ALFRED_CODE_DATA_PATH` is in its env, and speaks no
protocol.

macOS:

```text
PASS A7: 'add-json -s local probe <json>' exit 0, entry under key '/private<S>/ws/api'
RESULT A7: stored entry vs sent - added [], dropped [], changed []
RESULT A7/A8 (darwin): child typed as '<S>/ws/api', real '/private<S>/ws/api', key '/private<S>/ws/api'
RESULT A7: option last ('add-json probe2 <json> -s local') exit 0, stored
RESULT A10: claude -p exit 1 (auth stop); server started yes, cwd the child, settings env ALFRED_CODE_DATA_PATH present
  log: [DEBUG] MCP server "a10": Starting connection with timeout of 30000ms
RESULT A11 control: project server alone started [project] (exit 1) - valid
RESULT A11: both registered, started [local] (exit 1)
```

Windows (run as SYSTEM through `prlctl exec`, `TEMP` inside the work folder; the A8 rows `--keys` from a typed cwd):

```text
PASS A7: 'add-json -s local probe <json>' exit 0, entry under key 'C:/mcpw/tmp/<S>/ws/api'
RESULT A7: stored entry vs sent - added [], dropped [], changed []
RESULT A7: option last ('add-json probe2 <json> -s local') exit 0, stored
RESULT A10: claude -p exit 1 (auth stop); server started yes, cwd the child, settings env ALFRED_CODE_DATA_PATH present
RESULT A11 control: project server alone started [project] (exit 1) - valid
RESULT A11: both registered, started [local] (exit 1)
RESULT A8: add-json from 'C:\mcpw\keys\child' exit 0
RESULT A8: projects key stored as 'C:/mcpw/keys/child'
RESULT A8: add-json from 'C:\MCPW\KEYS\CHILD' exit 0
RESULT A8: projects key stored as 'C:/MCPW/KEYS/CHILD'
```

Verdicts:

- A7 holds: `-s local` before the name is accepted (and after it), and the entry is stored exactly as sent on both.
- A8: the `projects` key is the cwd Claude Code starts in - the REAL path on macOS (`/private/var/...` for a `/var/...`
  cwd), the path AS TYPED on Windows with `\` written as `/` and the typed case kept. The parent matcher compares each
  key and the parent root by real path, case-folded on darwin and win32, `\` as `/`; two matches change nothing.
- A10 holds: a stdio server starts before the logged-out auth stop, in the session's project folder, with the project
  settings' `env` in its environment. No logged-in run was needed (R7).
- A11 holds: with the project server approved, the LOCAL entry of the same name starts.
- A3 FAILS - an approval covers only the folder it was given in (section 'A3' below).

## A3 - a root `.mcp.json` approval does not reach a sibling (2026-10-28, Claude Code 2.1.312, macOS)

Tree: `<S>/ws` (git) whose `.mcp.json` holds one stdio server, `probe`, that appends its cwd to a log when it starts and
speaks no protocol; three git children `<S>/ws/a`, `b`, `c`. Each session was a real interactive `claude` driven
through `expect` in a 160x50 pty, a throwaway `CLAUDE_CONFIG_DIR` and `HOME` (the account file seeded only with
`hasCompletedOnboarding`), logged in by `CLAUDE_CODE_OAUTH_TOKEN`, no prompt sent. Each screen was rendered through pyte
0.8.2; the highlighted option was read by its colour, then confirmed by the file the answer wrote.

The dialog, in every folder the first time: `New MCP server found in this project: probe` with 'Use this MCP server',
'Use this and all future MCP servers in this project' and 'Continue without using this MCP server', the last one
highlighted by default.

| Run | Answer | Written | Server started |
|---|---|---|---|
| child `a` | 'Use this MCP server' | `<S>/ws/a/.claude/settings.local.json`: `enabledMcpjsonServers: ["probe"]`; the account `projects` entry for `a` kept `enabledMcpjsonServers: []` | in `a` |
| sibling `b` | none - the same dialog came back | nothing | no |
| root `ws` | 'Use this MCP server' | `<S>/ws/.claude/settings.local.json`: `enabledMcpjsonServers: ["probe"]` | in `ws` |
| new child `c`, after the root's yes | none - the same dialog came back | nothing | no |

Verdict: the approval is the cwd project's own `settings.local.json` row, and a git child does not read its root's
settings, so every child asks once for each server in an ancestor's `.mcp.json` - whether the root or a sibling said
yes first. Not run: the 'all future' answer (`enableAllProjectMcpServers`, the same file), and Windows.

## Release 3 - A5, the memory folder's name (2026-10-27, Claude Code 2.1.311 macOS, 2.1.309 Windows 11 VM)

`node docs/workspace-layering-matrix/memory-probe.js <claude>`: one logged-out `claude -p hi` per case in a fresh git
project, a throwaway `CLAUDE_CONFIG_DIR` and `HOME`, an `InstructionsLoaded` hook from `--settings` (A9) writing its
payload. The folder its `transcript_path` names under `<config>/projects/` is compared with R6's name for the git top
(every character outside `[A-Za-z0-9]` as `-`, NFC; past 200 the first 200 plus `-*`). `<P>` below is the sanitized
throwaway folder (`-private-var-folders-...-T-mem-probe-<x>` on macOS, `C--Windows-Temp-memprobe-run-mem-probe-<x>` on
Windows); `x...` stands for the padding.

| Case | Typed cwd | macOS folder | Windows folder |
|---|---|---|---|
| plain | `Plain` | `<P>-Plain` | `<P>-Plain` |
| lowercase-typed | `mixedcase` (real `MixedCase`) | `<P>-MixedCase` | `<P>-mixedcase` |
| all-caps-typed | `MIXEDCASE2` (real `MixedCase2`) | `<P>-MixedCase2` | `<P>-MIXEDCASE2` |
| a space and an e-acute | `my projé` | `<P>-my-proj-` | `<P>-my-proj-` |
| sanitized 199 | `len199-x...` | exact, 199 | exact, 199 |
| sanitized 200 | `len200-x...` | exact, 200 | exact, 200 |
| sanitized 201 | `len201-x...` | `<first 200>-88hs3i` | `<first 200>-as0pke` |
| sanitized 201, lowercase-typed | `len201b-x...` (real `LEN201B-X...`) | `<first 200>-q93z7i`, real case | `<first 200>-b4yysy`, typed case |

macOS 8/8 PASS against R6 as written. Windows 8/8 PASS once the names are compared case-folded; the first run, which
compared them exactly, failed the two typed-case rows.

Verdicts:

- R6 holds on macOS: the folder is keyed by the real path's case, whatever was typed.
- On Windows Claude Code keys the folder by the cwd's case AS TYPED (A8's finding for the `projects` key, again here).
  NTFS opens a folder under any case, and each row up to 200 characters printed `R6's spelling opens it: yes` - so the
  computed path reaches the folder the session made, and the hooks' comparisons, which fold case on win32, match it.
  The one place a name is compared as text is the past-200 listing: it now ignores case on win32
  (`layout.memoryDirsOf`, the test 'memoryDirsOf past 200 on win32 lists a folder named in another case'). This is the
  plan's 'Revisit when' ask, taken in auto-run on its recommended answer: R6 stands, with that case-folded listing.
- Past 200 characters the suffix is a hash. Until R068 (2026-11-04) the stack listed `<first 200>-*`, and a child, which
  shares its root's first 200 characters, held every root candidate as its own: no memory line, and neither the Edit
  deny nor the write guard protected the root's memory. Superseded by the re-run below: the hash is computed.

### A5 re-run - the past-200 hash (R068, 2026-11-04, Claude Code 2.1.318 macOS)

Claude Code's own code (2.1.318) names the folder `<first 200>-<base 36 of |h|>`, `h` the Java string hash
(`h = 31 * h + code unit`, 32-bit) of the path it keys by - the git top as Claude Code spells it: the real path on
macOS, the cwd as typed on Windows (the table above). `memory-probe.js` now computes that name for every row and
compares it exactly; logged out, so no model call.

| Case | Computed | Made |
|---|---|---|
| sanitized 201 | `<first 200>-qmiiri` | `<first 200>-qmiiri` |
| sanitized 201, lowercase-typed | `<first 200>-8lwbni`, real case | `<first 200>-8lwbni`, real case |

macOS 8/8 PASS, every row exact. So `layout.memoryDirsOf` names the one folder past 200 characters, before it exists,
and a child sharing its root's first 200 characters gets the root's folder as its memory line, and the Edit deny and the
write guard cover it (tests 'a 201-character name is <first 200>-<hash of the git top>...', 'workspaceMemoryOf past
200 characters...', 'guard-cross-project-write: R068 ...'). On Windows the hash is of the TYPED case, which no hook
knows, so there it still lists every `<first 200>-*` folder (case ignored) beside the computed one, leaving out each
ancestor's computed folder, so a child never takes its root's for its own - the old ceiling stands on Windows alone,
for a root folder made under a typed case.

The Windows re-run (G5, 2026-11-05, Claude Code 2.1.309 on the Windows 11 VM, logged out, as SYSTEM): 8/8 PASS, the
hash compared exactly. `sanitized 201` made `<first 200>-74dzlg` and `sanitized 201, lowercase-typed` (real
`LEN201B-X...`, typed lower case) made `<first 200>-t1dnys` - each the computed name of the cwd AS TYPED, so Windows keys
the hash by the typed spelling too, and the win32 listing stays.

The same code keys a worktree as Claude Code does (`layout.memoryKeyOf`): the main checkout only when
`<admin>/gitdir` links back to the worktree's `.git` (one moved without `git worktree repair` keys by itself), and a
bare repository's worktree by the bare folder (test 'memoryDirsOf keys a bare repository's worktree ...').

R069, the same day, logged out: `CLAUDE_CODE_PROJECT_DIR_NAME=probe_x-1` beside a throwaway `CLAUDE_CONFIG_DIR` named the
folder `probe_x-1`; `con`, `a/b`, a 65-character value and the value without `CLAUDE_CONFIG_DIR` each kept the derived
folder - 5/5 PASS against `layout.projectDirNamed`.
- A4 (a Read under `additionalDirectories` asks no permission) PASS, 2026-10-28, Claude Code 2.1.312, one logged-in
  `claude -p` run ($0.08 reported). The child was built as R3-1 builds it - a root install, `workspace.js role --answer
  child`, the child install with `--parent-plan` - from a clean export of develop e48e6ea3; its `settings.local.json`
  listed only the root's `.alfred/docs` in `permissions.additionalDirectories`. The run set no permission mode and no
  allowed tools, so it ran in Manual mode (`permissionMode: default`), where a call that would prompt is denied:
  - a Read of a file in the root's docs folder returned its marker line with no denial;
  - the control, a Read of a sibling folder no setting lists, was denied - `permission_denied`, 'Path is outside allowed
    working directories' - so the run can tell the two apart.

## Fix run - the paste gate measurements (2026-10-28, Claude Code 2.1.312, macOS)

Each probe ran in a real interactive `claude` (Sonnet) under a throwaway `CLAUDE_CONFIG_DIR` and `HOME`, driven in a
160x50 pty and read through pyte 0.8.2; each probe hook was removed after its run.

- F4 measurement. A PreToolUse and a PostToolUse hook on AskUserQuestion polled the transcript every 100ms for 3000ms;
  the model sent one message holding the line `MARKER-7Q9`, a 5-row table, then the ask.
  - PreToolUse: its own `tool_use` row was absent at the start and through 3000ms, and so was the marker text row (24
    rows on disk).
  - PostToolUse: both were present at its start (rows 25 text and 26 tool_use, of 27).
  - So the whole assistant message is written only after the PreToolUse hooks finish: a paste check there can never
    see the paste, and its 2000ms wait was spent on every walk ask for nothing.
- Void probe. A PostToolUse AskUserQuestion hook returned `decision: block`, a `reason` and
  `hookSpecificOutput.updatedToolOutput` - the `tool_response` with each `answers` value replaced by a marker line. One
  ask, answered 'A'.
  - The model saw only the replaced answer ('Pick one? -> VOID-MARK-3K ...'), plus 'PostToolUse:AskUserQuestion hook
    returned blocking error' and the reason.
  - The transcript's `tool_result` content and its `toolUseResult` both hold the replaced answer. The reason is a
    separate `attachment` row, `type: hook_blocking_error`, carrying `toolUseID`. The original answer appears only in
    the hook's input.
  - The `tool_response` shape: `{questions: [...], answers: {<question>: <label>}, annotations: {}}`.
- Void probe 2, the same setup:
  - one call of two multiSelect questions, answered 'Apple, Pear' and 'Blue': `answers` is
    `{"Pick fruits?": "Apple, Pear", "Pick colors?": "Blue"}`, one string per question with the labels joined by
    `, `; replaced, the model saw only the marker, both stored copies hold it, and the model re-asked on its own;
  - an ask a PreToolUse hook answered (`permissionDecision: allow` plus `updatedInput.answers`): PostToolUse fires, its
    `tool_response` carries the hook's answers with no `annotations` key, and the replacement lands the same way;
  - an ask the user cancelled (Esc): no PostToolUse call; the result is the rejection text.

Verdict: the paste and banner checks move to PostToolUse, where the message is on disk, and a failed check replaces
the answers through `updatedToolOutput`, so every reader of the stored result sees the gate's marker. Not run: Windows.

## W3 - G1, the ignored project's folder row (2026-11-13, Claude Code 2.1.323 macOS, 2.1.309 Windows 11 VM)

The fixture, built by hand with no installer: `<dir>/CLAUDE.md` (`G1-ABOVE-CLAUDE`, above the topmost stamped folder);
`<dir>/ws` stamped, its own repository, with `CLAUDE.md` (`G1-ROOT-CLAUDE`), a pathless `.claude/rules/hand.md`
(`G1-ROOT-RULE`), a `.mcp.json` declaring `rootsrv` and `both`, and `ignoredChildren: ["legacy/app"]`; `ws/legacy`
plain, with `CLAUDE.md` (`G1-PLAIN-CLAUDE`) and `.claude/rules/plain.md` (`G1-PLAIN-RULE`); `ws/legacy/app` stamped,
its own repository, with `.claude/rules/own.md` (`G1-OWN-RULE`) and a `.mcp.json` declaring `both`. The app's
`settings.local.json` holds `excludeGlobs(chainExcludes(stampedAncestors(app), app, []))` - D16's six names for
`ws/legacy` and for `ws`, the rules entry written `<path>/**` - and `disabledMcpjsonServers: ["rootsrv"]`.

- Red first. With the row ending `ws/.claude/rules/**` taken out, `node scripts/workspace.js check-loads --root
  <dir>/ws/legacy/app` printed `!! check-loads: <dir>/ws/.claude/rules/hand.md loaded twice - run /alfred-code:update`
  (macOS; on Windows the same line with `C:\...\ws\.claude\rules\hand.md`). The gate can fail.
- Clean. The row put back, the same command printed `check-loads: clean` on both systems.
- The marks, through the local stand-in (`meta/probes/hook-delivery.mts <app> <label> --approve`): with the twelve rows,
  `G1-ROOT-CLAUDE`, `G1-ROOT-RULE`, `G1-PLAIN-CLAUDE` and `G1-PLAIN-RULE` absent, `G1-ABOVE-CLAUDE` and `G1-OWN-RULE`
  `main-1`; the control, the excludes emptied, read all six `main-1`. The same on both systems.
- `claude mcp get both` in the app (the app's definition given its own args): the app's own `.mcp.json` definition;
  `claude mcp get rootsrv`: 'Rejected (see disabledMcpjsonServers in settings)'.
- A project that is no checkout below a stamped root that is none either (`<dir>/nogit/ws/p`, the root holding
  `.claude/skills/g1-skill` with the description `G1-SKILL-MARK`): the mark read `main-1` - such a project is handed
  the root's skills, which no exclude row removes.

Verdict: the folder row `<path>/**` holds on macOS and Windows; the per-file fallback is not needed. A project that is
no checkout under a root that is none cannot be kept clear of the root's skills, so the mark is refused there like a
same-repository folder.

## W3 - the matrix, the ignored project (2026-11-13, macOS, Node 22.23.3; the gate's Windows and Linux legs)

Temp projects installed from this tree's clean export, each in its own sandbox: `HOME`, `USERPROFILE`,
`CLAUDE_CONFIG_DIR` and the global git config inside it, `ANTHROPIC_API_KEY` unset, a stub `claude` on the path for
every row but the two `check-loads` rows, which run the real one logged out in a throwaway account. The real account's
`installed_plugins.json`, `known_marketplaces.json` and `settings.json` hashed before and after: unchanged.

| Row | Case | Result |
| --- | --- | --- |
| M1 | the three scopes: the verb marks a path with no folder, the role ask offers no join and says why | 33 PASS |
| M2 | a joined child marked: its values, a kept stack rule (its hash) and a root hand rule (a plain file) stay | 13 PASS |
| M3 | re-run: the child's update twice and the verb again change no byte; the root's refresh prints `excludes current` | 7 PASS |
| M4 | a folder never set up under the root: the loader sends it nothing after the mark | 5 PASS |
| M5, M6 | `check-loads` with the real `claude`: clean in the ignored project, and with a row taken out it names the root's rule | 3 PASS, 1 NOT RUN |
| M7, M16 | a 3.10.0 root and child, then this tree; a 3.10.0 `register` over a marked project keeps the mark | 7 PASS |
| M8 | the middle line (a stamped folder never joined) and the named limit: the root's update alone writes no new row | 4 PASS |
| M9 | the between tree: the mark in the root's list, then in `mid`'s; the root's wide rows after p's release and its next update; a third folder's entry does nothing | 8 PASS (10 with I1's two rows) |
| M10 | a folder of the root's repository: the verb refuses, the file byte-equal; a hand-written entry writes no wide row | 2 PASS |
| M11 | the user's own exclude row, hook row and settings key kept | 4 PASS |
| M12 | a garbage, locked or switched-off record: the refusal line, exit 3 when locked, the file byte-equal; the switch at 0 releases nothing until it is on | 8 PASS |
| M13 | a root that is itself a joined child marks a project; a path inside a joined child is refused; an ignored project keeps its own children | 4 PASS |
| M14 | D16's range: the topmost stamped folder's six names, the plain folder between, nothing of the project's own, the folder above untouched | 5 PASS |
| M15 | the mark lifted: standalone, the wide rows gone at its next update, the root's rescan lists it | 3 PASS |
| M17 | the copy route, and a Cursor payload: the project's own store only | 5 PASS |

Total 112 PASS (the account-hash row included), 0 FAIL, 1 NOT RUN; M9 then gained the two rows after the release. NOT RUN: the M5 stand-in
marks on the installer-made tree - the hand-built G1 fixture above read them on macOS and Windows.

The gate at 92f0538f on the seven workspace test files: Windows 11 VM 456 tests, 0 failed, 87 skipped; Linux (Docker)
456 tests, 0 failed, 4 skipped; the full suite on macOS 6391 tests, 0 failed, 4 skipped.

The two M9 rows after the release are the final review's I1: with `ignoredBy` reading only `parent`, which the release
erases, both failed (`wide=false`); with the root kept as the record's `above`, both pass.

## F4 re-measured (2026-11-23, card item 8)

Claude Code 2.1.330, three headless `claude -p --model haiku` runs in a scratch folder, a PreToolUse hook on Bash that
polls the transcript every 100 ms for its own `tool_use` id. The prompt asked for a text line, then a Bash call in the
same message. Results, one row per run: `atStart false, foundAt 534 ms`, `false, 539 ms`, `false, 444 ms`; the text line
was on disk each time the row was. So a call's own message lands while its PreToolUse hook still runs: the layer-table
gate (and the stop contract's approval check, card item 10) wait up to 1.5 s for the row, then judge.

## A child's skills seen from the root (2026-11-25, Claude Code 2.1.332, macOS)

A logged-out `claude -p hi --debug` in a throwaway account, the keychain stub first on `PATH`. The root held
`.claude/skills/dup`; the child `kid` held `.claude/skills/own` and a `dup` of its own. The count is the debug line
`Sending <n> skills via attachment`, 13 of them built in. The root runs took `--add-dir kid`, the documented way to load a
folder's nested skills at the start (code.claude.com/docs/en/skills, 'Load skills in monorepos and subdirectories').

| Session at | The child's `dup` | Root `settings.local.json` | Sent |
|---|---|---|---|
| root | a copy | `{}` | 16 |
| root | a copy | `skillOverrides: {"kid:dup": "off"}` | 15 - the child's copy alone hidden |
| root | a copy | `skillOverrides: {"dup": "off"}` | 14 - both hidden |
| root | a symlink to the root's folder | `{}` | 15 - `Skipping duplicate skill 'dup' ... (same file already loaded)` |
| `kid`, its own git repository | a symlink | `skillOverrides: {"own": "off"}` | 15 - the root's settings do not reach it |
| `kid`, a plain folder of the root's repository | a symlink | `skillOverrides: {"own": "off"}` | 14 - the root's settings reach it |

The verdict: a `<relative path>:<name>` key in the root's own settings hides that child's copy from root sessions alone,
and reaches no session started in a child with its own repository. A session in a same-repository child reads the root's
settings, so a root-side `claudeMdExcludes` row would hide a file there too. The nested load on a file touch (no
`--add-dir`) needs a model and was not run; the skills page names the nested skill the same way.

The touch load, signed in (the same day, `claude -p --model haiku --allowedTools Read`, prompted to Read `kid/x.txt` and
name the skills holding 'dup' or 'own'; the tree moved out of the session scratchpad, since Claude Code logs
`[skills] not loading ... is in a session's scratchpad` and loads nothing nested there). The child's `dup` was a symlink
to the root's folder, as an install writes it:

| Root `settings.local.json` | Debug | The model's list |
|---|---|---|
| `{}` | `Dynamically discovered 2 skills`, `Sending 2 skills via attachment (dynamic)` | `dup`, `kid:dup`, `own` |
| `skillOverrides: {"kid:dup": "off"}` | `Dynamically discovered 2 skills`, `Sending 1 skills via attachment (dynamic)` | `dup`, `own` |

So the touch path does not de-duplicate a link to a file the root already loaded (the `--add-dir` path does), which is
the pair the user reported, and the `<rel>:<name>` key hides it there too.

A child's agents from the root (the same day, signed in, `claude -p --model haiku --allowedTools Read,Agent`): the
child `kid` (its own git repository) held `.claude/agents/kidcheck.md` and `.claude/skills/kidskill/`. Prompted to Read
`kid/x.txt`, then name the dispatchable agents holding 'kidcheck' and the skills holding 'kidskill', the model answered
`AGENTS: NONE` and `SKILLS: kidskill`; the debug log has `[skills] Dynamically discovered 1 skills` and no agent line.
So a touch loads a child's skills into a root session and never its agents: an agent the root's own flows dispatch
must stay linked in the root's `.claude/agents`.

An agent's skill preload under `skillOverrides` (the same day, signed in, `claude -p --model haiku --allowedTools
Agent`): a root held `.claude/skills/secret-skill` (its body a passphrase) and `.claude/agents/checker.md` with
`skills: [secret-skill]`, told to report the passphrase if its context held one. The session was asked whether the skill
was in its list, then to dispatch the checker.

| Root `skillOverrides` | Skill in the session's list | The checker's report |
|---|---|---|
| none | yes | the passphrase - preloaded |
| `"secret-skill": "off"` | no | `NONE` - not preloaded |
| `"secret-skill": "user-invocable-only"` | no | `NONE` - not preloaded |
| `"secret-skill": "name-only"` | yes, no description shown | the passphrase - preloaded |

So hiding a skill from the model (`off`, `user-invocable-only`) also takes it from every agent that preloads it, and
`name-only` is the one value that trims the listing while the preload still works.

A child's copy shown in full while the root's own is name-only (the same day, signed in, `claude -p --model haiku
--allowedTools Read`): a root and a child with its own repository each held `.claude/skills/secret-skill` with a
different description; the session read a file in the child, then listed the skill's entries.

| Root `skillOverrides` | `secret-skill` | `kid:secret-skill` (after the read) |
|---|---|---|
| `"secret-skill": "name-only"` | name only | name only - the bare key covers the child's copy |
| plus `"kid:secret-skill": "on"` | name only | the child's full description, with Claude Code's note to use it for files under `kid/` |

So a `<rel>:<name>` key outranks the bare key for that copy, and `"on"` gives a root session the full description only
once it works in that child.
