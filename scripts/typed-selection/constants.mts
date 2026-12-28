// The named values of a typed selection: its words, its commands, the first words of its asks and the limits of a suggestion.
import type { Command, Kind, Layer, Verb } from './types.mts';

export const VERBS: Record<string, Verb> = { add: 'add', drop: 'drop', remove: 'drop' };
export const LAYER_WORDS: Record<string, Layer> = {
    rule: 'rules', rules: 'rules', agent: 'agents', agents: 'agents', skill: 'skills', skills: 'skills',
    hook: 'hooks', hooks: 'hooks', plugin: 'plugins', plugins: 'plugins',
};
/** The walk's order, which every printed list follows. */
export const LAYER_ORDER: readonly Layer[] = ['rules', 'agents', 'skills', 'hooks', 'plugins'];
export const FILLER = new Set(['only', 'just', 'the', 'and', 'also', 'please', 'then']);
/** A word that limits or turns a line, which the grammar cannot follow: a line with one stops. `only` is filler: the released docs say it carries no meaning. */
export const TURNING = new Set(['keep', 'not', 'no', 'without', 'except', 'but', 'instead', 'dont', 'never', 'leave', 'retain', 'excluding', 'than']);
export const COMMANDS: readonly Command[] = ['configure', 'init', 'update', 'validate', 'uninstall', 'status'];
export const KINDS: readonly Kind[] = ['needs', 'takes', 'clash'];

/** A character the run-dir gate takes in no quoted phrase (`ARG.phrase`, scripts/run-dir-gate/constants.mts); a run of white space is one space. */
export const STRANGE_CHAR = /[^A-Za-z0-9._:@,=+\s-]/;
export const DOCS_FLAG = /(?:^|\s)--docs-versioning(?:=(\S*)|\s+(?!--)(\S+)|(?=\s|$))/i;
export const DOCS_VALUES = new Set(['git', 'local']);
export const DOCS_COMMANDS = new Set<Command>(['configure', 'update']);
/** A request for docs versioning in words; no row holds this word. */
export const DOCS_WORD = 'versioning';

/** The status areas by word; a layer word is the area of its layer (scripts/status-tables/constants.mts AREAS). */
export const AREA_WORDS: Record<string, number> = { environment: 6, usage: 7, docs: 8 };
export const LAYER_AREA: Record<Layer, number> = { skills: 1, agents: 2, rules: 3, hooks: 4, plugins: 5 };
export const AREA_COUNT = 8;

/** A row is close to a typed name at this many edits or fewer, and at most half the typed name's length. */
export const CLOSE_EDITS = 3;
/** The rows an 'unknown' line names. */
export const CLOSE_ROWS = 2;
/** A shorter typed name is not looked for inside the rows' names. */
export const INSIDE_LENGTH = 4;

/** The first words of the five asks (setup-plugin/references/typed-change.md): the gate knows a kind by them. */
export const TYPED_ASK = {
    unknown: /^\s*No item is named (\S+)\. Which one did you mean\?/,
    twoLayers: /^\s*Two layers hold (\S+): [a-z]+ and [a-z]+\. Which one\?/,
    needs: /^\s*Your items need \d+ more: /,
    takes: /^\s*Dropping .+ takes \d+ more with it: /,
    clash: /^\s*Your line and a later answer do not fit: /,
} as const;
/** The option that agrees and the one that refuses, per kind, by the first words of its label. */
export const ANSWER = {
    needs: { agreed: /^Add them too\b/, refused: /^Leave out what needs them\b/ },
    takes: { agreed: /^Drop them all together\b/, refused: /^Keep \S/ },
    clash: { agreed: /^The later answer\b/, refused: /^Your line\b/ },
} as const;
export const LEAVE_OUT = /^Leave it out\b/;
export const STOP_HERE = /^Stop here\b/;
export const WALK_INSTEAD = /^Walk the areas instead\b/;
export const BOTH = /^Both\b/;

export const USAGE = {
    configure: 'usage: /alfred-code:configure [--docs-versioning git|local] [add|drop <names> [<layer>] ...]',
    init: 'usage: /alfred-code:init [add|drop <names> [<layer>] ...]',
    update: 'usage: /alfred-code:update [--docs-versioning git|local] [add|drop <names> [<layer>] ...]',
    validate: 'usage: /alfred-code:validate [add|drop <names> [<layer>] ...]',
    uninstall: 'usage: /alfred-code:uninstall [[drop] <names> [<layer>] ...]',
    status: 'usage: /alfred-code:status [<layer>|environment|usage|docs|<1-8>|all|<name> ...]',
} as const satisfies Record<Command, string>;
export const EXIT = { failed: 1, usage: 2 } as const;
