import type { CARRIED_KEYS, CATEGORY_LAYER, LAYER_KEYS, SIGNS } from './final-constants.mts';

export type Sign = (typeof SIGNS)[keyof typeof SIGNS];
export type Category = keyof typeof CATEGORY_LAYER;
export type LayerKey = (typeof LAYER_KEYS)[number];
/** One accepted add or remove; `scope` may be set on an added plugin alone. */
export interface Accepted { sign: Sign; category: Category; name: string; scope?: string; text: string }
export type Entry = string | { name: string; scope?: string };
export type FinalSelection = { [L in LayerKey]?: Entry[] } & { [K in (typeof CARRIED_KEYS)[number]]?: unknown };
/** A line of the accepted file that is no `+ <category> <name>`, `- <category> <name>` or `+ plugin <name> [<scope>]`. */
export class AcceptedLineError extends Error
{
    readonly line: string;
    constructor(line: string)
    {
        super(`malformed accepted line: ${line}`);
        this.line = line;
    }
}
