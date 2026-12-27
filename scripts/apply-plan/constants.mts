// The named values of the apply chain (scripts/apply-plan/): its modes, flags, exit codes and usage, and the installer-log lines `report` keeps.
import { GROUPED_FLAG } from './grouped-constants.mts';

export const MODE = { check: 'check', plan: 'plan', report: 'report', final: 'final' } as const;
export const EXIT = { ok: 0, failed: 1, usage: 2 } as const;
export const FLAG = {
    repo: '--repo', selection: '--selection', graph: '--graph', hooksAnswered: '--hooks-answered', grouped: GROUPED_FLAG,
    installed: '--installed', picked: '--picked', scope: '--scope', deltaOut: '--delta-out', root: '--root',
    keepPins: '--keep-pins', scopeOf: '--scope-of', docsVersioning: '--docs-versioning', instructionsFile: '--instructions-file', instructionsAt: '--instructions-at',
    memory: '--memory', memoryCopy: '--memory-copy', seatsRoute: '--seats-route', agents: '--agents', agentsMine: '--agents-mine',
    keptForChild: '--kept-for-child', otherChanges: '--other-changes',
    reportFor: '--for', log: '--log', delta: '--delta', accepted: '--accepted', out: '--out',
} as const;

/** The flags each mode takes: `value` is followed by its value, `bool` stands alone. */
export const MODE_FLAGS: Readonly<Record<keyof typeof MODE, { value: readonly string[]; bool: readonly string[] }>> = {
    check: { value: [FLAG.repo, FLAG.selection, FLAG.graph], bool: [FLAG.hooksAnswered, FLAG.grouped] },
    plan: {
        value: [FLAG.repo, FLAG.installed, FLAG.selection, FLAG.picked, FLAG.scope, FLAG.deltaOut, FLAG.root, FLAG.scopeOf, FLAG.docsVersioning, FLAG.instructionsFile, FLAG.instructionsAt,
            FLAG.memory, FLAG.seatsRoute, FLAG.agents, FLAG.agentsMine, FLAG.keptForChild, FLAG.otherChanges],
        bool: [FLAG.keepPins, FLAG.memoryCopy],
    },
    report: { value: [FLAG.reportFor, FLAG.log, FLAG.delta], bool: [] },
    final: { value: [FLAG.installed, FLAG.accepted, FLAG.out, FLAG.graph], bool: [] },
};
export const USAGE = `usage: node scripts/apply-plan.js check --repo <snapshot> --selection <raw.json|final.json> [--hooks-answered] [--graph <file>] [--grouped]
       node scripts/apply-plan.js plan --repo <snapshot> --installed <installed.json> --selection <selection.txt> --picked <final.json> --scope <scope> --delta-out <file>
            [--root <project>] [--keep-pins] [--scope-of <item>=<scope>]... [--docs-versioning <v>] [--instructions-file <v>] [--instructions-at <v>]
            [--memory <v> [--memory-copy]] [--seats-route <v>] [--agents <list>] [--agents-mine <list|team>] [--kept-for-child '<line>']... [--other-changes <n>|none]
       (--other-changes: a count, or none)
       node scripts/apply-plan.js report --for configure|validate --log <install.log> --delta <delta.out>
       node scripts/apply-plan.js final --installed <installed.json> --accepted <accepted.txt> --out <final.json> [--graph <file>]`;

/** `--other-changes none` is what the walk's text leads to for no accepted row: it counts as 0. */
export const NO_OTHER_CHANGES = 'none';
export const COUNT = /^\d+$/;

/** The start of the one installer call, `$TMP` unexpanded: the run-dir gate matches this literal form. */
export const RUN_HEAD = 'node "$TMP/repo/scripts/install/alfred-code.js" update --source "$TMP/repo"';
export const NOTHING_TO_APPLY = 'nothing to apply';
/** What the raw delta file holds for no change, as `derive-state --delta` prints it. */
export const NO_DELTA = 'none';
/** A flag value that Bash reads as it stands. */
export const PLAIN_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;
export const DROP_WORD = /^drop /;

/** The two lines of `update-preflight --offers` that say what the project's instruction file is. */
export const INSTRUCTIONS_NAME_LINE = /^instructions-file: .*\banswer=(agents|claude|none)\b/m;
export const INSTRUCTIONS_PLACE_LINE = /^instructions: (none|claude|root|split)\b/m;
/** The answers of those lines that name no one file or place, so any answer differs from them. */
export const UNSETTLED: ReadonlySet<string> = new Set(['none', 'split']);

// The lines of the installer's log both reports keep. The last alternative says the Cursor rule files were left alone, which a one-line run summary would hide.
const KEPT_BY_BOTH = /installed-only: (dropping|--drop|skill .* stays loaded)|plugin disabled|plugin disable failed|scope, not this run|narrower than this run|managed scope|removed \(dropped\)|overwriting a hand-edited copy|agents: .*Cursor rule files? /;
/** The lines each report keeps; configure's own last two are the installer's refusal of an agents answer the walk took. */
export const REPORT_PATTERNS = {
    validate: [KEPT_BY_BOTH],
    configure: [KEPT_BY_BOTH, /plugin moved|plugin move failed|!! agents: |!! variables: ALFRED_CODE_AGENTS|instructions: (Cursor|git shows) /],
} as const;
export const REFRESHED = /installed\/refreshed this run/;
export const KEEP_PARKED_PLUGIN = /^keep-parked plugin (\S+)/;
export const DROPPING_PLUGIN = /installed-only: dropping plugin (\S+)/;
export const DROP_NOT_APPLIED = /installed-only: --drop (.+?) not applied - something kept requires it/;
