# The one-download protocol - shared by the init, update, configure, validate and uninstall commands

The five downloading commands (`/alfred-code:init` - both phases - `update`, `configure`, `validate`,
`uninstall`; `status` never downloads) drive their whole run from ONE source snapshot: each command's steps say
WHEN, this file says WHAT holds. The commands cite it as
`${CLAUDE_PLUGIN_ROOT}/setup-plugin/references/source-protocol.md`; read it in ONE Bash `cat`, never in ranges
and never twice. A test caps it, since it rides every later message of the
run. Two files beside it hold
the rest, each read only when its case applies: `source-protocol-powershell.md` when the Bash tool cannot run
the bash blocks below, and `source-protocol-notes.md` for the why and the rare branches - no plugin cache, a
failed download, a multi-release gap, a same-version re-release, old version dirs in the cache.

## The plugin cache IS the snapshot - the common run downloads nothing

The core's cache entry at `<plugins root>/cache/<marketplace>/alfred-code/<version>/` (the root is `<config>/plugins`
unless `CLAUDE_CODE_PLUGIN_CACHE_DIR` moves it) is the WHOLE repo, with
no `RELEASE-SOURCE` and no `.git`: its version is its own `setup-plugin/.claude-plugin/plugin.json`, its revision
the `v<version>` tag - never probe for `RELEASE-SOURCE` there. The resolve updates the installed core
first (latest first), picks the newest valid version dir, and copies it to `$TMP/repo`: the run works in that
copy, never in the cache.

## Resolve or reuse - one block, first call or the tenth

It tests its own marker FILE, never `$TMP` (Windows pre-sets a `TMP` variable):

```bash
B=${ALFRED_CODE_BOUND:-120}; case $B in *[!0-9]*)B=120;;esac; [ "$B" -ge 1 ] && [ "$B" -le 3600 ] || B=120; exec 3>&2
bnd() ( perl -e 'alarm shift; exec @ARGV or exit 127' "$B" "$@"; s=$?; [ $s -eq 142 ] && echo "!! $* did not answer in ${B}s" >&3; exit $s )
command -v perl >/dev/null||bnd() ( "$@" )
for T in git tr cut mktemp node; do if ! command -v "$T" >/dev/null 2>&1; then echo "MISSING $T on the Bash PATH - nothing resolved"; exit 1; fi; done
RUN_ROOT=$(git rev-parse --show-toplevel 2>/dev/null || pwd)
TD="${TMPDIR:-/tmp}"; TD="${TD%/}"   # a sandbox writes only under $TMPDIR
MARK="$TD/alfred-code-run.$(printf '%s' "$RUN_ROOT" | tr -c 'A-Za-z0-9' '-' | cut -c1-60)-$(printf '%s' "$RUN_ROOT" | git hash-object --stdin | cut -c1-12).path"
OLD=$(cat "$MARK" 2>/dev/null)
CFG="${CLAUDE_CONFIG_DIR:-$HOME/.claude}"
if [ -O "$MARK" ] && [ -n "$OLD" ] && [ -d "$OLD/repo" ] && [ -f "$OLD/run-session" ] && [ "$(cat "$OLD/run-session")" = "${CLAUDE_CODE_SESSION_ID:-}" ]; then
  TMP=$OLD; STATE=REUSING   # this session's own marker; any other resolves fresh
else
STATE=RESOLVED
REPO_URL=https://github.com/envoydev/alfred-code
PLUGINS="${CLAUDE_CODE_PLUGIN_CACHE_DIR:-$CFG/plugins}"   # the plugins root; the variable moves it
TMP=$(mktemp -d "$TD/alfred-code.XXXXXX")   # the template names the dir: bare macOS mktemp -d ignores $TMPDIR
if [ -z "$TMP" ] || [ ! -d "$TMP" ]; then echo "MISSING a temp dir under $TD - nothing resolved"; exit 1; fi
WAS=""        # LATEST first: `plugin update` lands the newer entry, which IS the snapshot
MKT=""        # the marketplace key the core is listed under
if command -v claude >/dev/null 2>&1; then
  bnd claude plugin marketplace update envoydev >/dev/null 2>&1
  # the core for THIS project or the account, at each scope, this project's rows first: "<scope> <id> <version>" - other catalog plugins update on their own
  ROWS=$(bnd claude plugin list --json 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const fs=require("fs"),R=p=>{try{return fs.realpathSync(p)}catch{return require("path").resolve(p)}},here=R(process.cwd());let a=JSON.parse(s);a=(Array.isArray(a)?a:a.installed||[]).filter(x=>/^alfred-code@envoydev$/.test(x.id||"")&&x.scope&&(!x.projectPath||R(x.projectPath)===here));a.sort((x,y)=>(y.projectPath?1:0)-(x.projectPath?1:0));for(const x of a)console.log(x.scope+" "+x.id+" "+x.version)}catch{}})')
  WAS=$(printf '%s\n' "$ROWS" | awk '$2~/^alfred-code@/{print $3;exit}')
  MKT=$(printf '%s\n' "$ROWS" | awk '$2~/^alfred-code@/{sub(/^[^@]*@/,"",$2);print $2;exit}')
  printf '%s\n' "$ROWS" | while read -r SCOPE ID _; do [ -n "$ID" ] && bnd claude plugin update "$ID" --scope "$SCOPE" -y </dev/null >/dev/null 2>&1; done
fi
SRC=$(for d in "$PLUGINS"/cache/*/*/*; do   # one glob: zsh aborts on a named glob that matches nothing
  PN=${d%/*}; PN=${PN##*/}; [ "$PN" = alfred-code ] || continue   # newest valid entry, any marketplace
  [ -d "$d/stack/skills" ] && [ -d "$d/stack/agents" ] && [ ! -e "$d/.orphaned_at" ] && printf '%s\t%s\n' "$(basename "$d")" "$d"
done 2>/dev/null | sort -V | tail -1 | cut -f2)
if [ -n "$SRC" ]; then
  cp -R "$SRC" "$TMP/repo"; rm -rf "$TMP/repo/.git"
else
  curl -fsSL "$REPO_URL/releases/latest/download/alfred-code.tar.gz" -o "$TMP/alfred-code.tar.gz"
  mkdir -p "$TMP/repo" && tar -xzf "$TMP/alfred-code.tar.gz" -C "$TMP/repo"
fi
printf '%s\n' "${CLAUDE_CODE_SESSION_ID:-}" > "$TMP/run-session"; if ! printf '%s\n' "$TMP" > "$MARK"; then echo "MISSING a run marker this user can write at $MARK - nothing resolved"; exit 1; fi
fi
VER=$(sed -n 's/^version: //p' "$TMP/repo/RELEASE-SOURCE" 2>/dev/null | head -1)   # the archive's; a plugin-cache entry carries none
[ -n "$VER" ] || VER=$(node -e 'try{process.stdout.write(String(require(process.argv[1]).version||""))}catch{}' "$TMP/repo/setup-plugin/.claude-plugin/plugin.json")
WIN=$(cygpath -w "$TMP" 2>/dev/null || printf '%s' "$TMP")   # the Windows spelling of the run dir; the dir itself where cygpath is absent
if [ "$STATE" = RESOLVED ]; then echo "RESOLVED TMP=$TMP WIN=$WIN ${VER:-?} seed=${ALFRED_CODE_SEED:-node} running=${WAS:-?} key=${MKT:-?} ACCOUNT=$CFG MARK=$MARK"; else echo "REUSING TMP=$TMP WIN=$WIN ${VER:-?} seed=${ALFRED_CODE_SEED:-node} ACCOUNT=$CFG MARK=$MARK"; fi
```

It prints `RESOLVED TMP=<dir> WIN=<windows spelling> <version> seed=<seed> running=<version> key=<marketplace key>
ACCOUNT=<config dir> MARK=<marker path>` on a resolve, `REUSING TMP=<dir> WIN=<windows spelling> <version> seed=<seed>
ACCOUNT=<config dir> MARK=<marker path>` on a reuse (`<version>` the snapshot's; `WIN=` is `cygpath -w` of the dir where `cygpath`
exists, else the dir; `ACCOUNT=` is `${CLAUDE_CONFIG_DIR:-$HOME/.claude}`), or one `MISSING <what>` line
and nothing else - a `MISSING` line stops the run, said with its consequence. One exception: `MISSING <tool> on the
Bash PATH` in Git Bash on Windows means the Bash tool got a Windows-form PATH (`C:\...;C:\...`). Put this line first
in the resolve block, then run the block again:
`PATH="/usr/bin:/bin:/mingw64/bin:$(/usr/bin/cygpath -u -p "$PATH" 2>/dev/null || printf '%s' "$PATH")"`. Each Bash call
is a new shell, so there every later call starts with it again: the one case where a later call sets a variable. Claude
Code asks before a PATH change, so those calls prompt. Windows Git Bash only. Only this
session's marker is reused; the marker name is derived from the project root, so two projects or two worktrees never share one.

## Every later call names the run dir

Run the resolve block exactly as written. Every other call is a body's text with its tokens written out: add no line,
merge no two calls, and fill each `<placeholder>` alone. The plugin approves the resolve block and the walk's own calls on
this run's dir inside a typed `/alfred-code:init`, `update`, `configure` or `validate`, unless the hook profile is
`minimal`, so they run with no approval prompt.

Each Bash call is its own shell, so no later call sets or expands a variable - no `$VAR`, `${...}` or `$(...)`, bar the PATH line above. A body
writes `$TMP`, `$TMP_WIN` and `$MARK` as TOKENS. Before a call runs, replace each with the value from the newest
`RESOLVED` or `REUSING` line of this run: `$TMP` with its `TMP=` dir, `$TMP_WIN` with its `WIN=` spelling, `$MARK` with
its `MARK=` path. The call you run holds the paths, never the tokens.

- **The run dir comes from the newest `RESOLVED` / `REUSING` line of this run, and from nowhere else** - never an
  `ls -dt`, a glob over `alfred-code.*`, a remembered path or a guess: two temp dirs can exist at once, and one run
  picked the other one and ran the installer with `adds=0`. The plugin's run-dir gate
  denies a call that names another session's dir, and the installer refuses another session's `--source`. After a
  compaction, or whenever the line is not in view, run the resolve block again: it prints `REUSING` with the same dir.
- **Two spellings, one temp dir.** Every SHELL path is the `TMP=` dir; a path that leaves the shell (the Read tool, a
  `pwsh -File`, a native `node` argv on Windows) is the `WIN=` spelling.
- Every artifact this run writes or reads (`raw.json`, `selection.txt`, `select.out`, `final.json`, a delta) is
  `"$TMP/<file>"`, never a bare name - a bare one resolves against whatever cwd the shell drifted to. A step's
  output that a later call reads goes to a file there, never through a process substitution (`< <(...)` hides a
  failure from `pipefail`).
- A call that names no run dir (the OS, the git top level, an environment variable) is a call of its own, never chained
  with a run-dir part. A value one call prints goes into the next as text: the installer's `--scope` word is what
  `node "$TMP/repo/scripts/install/stamp.js" scope .` printed, read first.

## Check the plugin itself is current

YOUR numbered steps ship with the plugin this SESSION loaded, the tooling with the snapshot - so compare right
after the resolve: the RESOLVED line's version against `running=`. Hooks follow an update at once; the command
and skill bodies wait for a restart - say that half waits, never that the restart loads hooks already running.

- `running=?` or a snapshot version of `?`: drop the check and emit NO line about it.
- ONE release behind: a report line, and the run CONTINUES. A MULTI-release gap: say so, recommend a restart, and offer
  to continue.
- **Never read `${CLAUDE_PLUGIN_ROOT}` from the shell** - it is expanded into a command's text at injection, not
  set in the Bash tool's environment.
- Old version dirs and a same-version re-release: `source-protocol-notes.md`.

## Narrate, don't trace

The user sees every tool call's header, so keep the machinery to few, small calls and put the meaning in your
narration lines between them:

- ONE quiet call per recompute: write the working file(s) and run `stack-select.js` in a single command, its
  output redirected to a file (`> "$TMP/select.out" 2>&1`), then read the file - never a call per file, never a
  re-run to re-read a result still in context.
- Never paste tool output (`required:` / `orphan:` dumps, listings, diffs) into the chat - the tables and banners
  you compose ARE the presentation. The one exception: a table or report the user decides from (`stack-select.js
  --table`, `plugin-settings.js`) is pasted verbatim in a fenced block BEFORE the ask about it.
- Between steps, one narration line - what just closed, what is being computed, what comes next:

```
Final rule set: the 10 recommended (customize round confirmed no changes). Folding into raw.json and recomputing the agents layer's locked set.
```

- Machinery that decides nothing (mktemp, downloads, cleanup) gets no narration; a failure: its consequence, never a stack trace.
- **Few calls means ONE call, not a parallel batch**: the resolve and any prerequisite probe go in a SINGLE Bash
  call - two in parallel are two prompts.
- A long file you CONSULT rather than quote (the AGENTS template, a catalog) is read into `$TMP` and narrated as
  a summary line, never `cat`-ed into the chat.

## Use the tools from the snapshot

Everything comes out of `$TMP/repo`, never re-fetched: the installer (`scripts/install/alfred-code.js`, `node`
on every OS), `scripts/stack-select.js` with `meta/stack-graph.json`, the `meta/` catalogs, and
`stack/AGENTS.template.md`. **Read them through the Bash tool, never the Read tool, and never interpolate `$TMP`
into a program's string literal**: a JSON file is `cat "$TMP/repo/meta/<file>.json"` or a `node -e` projection
with the path as an ARGUMENT (never `jq`, which Git for Windows does not ship); a script takes the path as an
argument (`node "$TMP/repo/scripts/<name>.js" --snapshot "$TMP/repo"`).

## Hand the same snapshot to the installer

**ONE seed, one command on every OS:** `node "$TMP/repo/scripts/install/alfred-code.js" <install|update|uninstall>
[flags]`, Unix flag spellings everywhere (`--scope`, `--selection`). A resolve line reporting `seed=shell` is
refused: print `the shell installers were removed in 2.0.0 - unset ALFRED_CODE_SEED to use the Node installer`
and stop. Never hand the seed a PowerShell spelling (`-Scope` is refused).

- Pass `--source "$TMP/repo"`: one download per run, and the run lands the revision the earlier steps read.
- **Capture the installer's own output** - one fixed form: `2>&1 | tee "$TMP/install.log"` on the call itself,
  opened with `set -o pipefail;` so `$?` is the installer's. Every later step reads `"$TMP/install.log"` - never a
  tail, never a second grep, never a second installer run for a log.
- **A harness denial of the installer call is not a question**: report it with the exact `! <command>` form the
  user can paste, name the settings rule that would pre-authorize it, and stop.

## Clean up the temp dir - ALWAYS

`rm -rf "$TMP" "$MARK"` (PowerShell: `Remove-Item -Recurse -Force $TMP, $Mark`) on EVERY exit path, after the
resolve block - by name, never a glob (zsh aborts the whole line on one that matches nothing). Never add the
plugin cache to that line: it is the CLI's own install. After cleanup a stack file is still one `cat` away in
that cache entry - never a new download. Then confirm the project tree holds only installed artifacts - no
archive, no extracted repo, no `raw.json` / `selection.txt`, no installer copy.
