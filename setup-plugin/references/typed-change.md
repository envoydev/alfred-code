# A typed selection - the line after a command's name

Read by `/alfred-code:init`, `configure`, `update`, `validate` and `uninstall` on a line with words alone, in a `cat` of its
own before the first call below. The line is the user's answer for each layer it names: that layer gets no table and no
ask but the five below. ONE script reads the line, and the plugin's `guard-layer-table.js` reads it the same way. So never
work out by hand what a word means, what an item needs or what a drop takes with it.

## The line

- A verb - `add`, `drop` or `remove` - opens a group. Exact item names follow it, in any letter case. A comma counts as a
  space, a full stop or a colon behind a name is dropped, and `only`, `just`, `the`, `and`, `also`, `please` and `then`
  carry no meaning.
- `keep`, `not`, `no`, `without`, `except`, `but`, `instead`, `dont`, `don't`, `never`, `leave`, `retain`, `excluding` and
  `than` stop the line on the usage line: what limits or turns a line is not followed. A drop under a layer word that does
  not hold the name is asked about.
- A layer word - `rule`, `agent`, `skill`, `hook`, `plugin`, or its plural - covers a whole list. First in its group, it
  covers the names after it (`add skills a b and agents c d`); else the names before it (`add a b skills and c d agents`).
- A name with no layer word takes the one layer that holds it.

## The parent of a joined child - `update` and `validate`, once, before the first call

`init`, `configure` and `uninstall` have read it already. Its rows are what `- from root` is marked by:

```bash
node "$TMP/repo/scripts/workspace.js" status --root . > "$TMP/workspace.out" 2>&1 ; grep -E '^(workspace: parent |!!)' "$TMP/workspace.out"
```

On `workspace: parent none` there is no parent: leave `--inherited` out below. On `workspace: parent <rel>` read the parent's
set, `<scope>` being the word the first of these two calls prints:

```bash
(cd "<rel>" && node "$TMP/repo/scripts/install/stamp.js" scope .)
```

```bash
(cd "<rel>" && node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope <scope> --installed-only --print-plan --plan-out "$TMP/parent.json" > "$TMP/parent.out" 2>&1)
```

**A parent that cannot be read** - for every command that reads it, `configure` and `uninstall` included. It is one of: a
call that fails, a `parent-read:` other than 0, or a `!!` line of the status call that ends in `is not valid JSON`, `<rel>`
then being the word behind `parent` in that line. With a `drop` or `remove` in the line, stop: print 'The parent at <rel>
could not be read, so a drop cannot be settled here - nothing was changed' with the last line of `"$TMP/parent.out"`, where
there is one, and remove `$TMP` as every exit does. With adds alone, go on without `--inherited` and say that the parent's
rows could not be marked.

A `!!` line that names `.alfred/workspace.json` with no folder before it is this project's own record, not a parent: run the
call below without `--inherited`. It stops a drop with its own sentence, which names the file.

## The call

```bash
node "$TMP/repo/scripts/typed-selection.js" --for <command> --words "<the words after the name>" [--agreed needs|takes|clash]... [--refused needs|takes|clash]... --installed "$TMP/installed.json" [--inherited "$TMP/parent.json"] [--accepted "$TMP/accepted.txt"] --out "$TMP/typed.json"
```

- `--words` takes the words as typed, on one line with single spaces, less `--docs-versioning` and its value.
- `--inherited` goes with it in a joined child, in each call of the run: the parent's set is in that file.
- `--accepted` belongs to the second call of `update` and `validate`. `init` has its own form, in `typed-init.md`.
- Its output stays in the tool result: no redirect, no `tee`, no other command behind it. The guard holds every writing
  step until the newest result prints `asks: 0`, and it reads that line from the result.

| It prints | Do |
|---|---|
| `settled: agents, skills` | these layers are answered |
| `add:` / `drop:` | a change - name each in the close; `- from root` and `- ignored here` mark a joined child's own word over its parent |
| `already:` | nothing changes for it - one line |
| `moved: <name> - agent, not skill` | say '<name> is an agent, not a skill' |
| `locked:` | it stays, with the reason printed |
| `plan answered: hooks=no` | the hooks layer is not walked, so that hook stays - say it in the close |
| `orphan:` | it stays; the close names it and the reason |
| `takes:` | `uninstall` alone: it goes with the drop |
| `out:` | an answer took it out of the line - name it in the close |
| `still out:` / `still in:` | `init` alone: an earlier answer moved it for an item a later one took out - name it in the close |
| `flags:` | `update` alone: the installer call's `--add` and `--drop` words |
| `ask <kind>:` | put that kind's question below |
| `settled: none` | nothing of the line is left - the command says how it goes on |
| `asks: 0` | the files are written, or the flags printed: go on |

An exit 2 prints what was wrong, with the usage line where the words were, an exit 1 why a file could not be read or why a
drop is not settled. Paste it, remove `$TMP` and end the turn. Nothing was written.

An added item that the project holds as its own copy - its name in the read-back's `own_copies`, a `kept` line of the install
log - stays the user's file. Say so in one line, and name `/alfred-code:validate` with nothing typed, which can move it
aside.

An added `skill habits-dev-time` brings no experience ask: a typed line puts no question beyond the ones below. Where the
command does not put that ask itself, run this after the installer call:

```bash
node "$TMP/repo/stack/skills/habits-dev-time/scripts/profile.js" show --root .
```

With no `held:` line neither value is set, and the close prints one line: 'Time estimates: set
ALFRED_CODE_DEVELOPMENT_EXPERIENCE and ALFRED_CODE_PROJECT_EXPERIENCE - /alfred-code:configure with nothing typed asks
for them, and so does the skill at its first use.'

## The answers - every one runs the call again

Put the open `ask` lines of one result in one AskUserQuestion call, one question per kind, or one per name for the first
two (4 questions a call at most). Each question stands alone, with no table before it. Keep its first words as written: the
guard knows the kind by them. Then run the call again:

- **A naming answer changes the words.** Take the asked name out of its list. Put the picked row at the end of the line as
  a group of its own, `add <name> <layer>` or `drop <name> <layer>`. 'Both' adds two groups, 'Leave it out' none. A layer
  word or a verb left with no name goes out too. With no name left there is no call: `init` and `validate` go on as with
  nothing typed, the others end with nothing changed.
- **The agreeing option** - 'Add them too', 'Drop them all together', 'The later answer' - adds `--agreed <kind>`.
- **The refusing option** - 'Leave out what needs them', 'Keep <name>', 'Your line' - adds `--refused <kind>`. The words
  stay as typed: the script leaves the items out itself. Never edit its files by hand.
- A flag answers the question just put, once: `typed.json` keeps it, so the next call does not carry it again.

**What counts as an answer** - the guard reads it by the same rule:

- An option's label, in any letter case, counts in every question.
- One exact item name, typed beside the options of 'No item is named' or 'Two layers hold', is a pick too. For a text of
  letters, digits, spaces and `. _ : @ , = + -` alone the script says whether it is one:

  ```bash
  node "$TMP/repo/scripts/typed-selection.js" answer --asked <name> --typed "<the text>"
  ```

  `pick: <name> <layer>` goes into the line like a picked row, and `pick: <name>` without a layer word.
- Anything else is no answer: `no answer` from the script, any other text, two options at once, a skipped or a refused
  question. Say so and put the question again.
- Of two answers to one question the newest that counts stands. Build the words from the line as typed, with that one.

`ask unknown` - one question per name, its rows from the line. With no row after `closest:`, 'Leave it out (Recommended)'
comes first. Add 'Walk the areas instead' as the last option in `configure`, `init` and `validate`, 'Stop here' in `update`
and `uninstall`.

The line says which group the name stands in. On `ask unknown: <name> (drop) - closest: ...` the order is another, in every
command: 'Stop here (Recommended)' comes first, with a close row or with none, and the close rows follow unmarked, then
'Leave it out'. Where that makes four options, 'Walk the areas instead' is left out. Why: the marked option is taken alone on
an unattended run, and it must never remove an item nobody named.

```ask
No item is named <name>. Which one did you mean?
- '<closest row> (Recommended)' - <its layer>
- '<next closest>' - <its layer>
- 'Leave it out' - the rest of your line goes on
```

'Walk the areas instead': remove nothing - the script has cleared the files it writes for the walk, and no other step reads
`typed.json`. Make no further call of it, and go on as a run with nothing typed. 'Stop here': remove `$TMP` and end, nothing changed; where it was the marked option, show the command's
usage line, `usage: /alfred-code:<command> [add|drop <names> [<layer>] ...]`.

`ask two-layers`:

```ask
Two layers hold <name>: <layer> and <layer>. Which one?
- '<the layer most of this line names> (Recommended)' - this one alone
- '<the other layer>' - this one alone
- 'Both' - each of them
```

`ask needs` - one question for all its rows:

```ask
Your items need <k> more: <each item - what needs it>. Add them too?
- 'Add them too (Recommended)' - your items do not work without them
- 'Leave out what needs them' - <those named items> are not added; the rest of your line goes on
```

`ask takes` - one question for all its rows, `<name>` being every dropped item they require:

```ask
Dropping <name> takes <k> more with it: <each item - what it requires>. Go on?
- 'Keep <name> (Recommended)' - nothing of this group is dropped; the rest of your line goes on
- 'Drop them all together' - <name> and the <k> named here go
```

`<each item>` is each `ask takes:` row's name as the script prints it, and every one stands there: the plugin's gate reads
the names, and an answer to a question without one agrees to nothing. With more than 12 rows, print the rows in your message
first and write 'the <k> listed above' there.

`ask clash` - a second call's alone:

```ask
Your line and a later answer do not fit: <each pair - the later row and the typed row it needs>. Which one stands?
- 'Your line (Recommended)' - <the later rows> stay as they were
- 'The later answer' - <the typed rows> are taken out of your line
```

Where every `ask clash:` line says `in a table`, 'The later answer (Recommended)' comes first and 'Your line' is not marked:
the later answer is the user's own pick of that very row. A line that says `which needs it` names two rows: the question
names both, and 'The later answer' drops both.

## What the installer call does not do - in all five commands

The installer call carries out every `add:`, `drop:` and `takes:` row but the two kinds below. The run does these itself. Its
close says what the last read shows, and never 'dropped' for a row that is still on.

**A row the parent holds,** `- from root`, in a joined child. The parent keeps it; this project ignores it. `init` has it in
`ignores.txt`, and `update` in its `flags:` line. In `configure`, `validate` and `uninstall`, run this once per such row
before the installer call, and give the plan call `--other-changes <their number>`, so that the installer runs. A `skipped:`
line of `validate` for such a row is no miss: the ignore carries it out.

```bash
node "$TMP/repo/scripts/workspace.js" ignore --root . --add '<category> <name>'
```

**A dropped plugin,** after the installer call. The installer leaves another marketplace's plugin on. Read
`claude plugin list --json`. Its rows are the entries whose `id` starts with `<name>@`, at user or managed scope or with this
project as `projectPath`. For each one that is enabled:

- **Project or local scope:** show `claude plugin uninstall <name> --scope <its scope>`, then run it.
- **User scope:** show `claude plugin disable <name> --scope <scope>`, with `local` where `<scope>` is `user`, then run it. That
  switches it off here alone. Its uninstall command would take it from every project: it is printed for the user and not run.
- **Managed scope:** the organization set it. Run nothing.

Then read the list again, and say 'gone' where no row is left, 'off here' where each row left is disabled, else 'still on' with
the scope and the error the command printed.
