#!/usr/bin/env node
// receipt-command.mts - write the COMMIT-GATE / PUSH-GATE receipt the guard-ungated-commit hook reads, run through receipt.js, with every field git
// can state filled from git: `head:` is the live HEAD (the empty tree's id while the repository holds no commit yet), `spec:` counts and names the files the act takes in, and the
// `format:` / `security:` lines carry that same count. Only the judgment lines come from the caller. Hand-written
// receipts were refused 37 times in 3 weeks for those mechanical fields alone - a spec count off by the files the
// commit takes in (12), a review claiming security with no security: line (16), a head: another commit had moved
// past (about 9) - each a blocked act and a re-written file (hooks review 2026-10-16).
// Dependencies: none - Node.js built-ins and git.
// Usage, from the project (any folder of its repo):
//   node receipt.js commit --verified "<what was reviewed>" (--authorized "<user's words>" | --answered "<label>")
//        --probe "<what ran, or NOT RUN - reason>" --format "<format check command, or none>" --findings "<count or none>"
//        [--security "<categories checked and verdicts>"] [--carried "<cycle id>, reviewed <date>"]
//        [--paths <path>... | --all | --tree] [--dry-run]
//   node receipt.js push --verified "<what is published>" (--authorized | --answered) --probe "<...>" --findings "<count or none>" [--scope "<...>"]
//   node receipt.js commit|push --waived "<the user's words skipping the review>"
//   node receipt.js clear commit|push
// --findings reads `none` or `<n> BLOCKER, <m> MATERIAL, <k> MINOR`; free text is refused. A BLOCKER or MATERIAL count above 0 is
// written only on --answered with the exact label `Commit with the findings named` (commit) or `Push with the findings named`
// (push); typed words (--authorized) never waive a finding. A commit with such a count appends `<ISO time> <blocker> <material>` to
// COMMIT-FINDINGS beside the receipts; a push sums that ledger and refuses a --findings below the sum; `clear push` empties it once nothing is ahead of the upstream.
// The commit set: the index, plus the changes under --paths (a `git add <paths>` or `git commit <paths>` the act runs),
// or plus every tracked change with --all (`git commit -a`); with nothing staged and no flag, the whole tree. The
// docs root, the data root's state/ (where the receipt lives, `<data root>/state/approvals/`) and statistics/, and what
// was untracked when the session began are left out, as the guard leaves them out. Exit 0 = written (or printed with
// --dry-run); 2 = refused, with the reason on stderr.
import { existsSync, realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Args, Ctx, Gate } from './receipt-types.mts';
import { USAGE } from './receipt-constants.mts';
import { gateOf, parseArgs, Refusal } from './receipt-args.mts';
import { hasOpen, ledgerSum, parseFindings, refuseBelowLedger, refuseOpenWithoutPick } from './receipt-findings.mts';
import { commitBody, pushBody, requiredCounts, securityVerdict, waivedBody } from './receipt-lines.mts';
import { appendLedger, clearReceipt, commitFiles, entriesIn, ledgerFile, ledgerText, locate, print, pushFiles, receiptFile, refuse, reviewedHead, shownPath, writeReceipt } from './receipt-effects.mts';

const ENTRY_FILE = fileURLToPath(new URL('./receipt.js', import.meta.url));
const IS_MAIN = process.argv[1] !== undefined && existsSync(process.argv[1]) && realpathSync(process.argv[1]) === realpathSync(ENTRY_FILE);

function build(gate: Gate, args: Args, ctx: Ctx): string
{
    if (args.waived !== undefined) return waivedBody(args.waived);
    const counts = requiredCounts(gate, args);
    // A push carries the open counts of the commits going out (the ledger); a lower --findings than their sum is refused.
    if (gate === 'push') refuseBelowLedger(counts, ledgerSum(ledgerText(ctx), ledgerFile(ctx)));
    refuseOpenWithoutPick(gate, args, counts);
    const head = reviewedHead(ctx, gate);
    const security = securityVerdict(args);
    return gate === 'commit' ? commitBody(args, head, security, commitFiles(ctx, args, head)) : pushBody(args, head, security, pushFiles(ctx), entriesIn(ctx));
}

function clear(word: string | undefined): void
{
    const gate = gateOf(word);
    if (!gate) throw new Refusal(USAGE.clear);
    const ctx = locate();
    clearReceipt(ctx, gate);
    print(`cleared ${shownPath(receiptFile(ctx, gate))}\n`);
}

function write(word: string | undefined, args: Args): void
{
    const gate = gateOf(word);
    if (!gate) throw new Refusal(USAGE.write);
    const ctx = locate();
    const body = build(gate, args, ctx);
    const file = receiptFile(ctx, gate);
    if (!args['dry-run'])
    {
        // the ledger row first: a failed append refuses the receipt, so a commit never lands with its open count unrecorded
        const open = gate === 'commit' && args.waived === undefined ? parseFindings(String(args.findings)) : null;
        if (open && hasOpen(open)) appendLedger(ctx, open);
        writeReceipt(file, body);
    }
    print(`${args['dry-run'] ? 'would write' : 'wrote'} ${shownPath(file)}:\n${body}`);
}

function main(argv: string[]): void
{
    const args = parseArgs(argv);
    const [verb, which] = args._;
    if (verb === 'clear') clear(which);
    else write(verb, args);
}

if (IS_MAIN)
{
    try { main(process.argv.slice(2)); }
    catch (e)
    {
        if (e instanceof Refusal) refuse(e.message);
        throw e;
    }
}
