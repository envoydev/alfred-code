// scorecard-constants.mts - the named values of scorecard-command.mts: the caps, the output table and the patterns the finding reader uses.
import type { Decision, OutputSpec } from './scorecard-types.mts';

export const BLOCKER_CAP = 60;
export const SELF_HELD = "a SELF grade cannot pass: the draft waits for the user's approval or an independent grade";
// A revise has to gain this much over the round before it, or the loop asks instead. Not the stall count of `level` mode
// (ALFRED_CODE_SCORING_STALL, a number of rounds).
export const MIN_RISE = 5;
// In `level` mode a round is progress when it beats the best value before it by this much (the user's 1 point), while the best is under the level.
export const MIN_BEST = 1;
export const SLUG_RE = /^[a-z0-9-]{1,64}$/;
const ID_RE = '[0-9a-f]{8}';
// The lines of rounds.log this script writes and reads back.
export const LOG_LINE = {
    output: /^output: (\S+)$/,
    target: /^target: (.+)$/,
    grade: new RegExp(`^(\\d+) (\\d+) (${ID_RE})(?: (regrade-of|retry-of) (${ID_RE}))?$`),
    released: new RegExp(`^released (${ID_RE})( accepted below the level)?$`),
    final: new RegExp(`^final (${ID_RE})$`),
    bought: new RegExp(`^bought (${ID_RE})$`),
    offered: new RegExp(`^asked (${ID_RE}) offer-fix$`),
    fixing: new RegExp(`^fixing (${ID_RE})$`),
    stopAsked: new RegExp(`^asked (${ID_RE}) (ask-continue|withhold-final)$`),
    asked: new RegExp(`^asked (${ID_RE}) (ask-continue|withhold-final|offer-fix)$`),
} as const;
export const DECISIONS: readonly Decision[] = ['accept', 'revise', 'answer', 'keep'];
// The files of a slug folder beside rounds.log.
export const FOLDER_FILE = { answers: 'answers.md', task: 'task.md', inputs: 'inputs.md' } as const;

// The docs each output's grader is handed (spec 5.13), as paths under the docs root: a folder ends with `/`, `target` is
// the --target file, `skill:<name>/<path>` sits beside this skill's folder. references/outputs.md is the same map for
// people, held equal by tests/habits-scoring-card-rubrics.test.mts.
const PREFERENCE_DOCS: string[] = ['preferences/PERSONAL-CODE-PREFERENCES.md', 'preferences/ARCHITECTURE-PREFERENCES.md', 'preferences/PROJECT-CODE-PREFERENCES.md'];
const ASSESSMENTS: string[] = ['quality/CODE-ASSESSMENT.md', 'quality/ARCHITECTURE-ASSESSMENT.md'];
// The map under awareness/ since 2026-10-29, at its legacy home in an install not yet updated; the run book under its new
// name, or its legacy one - inputsOf hands the one layout.mts runBookKey picks, so a hand copy left at the old name is not.
const DESIGN_DOCS: string[] = ['awareness/ARCHITECTURE-AWARENESS.md', 'awareness/references/', 'architecture/ARCHITECTURE.md', 'architecture/references/',
  ...PREFERENCE_DOCS, 'decisions/', ...ASSESSMENTS];
export const RUN_BOOK_DOCS: string[] = ['awareness/RUN-AND-DEBUG-AWARENESS.md', 'awareness/PROJECT-AWARENESS.md'];
// Each output: its rubric in ../references/ (R1, R10), its runs per attempt ('rounds' = the run cap, inline-plan one),
// whether it is graded without a typed stack, its producers (spec section 6) and its docs.
export const OUTPUTS = {
  'designer-plan': {
    rubric: 'rubric-designer-plan.md', runs: 'rounds', automatic: true,
    skills: ['task-design', 'habits-plan-writing', 'task-solve', 'task-solve-cross', 'task-build-from-scratch', 'loop-quality'],
    seats: ['<stack>-solution-designer'], docs: DESIGN_DOCS,
  },
  'root-cause': {
    rubric: 'rubric-root-cause.md', runs: 'rounds', automatic: true,
    skills: ['issue-diagnoser'], seats: ['issue-diagnoser-ci', 'issue-diagnoser-runtime'], docs: [...DESIGN_DOCS, ...RUN_BOOK_DOCS, 'work/diagnoses/'],
  },
  'inline-plan': { rubric: 'rubric-inline-plan.md', runs: 1, automatic: true, skills: ['habits-execution-strategy'], seats: [], docs: ['target'] },
  'topic-explainer': { rubric: 'rubric-topic-explainer.md', runs: 'rounds', automatic: false, skills: ['habits-explain-topic'], seats: [], docs: PREFERENCE_DOCS },
  ticket: { rubric: 'rubric-ticket.md', runs: 'rounds', automatic: false, skills: ['habits-create-ticket'], seats: [], docs: [] },
  'upgrade-plan': {
    rubric: 'rubric-upgrade-plan.md', runs: 'rounds', automatic: false, skills: ['task-version-upgrade'], seats: [],
    docs: ['skill:task-version-upgrade/references/upgrade-playbooks.md'],
  },
  pick: { rubric: 'rubric-pick.md', runs: 'rounds', automatic: false, skills: ['task-build-from-scratch'], seats: [], docs: [] },
  custom: {
    rubric: 'rubric-custom.md', runs: 'rounds', automatic: false, skills: [], seats: [],
    docs: [...PREFERENCE_DOCS, ...ASSESSMENTS, 'awareness/RELATED-PROJECTS-AWARENESS.md'],
  },
} satisfies Record<string, OutputSpec>;
export type OutputName = keyof typeof OUTPUTS;

export const FIELDS = ['Failure', 'Trigger', 'Cost', 'Evidence', 'Fix'];
// An item opens on its tag after a bullet, a number or a heading mark, bold or not - `- **[BLOCKER]** B1`, `1. [BLOCKER]`,
// `### [BLOCKER] B1` (final review 1: each of those once read as no finding, and the draft passed at 100).
export const ITEM_RE = /^\s*(?:[-*+]|\d+[.)]|#{1,6})\s+(?:\*\*|__)?\[(BLOCKER|MATERIAL|MINOR)\](?:\*\*|__)?\s*(.*)$/i;
// A line that reads as a BLOCKER or MATERIAL finding no item took: the word leading the line, or its tag outside an item.
export const LEAD_RE = /^\s*(?:[-*+]|\d+[.)]|#{1,6})?\s*(?:\*\*|__)?\s*(?:BLOCKER|MATERIAL)\b/;
export const TAG_RE = /\[(?:BLOCKER|MATERIAL)\]/i;
// A label in any case, bold or not, followed by `:` - `Failure mode` read as Failure (R33).
export const LABEL_RE = /(?<![A-Za-z])\*{0,2}(failure(?:\s+mode)?|trigger|cost|evidence|fix)\*{0,2}\s*:/gi;
export const NEEDS_RE = /\[needs:\s*([^\]]*?)\s*\]/gi;
export const PLAN_DIR_RE = /[\\/]plans[\\/]([^\\/]+)[\\/]\1\.md$/;
