// context.mts - the locals of the repo lint's main that its lifted runs read or write, as one type (Rule L of the file-splits plan, task H9).
// Nothing here is a value: main makes one object of this type per call and passes it to every run.

import type { StackManifest, HtmlRows, SharedRules } from './constants.mts';

export type LintContext = {
    dirs: string[];
    raw: StackManifest;
    primary: { active: Map<string, string>; commented: Map<string, string> };
    HOUSE_REPO: string;
    manualSkills: Set<string>;
    modelOnlySkills: Set<string>;
    known: Set<string>;
    matchedNonSkill: Set<string>;
    html: HtmlRows;
    pluginsManifest: { active: Set<string>; commented: Set<string> };
    mcpsManifest: { active: Set<string>; commented: Set<string> };
    rulesChecked: number;
    agentsChecked: number;
    stackGraph: typeof import('../stack-graph.mts');
    sharedRules: SharedRules | null;
    sharedRuleCount: number;
    sharedRuleCopies: number;
};
