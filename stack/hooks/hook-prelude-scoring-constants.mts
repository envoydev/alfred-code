// The scoring's named values: the switches a profile or an unset key turns on, the outputs, the ranges and the skill names.
// Read by hook-prelude-scoring.mts, a part of hook-prelude.mts.

import { SCORING_SKILLS } from './hook-prelude-constants.mts';

// The seeded-off switches strict turns on: a deterministic check, never a monitor that judges the
// model's habits (those stay log-only until measured) nor instrumentation (measurement, not a check).
export const STRICT_ON = new Set(['TURN_CHECK']);
// The switches an unset key reads as on.
export const DEFAULT_ON = new Set(['SCORING']);
// The automatic outputs, in the order every list of them is printed, and the phrase the injected line names each by.
export const SCORING_AUTOMATIC = Object.freeze(['designer-plan', 'root-cause', 'inline-plan']);
export const SCORING_PHRASES = Object.freeze({ 'designer-plan': 'designer plan file', 'root-cause': 'root-cause verdict', 'inline-plan': 'inline plan for work started now' });
// The outputs an unset or empty ALFRED_CODE_SCORING_OUTPUTS grades.
export const SCORING_OUTPUTS_DEFAULT = Object.freeze(['designer-plan']);
// The range a scoring level, a run cap and a stall may take, typed or from the environment, and the value an unset or invalid one reads as.
export const SCORING_LEVEL = Object.freeze({ min: 60, max: 100, unset: 80 });
export const SCORING_ROUNDS = Object.freeze({ min: 1, max: 10, unset: 3 });
export const SCORING_STALL = Object.freeze({ min: 1, max: 10, unset: 3 });
// A typed stack names the skill as a word of the prose: the slash form anywhere, a `<command-args>` row counting (the `>`
// and `<`), or the bare name right after a usage word - 'using', 'with', 'via', 'run', 'stack', 'through'. A bare name in
// other prose ('why did mode-output-scoring not run?') is talk about the tool, never a stack (final review 4).
export const STACK_RE = /(?:^|[\s(>])(?:\/|(?:using|with|via|run|stack|through)\s+(?:the\s+)?)mode-output-scor(?:ing|er)(?=[\s.,;:)!?<]|$)/i;
// The skills that READ a plan rather than write one (the backstop's T2 exemption), and the names producerMarks looks for.
export const PLAN_READERS = Object.freeze(['task-implement', 'task-verify-plan', 'task-verify-code']);
export const MARKED = Object.freeze([...PLAN_READERS, ...SCORING_SKILLS]);
