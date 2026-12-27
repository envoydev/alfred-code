# `/alfred-code:update` with a typed selection

Read in one `cat` with `typed-change.md`, after `update-walk.md`, only where items were typed after the command's name. That
file holds the line, the answers and the questions; this one says where its calls stand in the walk.

## The first call - before step 2 of the walk

The word `node "$TMP/repo/scripts/install/stamp.js" scope .` prints is `<scope>` below. Then the installer's own read-back,
which writes nothing outside `$TMP`:

```bash
node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo" --scope <scope> --installed-only --print-plan --plan-out "$TMP/installed.json" > "$TMP/plan.out" 2>&1
```

Run the call of `typed-change.md` as `--for update`, in a joined child after that file's read of the parent and with
`--inherited "$TMP/parent.json"`. A `drop:` row marked `- from root` stays in the parent: the installer writes it as this
project's own ignore line. At `asks: 0` go on with step 2 of the walk; the `flags:` line is not used yet. On `settled: none`
say that nothing of the line is left, and go on as a plain refresh.

## What the line changes in the walk

- **The offers of step 2.** An offer of a layer on the `settled:` line is not asked and not taken, unless the line names it;
  the close lists it with `/alfred-code:configure`. A `parent-held` offer of such a layer still arrives from the parent, with
  no `--drop` and no ignore line: only the user's own no ignores it. Offers of the other layers are asked as written.
- **The second call,** after step 2's answers and before the installer call of whichever path runs. Write one
  `+ <category> <name>` line per taken offer to `$TMP/accepted.txt`, an empty file where none was taken, and run the call
  again with `--accepted "$TMP/accepted.txt"`. The second call is always made: the guard holds the installer until it has
  printed `asks: 0`.
- **The installer call** takes the words of that second `flags:` line as printed, in place of the taken offers' own `--add`.
  `flags: none` adds nothing. The flags of `renamed` and `was-off` rows, and of a not taken `parent-held` offer in another
  layer, stay beside them. A `was-off` row that the line adds passes no `--drop`: the drop would win over your add.
- **A dropped plugin,** after that call: 'What the installer call does not do' of `typed-change.md`.

The report names each `add:` and `drop:` row and each offer left out.
