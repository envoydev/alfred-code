// The shapes of a typed selection: the words a user types after a command's name, the rows they name, and what a call remembers between two answers.
import type { Graph, Layer as AnyLayer, Selection } from '../stack-select/types.mts';

export type Layer = Exclude<AnyLayer, 'mcps'>;
export type Verb = 'add' | 'drop';
export type Command = 'configure' | 'init' | 'update' | 'validate' | 'uninstall' | 'status';
/** The asks that `--agreed` and `--refused` answer. */
export type Kind = 'needs' | 'takes' | 'clash';

/** One typed name; `layer` is the layer word that covers it, null with none. */
export interface Typed { verb: Verb; name: string; layer: Layer | null }
export interface Row { layer: Layer; name: string }
/** A typed name in its layer. `table` marks init's later answer that is a change the user made in a table. `held` marks an agreed
 *  row init has written to raw.json, so its absence there is such a change. */
export interface Placed extends Row { verb: Verb; table?: true; held?: true }
/** A row an ask is about, the rows it hangs on, and the words its line gives after the dash. */
export interface Asked extends Placed { by: Placed[]; why: string }
/** A row a later answer added or dropped, with its line in the accepted file. */
export interface Later extends Placed { text?: string }

export type Parsed =
    | { kind: 'none' }
    | { kind: 'change'; typed: Typed[] }
    | { kind: 'areas'; numbers: number[]; layers: Layer[]; typed: Typed[] }
    | { kind: 'wrong'; problem: string };

/** The answer to a naming ask: the typed name it was put for, and the rows picked in its place (none for 'Leave it out'). */
export interface NamingAnswer { asked: string; picks: { name: string; layer: Layer | null }[] }

/** `typed.json`: what the last call opened and what the answers settled so far. */
export interface Memory
{
    version: 1;
    for: Command;
    open: Record<Kind, Asked[]>;
    /** The rows an agreeing answer covered: a needed row joins, a taken row goes. */
    agreed: Placed[];
    /** The typed rows an answer took out of the line. */
    out: Placed[];
    /** The later rows 'Your line' left out. A table change stays here only while another ask is open. */
    left: Placed[];
    /** The layers the line settles, once a call ended with no ask open; null before. */
    settled: Layer[] | null;
}

export interface ResolveInput
{
    graph: Graph;
    command: Exclude<Command, 'status'>;
    typed: Typed[];
    memory: Memory;
    agreed: Kind[];
    refused: Kind[];
    always: Record<string, string[] | undefined>;
    /** The read-back; in init the picks of raw.json (second call), else the marked rows. */
    base: Selection;
    /** init alone: the rows the walk would mark, on both calls. */
    marks: Selection | null;
    /** The parent's rows, null outside a child, and the lines of ignores.txt. */
    inherited: Selection | null;
    ignored: Row[];
    /** The read-back found no hooks layer (`plan answered: hooks=no`): no hook is dropped from a list that was not read. */
    hooksUnread?: boolean;
    /** The rows a later answer added or dropped; null on the first call. In init the later answers are in `base`, so it is empty there. */
    later: Later[] | null;
}

export interface Resolved
{
    lines: string[];
    asks: number;
    memory: Memory;
    settled: Layer[];
    /** The rows the line adds and drops, agreed ones included. In init `drops` also holds a dropped row nothing marked. */
    adds: Placed[];
    drops: Placed[];
    /** The later answers that stand. */
    later: Later[];
    /** init alone: the typed adds a table took out and 'Your line' puts back. */
    restored: Row[];
    /** init alone: the typed adds 'The later answer' gave up for a table change, to take out of raw.json. */
    removed: Row[];
}
