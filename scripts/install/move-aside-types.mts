import type { ASIDE_KIND } from './move-aside-constants.mts';

export type AsideKind = (typeof ASIDE_KIND)[keyof typeof ASIDE_KIND];
/** One user's own copy of a stack name: its kind and its bare name. */
export type AsideItem = { kind: AsideKind; name: string };
/** An own copy with the path of what sits in the project now - a folder, or a seat's flat file. */
export type OwnFind = { item: AsideItem; at: string };
