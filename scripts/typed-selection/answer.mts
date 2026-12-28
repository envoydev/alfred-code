// What an answer to one of a typed walk's asks says, by one rule: an option's label counts, and for a naming ask one exact item name too; any
// other text is no answer. The table gate reads the transcript with it, and `typed-selection.js answer` a text for the walk. Pure.
import type { Catalog } from './catalog.mts';
import { BOTH, LAYER_WORDS, LEAVE_OUT, STOP_HERE, WALK_INSTEAD } from './constants.mts';
import type { Layer, NamingAnswer } from './types.mts';

export interface Option { label: string; description: string }
/** A naming ask: the name it was put for, the layers it offers ('Two layers hold'; none for 'No item is named') and its options. */
export interface NamingAsk { asked: string; layers: Layer[]; options: Option[] }

const plain = (text: string): string => text.replace(/\(recommended\)/i, '').trim().replace(/\s+/g, ' ').toLowerCase();

/** The option an answer is, in any letter case and with or without its mark; null for any other text, two options at once included. */
export const optionOf = (options: readonly Option[], answer: string): Option | null => options.find((o) => plain(o.label) === plain(answer)) ?? null;

/** The rows a naming answer puts in the place of the asked name, none for 'Leave it out'; 'walk' for 'Walk the areas instead', 'stop' for 'Stop here'; null for no answer. */
export function readNaming(ask: NamingAsk, answer: string, catalog: Catalog): NamingAnswer['picks'] | 'walk' | 'stop' | null
{
    const rowOf = (name: string, told: Layer | null): NamingAnswer['picks'] =>
    {
        const held = catalog.get(name);
        return [{ name, layer: held?.length === 1 ? held[0] ?? null : told }];
    };
    const option = optionOf(ask.options, answer);
    if (option === null)
    {
        const name = answer.trim().toLowerCase();
        return catalog.has(name) && name !== ask.asked ? rowOf(name, null) : null;
    }
    if (LEAVE_OUT.test(option.label)) return [];
    if (STOP_HERE.test(option.label)) return 'stop';
    if (WALK_INSTEAD.test(option.label)) return 'walk';
    const layerIn = (text: string): Layer | null => text.toLowerCase().match(/[a-z]+/g)?.map((w) => (Object.hasOwn(LAYER_WORDS, w) ? LAYER_WORDS[w] : undefined)).find((l) => l !== undefined) ?? null;
    if (ask.layers.length > 0)
    {
        if (BOTH.test(option.label)) return ask.layers.map((layer) => ({ name: ask.asked, layer }));
        const layer = layerIn(option.label);
        return layer !== null && ask.layers.includes(layer) ? [{ name: ask.asked, layer }] : null;
    }
    const [name = '', ...rest] = plain(option.label).split(' ');
    return rowOf(name, layerIn(rest.join(' ')) ?? layerIn(option.description));
}
