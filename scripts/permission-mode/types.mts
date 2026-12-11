// The shapes of the permission-mode script (scripts/permission-mode/).
import type { MODES } from './constants.mts';

export type Mode = (typeof MODES)[number];

export type Command = { kind: 'show'; root: string } | { kind: 'set'; root: string; mode: Mode };

export type JsonObject = Record<string, unknown>;
