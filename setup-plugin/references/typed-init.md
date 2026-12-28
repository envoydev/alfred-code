# `/alfred-code:init` with a typed selection - the install phase

Read right after the phase file, in one `cat` with `typed-change.md`, only where words were typed after the name. That file
holds the line, the answers and the five questions; this one replaces the parts of `init-install.md` named here. Every
other step, ask and banner stays as written.

## After step 3 - the first call

Run it after step 3a's suggestions and before step 4's banner, over the stacks just confirmed:

```bash
node "$TMP/repo/scripts/typed-selection.js" --for init --words "<the words after the name>" [--agreed needs|takes|clash]... [--refused needs|takes|clash]... --recs "$TMP/repo/meta/recommendations.json" --stacks <confirmed,csv> [--found "$TMP/found.json"] [--inherited "$TMP/parent.json"] [--selection "$TMP/raw.json"] --out "$TMP/typed.json"
```

`--found` goes with it where the evidence scan ran, `--inherited` in a child (`init-child.md`). Leave `--selection` out here.
Answer its asks as `typed-change.md` says. At `asks: 0` it has written:

- `raw.json` - for each layer the line names, the rows the walk would mark, plus the adds, less the drops. The other layers
  are empty. This is the walk's running file: fold each walked layer's picks into it, and never write it anew.
- `dropped.json` - every row the line drops, an agreed one included.
- `ignores.txt`, in a child alone - a dropped row the parent holds, one `<category> <name>` line each.

On `settled: none` it writes no selection. Say that nothing of the line is left, and walk every layer as with nothing typed.

## Steps 4 to 8 - a settled layer beside a walked one

- **A layer of the `settled:` line is answered.** Print its banner with one line, and no table and no ask:
  `[step 6/10 - skills] <n> marked + <k> of your line - <d> dropped (your request) · next: hooks` - `<k>` the layer's `add:`
  rows, `<n>` its rows in `raw.json` less `<k>`, and ` - <d> dropped` only where the line drops in that layer.
- **Every other layer is walked as `walk.md` says.** Its table call takes the dropped rows too:

  ```bash
  node "$TMP/repo/scripts/stack-select.js" --selection "$TMP/raw.json" --table <layer> --recs "$TMP/repo/meta/recommendations.json" --stacks <confirmed,csv> [--found "$TMP/found.json"] [--inherited "$TMP/parent.json"] --dropped "$TMP/dropped.json"
  ```

  A dropped row shows `-`, in a child `ignored`, with 'your request' as its reason. The user can still pick it. Picking an
  `ignored` one takes its line out of `ignores.txt`.
- **The plugins layer settled:** its two follow-up asks, the plugin settings and where an optional item installs, are put
  for a plugin the line added. A plugin the line drops can be on already, for the account: after step 10's installer call it
  goes by 'What the installer call does not do' of `typed-change.md`.
- **The experience ask is one of this command's own steps:** with `habits-dev-time` among the picks, marked or added by the
  line, step 8 still ends with it.

## Before step 9 - the second call

Where any layer was walked, run the call again with `--selection "$TMP/raw.json"`, after the last layer's answer, and again
after each reopened table (a blocker's 'Drop the affected items' reopens a settled layer too), before step 9 runs again.
Three changes open the 'Your line and a later answer' question: a pick that needs a row the line drops, a row of your line
taken out in a table (or a row it needs that you agreed to add), and a dropped row picked there. A needed row and its item
both taken out go with no question. A pick that needs another row of a settled layer opens the 'Your items need' one. At `asks: 0` go on with step 9: the script has written `raw.json`, `dropped.json` and `ignores.txt` with the
answers in them. With all five layers settled and no table reopened there is no second call.
