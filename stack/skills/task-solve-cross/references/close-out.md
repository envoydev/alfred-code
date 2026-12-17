# Close-out - the ceilings filing and the report shape

Read at close-out, any mode, before the close report is written.

## Doc-drift - which capture a change names

One line at most, the user decides, never auto-run: a landed change that touched an
architecture-critical surface (a schema/EF migration, a new module, a moved boundary, a new or revised
seam - anything the contract protocol versioned this run - or a new external dependency) gets
`/capture-awareness architecture` named in the close report; substantial new code + tests with an absent
or pre-change-stamped coverage doc gets `/capture-quality test-coverage-quality` the same way. Contradictions
count too: a decision this run made that contradicts an existing architecture or assessment entry
routes the same one line (update mode). The drift line lands in the user-facing close, never only an
internal note.

## File the known ceilings

File every `where | limit | revisit when` row a seat reported this run before the close: `node .claude/hooks/docs.js show awareness/ARCHITECTURE-AWARENESS.md#known-ceilings` for the rows already there and `docs.js hash` of the same ref (both report it absent the first time), then pipe the whole section - `## Known ceilings`, a `<!-- covers: -->` line naming every row's file, the table with the new rows appended - into `docs.js set awareness/ARCHITECTURE-AWARENESS.md#known-ceilings --expect <that hash>` (no `--expect` the first time; `architecture/ARCHITECTURE.md#known-ceilings`, the legacy home, in an install not yet updated). The covers line makes `docs.js where` show the ceiling to the next session on that code, and `docs.js stale` flag it once the code moves. No architecture map under the docs root, at either home above: the rows stay in the close report, and the close says so.

## The close report

The close opens with a **pending sweep** - anything undecided or unlanded is named as its own line or ask option, never dropped at the session's end (what counts: `references/close-out.md`'s `pending:` field). A flagged-but-unfixed bug also goes into the ledger or task docs BEFORE any note purge, so the purge cannot destroy its only record.

One block, no re-pasted plans or ledgers:

```text
mode: <the recorded mode> | contract: <interface + version, or n/a>
lanes: <domain> - <what landed> - <SIGNED_OFF | PUNCH_LIST | BLOCKED>   (one line per lane)
final gate: <integration-reviewer verdict, or n/a for single-domain>
pending: <each undecided or unlanded item, or none - an earlier ask still unanswered, unpushed commits (check the upstream), an undecided push, a gate still owed (a verifier not run, a review skipped - named in the user-facing text, never only in a private receipt), a bug flagged this run but not fixed>
leftovers: <what this run started and still has up, or none>
doc-drift: <the one line, or none>
ceilings: <rows filed under awareness/ARCHITECTURE-AWARENESS.md#known-ceilings, or none>
notes purged: <names|none>
```
