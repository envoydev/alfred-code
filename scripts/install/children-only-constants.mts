export const NAME_ONLY = 'name-only';

export const ROOT_SKILLS = Object.freeze({ key: 'ALFRED_CODE_ROOT_SKILLS', own: 'own', all: 'all' });

export const CATALOG_FILES = Object.freeze({
    evidence: 'evidence.json',
    graph: 'stack-graph.json',
    recommendations: 'recommendations.json',
});

export const META_DIR = 'meta';

export const CAP_LINE = '!! workspace: the root\'s file walk stopped at depth 6 - no skill is trimmed to its name this run';

export const trimLogLine = (name: string): string => `  skills: ${name} listed by name at the root - no root file needs it; to list it in full: set "skillOverrides": { "${name}": "on" } in .claude/settings.local.json`;

export const catalogLine = (file: string): string => `!! workspace: ${file} could not be read - no skill is trimmed to its name this run`;

export const sameRepoLine = (rel: string): string => `skills: nothing listed by name at the root - ${rel} shares its repository`;

export const failureLine = (message: string): string => `!! workspace: the skills listed by name could not be worked out (${message}) - no skill is trimmed to its name this run`;
