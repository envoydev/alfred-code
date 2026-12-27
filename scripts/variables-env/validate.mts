// What a catalog row says of a value: its first sentence, and why a held value does not fit. Pure.
import { experienceProblem } from '../../stack/hooks/layout.mts';
import type { Validate } from './types.mts';

// The first sentence of a catalog `what`, whole, on one line. An abbreviation (`e.g.`, `i.e.`) ends no sentence.
export function firstSentence(what: string | undefined): string
{
    const flat = (what ?? '').replace(/\s+/g, ' ').trim();
    const end = flat.search(/(?<!\be\.g|\bi\.e)\.(?=\s|$)/);
    return end === -1 ? flat : flat.slice(0, end);
}

const orList = (items: string[]): string => (items.length > 1 ? `${items.slice(0, -1).join(', ')} or ${items[items.length - 1]}` : (items[0] ?? ''));

// The reason a held value fails the row's `validate` shape, or null. The row's `off` value always passes.
export function invalidReason(validate: Validate | undefined, value: string): string | null
{
    if (!validate?.type) return null;
    if (validate.off !== undefined && value === validate.off) return null;
    const whole = /^\d+$/.test(value);
    const n = Number(value);
    switch (validate.type)
    {
        case 'enum':
            return validate.values?.includes(value) ? null : `expected ${orList(validate.values ?? [])}`;
        case 'percent':
            return whole && n >= (validate.min ?? 0) && n <= (validate.max ?? 100) ? null : `expected a percent from ${validate.min ?? 0} to ${validate.max ?? 100}`;
        case 'int':
            return whole && n >= (validate.min ?? 0) && n <= (validate.max ?? Infinity) ? null : `expected a whole number from ${validate.min ?? 0} to ${validate.max ?? 'any'}`;
        case 'tokens':
            return whole && n >= (validate.min ?? 0) ? null : `expected a whole number of tokens, ${validate.min ?? 0} or more`;
        case 'hours':
            return /^\d+(\.\d+)?$/.test(value) || (validate.follow !== undefined && value === validate.follow) ? null
                : `expected a number of hours, 0 or more${validate.follow ? `, or '${validate.follow}'` : ''}`;
        case 'text':
        {
            const why = experienceProblem(value);
            return why === null ? null : `expected one line of 1 to ${validate.max ?? 200} characters - ${why}`;
        }
        case 'csv':
        {
            if (!validate.values) return null;
            const bad = value.split(',').map((s) => s.trim()).filter((s) => s !== '' && !validate.values?.includes(s));
            return bad.length ? `expected a csv of ${orList(validate.values)}` : null;
        }
        default:
            return null;
    }
}
