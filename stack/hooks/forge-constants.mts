// The forge classifier's named values: the concepts a call can be, how they rank, and what a lexicon may hold.

export const CONCEPTS = Object.freeze({
  MERGE: 'change.merge', BRANCH: 'branch.write', CREATE: 'change.create', RELEASE: 'release.write',
  ANNOTATE: 'change.annotate', PIPELINE: 'pipeline.write', WATCH: 'pipeline.watch', READ: 'read',
});
export const { MERGE, BRANCH, CREATE, RELEASE, ANNOTATE, PIPELINE, WATCH, READ } = CONCEPTS;
export const PUBLISH: Set<string> = new Set([MERGE, BRANCH]);
export const PREF_HOLD: Set<string> = new Set([MERGE, BRANCH, CREATE, RELEASE]);
// Which result wins when one command carries several: a publish, then an unknown (it may be one), then the rest.
export const RANK: Record<string, number> = { [MERGE]: 7, [BRANCH]: 7, [CREATE]: 5, [RELEASE]: 5, [PIPELINE]: 3, [ANNOTATE]: 3, [WATCH]: 2, [READ]: 1 };
// Verb classes, strongest first: a tool or a command naming two verbs is read by the stronger.
export const VERB_ORDER = ['merge', 'push', 'create', 'write', 'pipeline', 'annotate', 'watch', 'read'];
export const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS']);
export const LEX_KEYS = ['nouns', 'groups', 'verbs', 'shellVerbs', 'watchFlags', 'mergeFlags', 'armWords', 'selectors', 'changeKeys', 'refKeys', 'tagKeys',
  'headKeys', 'forgeServerWords', 'apiCommands', 'interpreters', 'requestCalls', 'paths', 'hints'];
// A change or a pipeline named by its number.
export const NUMBER_RE = /^#?\d+$/;
// A number in any word of a command, a flag's value behind `=` included.
export const NUMBERED_WORD = /(?:^|=)#?\d+$/;
// The words a tool's own name may hold where a bare `pull` only downloads.
export const DOWNLOAD_WORDS = new Set(['pull', 'git', 'docker', 'image', 'images', 'model']);

// ---- what an overlay may add to the vocabulary ----------------------------------------------------------------------
export const NEVER_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
export const HOST_KEY = /^[A-Za-z0-9.-]{1,253}$/;
export const CLI_NAME = /^[A-Za-z0-9._-]{1,64}$/;
export const FORMULA = /^[a-z0-9][a-z0-9+_.@-]{0,63}$/;
// What keeps a curl config that is not there from being a download's own: a name the shell builds, a forge path in the
// text, and a `cd` before the call.
export const BUILT_WORD = /[$~{]/;
export const FORGE_PATH = /\/pulls\/|\/merges?\b|\bapi\./i;
export const CD_WORD = /^(?:cd|pushd)$/;
