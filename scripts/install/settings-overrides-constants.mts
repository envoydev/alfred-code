// The named values of the skillOverrides re-key (install/settings-overrides.mts).
import type { OnDisk } from './settings-types.mts';

// A count of parts in words, by its number; ten and more is written in digits.
export const NUMBER_WORDS = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
// A caller that says nothing of the skills folder: no skill there is the project's own, and none stays.
export const NOTHING_ON_DISK: OnDisk = { own: () => false, stays: () => false };
// A `permissions` row that names one skill: its plugin, the skill's name, and the rest (`:*` or arguments).
export const SKILL_ROW = /^Skill\(([\w-]+:(?!\*))?([a-z0-9-]+)((?::\*| [^)]*)?)\)$/;
