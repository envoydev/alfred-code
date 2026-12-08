// The default selection: the files it reads and the lines it says. The stack list itself is `scan-evidence-stacks/`.

export const RECS_FILE = 'recommendations.json';
export const GRAPH_FILE = 'stack-graph.json';
export const EVIDENCE_FILE = 'evidence.json';
export const ALWAYS_KEY = 'always';
export const PICK_LAYERS = ['skills', 'agents', 'rules', 'hooks', 'plugins', 'mcps'] as const;
// The layers `scan-evidence` reports that init pre-selects: an MCP server ships no more, so none is picked.
export const EVIDENCE_LAYERS = ['skills', 'plugins'] as const;
export const LINE_OF_LAYER: Record<(typeof PICK_LAYERS)[number], string> = {
    skills: 'skill', agents: 'agent', rules: 'rule', hooks: 'hook', plugins: 'plugin', mcps: 'mcp',
};

export const KEEP_EXISTING_LINE = 'selection: kept - this project already holds an install, so it is refreshed as it is and never widened (--all installs the whole library)';
export const NO_RECOMMENDATIONS_LINE = "selection: the snapshot's recommendations could not be read - installing the whole library";
export const NOTHING_INSTALLED_LINE = 'selection: this project holds a stamp but no install, so it takes the default for a new one (--all installs the whole library)';
export const SURFACE_LINE = 'selection: every .NET project here is a class library, so no .NET stack is picked - /alfred-code:init asks which surface they serve, or pass --selection';
export const WHOLE_LIBRARY_HINT = '--all installs the whole library';
export const BASELINE_WORD = 'always';
export const EVIDENCE_WORD = 'evidence';
