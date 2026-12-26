// The shapes of `apply-plan.js final` (scripts/apply-plan/final.mts).
import type { CATEGORY_LAYER } from '../stack-select/constants.mts';
import type { CARRIED_KEYS, LAYER_KEYS, SIGNS } from './final-constants.mts';

type Sign = (typeof SIGNS)[keyof typeof SIGNS];
export type Category = keyof typeof CATEGORY_LAYER;
type LayerKey = (typeof LAYER_KEYS)[number];
/** One accepted add or remove; `scope` may be set on an added plugin alone. */
export interface Accepted { sign: Sign; category: Category; name: string; scope?: string; text: string }
export type Entry = string | { name: string; scope?: string };
export type FinalSelection = { [L in LayerKey]?: Entry[] } & { [K in (typeof CARRIED_KEYS)[number]]?: unknown };
