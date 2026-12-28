// The docs versioning variable, the two values it takes, and where a ranked answer came from (spec D2).
export const KEY = 'ALFRED_CODE_DOCS_VERSIONING';

export const VALUES = Object.freeze({ git: 'git', local: 'local' });

export const RANK = Object.freeze({
    flag: 'flag',
    carry: 'carry',
    reseed: 'reseed',
    own: 'own',
    firm: 'firm',
    chain: 'chain',
    seed: 'seed',
});

/** The answers a run holds itself, or reads from a file it could read: over an unread variables file only these stand. */
export const HELD_SOURCES: readonly string[] = Object.freeze([RANK.flag, RANK.carry, RANK.own]);

// The notices (spec D6b, D7). The marker sits on the data root's `.gitignore` head line; a told entry records a value said once.
export const MARKER_PATTERN = new RegExp(`${KEY}=(${Object.values(VALUES).join('|')})`);
export const SHARED_SCOPES = Object.freeze(['project', 'user']);
export const TOLD = Object.freeze({ chained: 'versioning:', pulled: 'versioning-pulled:' });

export const chainedNotice = (value: string, seed: string): string => `docs versioning ${value} comes from the workspace and changed .alfred/.gitignore, which git tracks - teammates without the workspace read ${seed}; set ${KEY} here to share it`;
export const pulledNotice = (value: string, chain: string, file: string): string => `docs versioning ${value} in ${file} came from another machine and outranks the workspace's ${chain} - remove the entry to inherit, or keep it to share ${value}`;
export const staleSeedNotice = (rel: string): string => `workspace: ${rel} holds a docs versioning seed from an older release, so it hands none on - update ${rel} first`;
export const lagNotice = (rel: string, value: string): string => `workspace: ${rel} reads versioning ${value} from here - its .gitignore files follow at its next update`;
