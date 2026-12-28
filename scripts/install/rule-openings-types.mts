// The shape of the rule openings (install/rule-openings.mts).

/** a rule's name and the hash of every opening it has shipped */
export type Openings = Map<string, Set<string>>;
