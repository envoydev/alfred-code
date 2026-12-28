// Small questions about a value the scripts ask in many places. Pure: a value in, an answer out.

/** Tells whether a value is an object with keys: no array and no null. */
export const isPlainObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** Tells whether a value is an object of any kind, an array included; null is none. */
export const isObjectOrArray = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;

/** Writes a text as the source of a regular expression that matches it letter for letter. */
export const escapeRegExp = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The message of a caught error, or the caught value as text where it is no `Error`. */
export const errorText = (caught: unknown): string => (caught instanceof Error ? caught.message : String(caught));

/** The code Node gives a caught error, such as `ENOENT`; undefined where it has none. */
export const errorCode = (caught: unknown): string | undefined => (typeof caught === 'object' && caught !== null && 'code' in caught && typeof caught.code === 'string' ? caught.code : undefined);

/** A settings value as a line prints it: a text in single quotes, anything else as JSON. */
export const shownValue = (value: unknown): string | undefined => (typeof value === 'string' ? `'${value}'` : JSON.stringify(value));
