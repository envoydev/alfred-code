// The words of the move-aside step: the kinds a user's own copy can be, where the backup sits, and the lines it logs.
export const ASIDE_KIND = { agent: 'agent', skill: 'skill', rule: 'rule', hook: 'hook' } as const;

/** The folder of the data root that holds the dated backups. */
export const BACKUP_FOLDER = 'backup';

/** The kinds `ownCopies` looks for: the two that have a copy in `.claude` the installer skips for the user's own. */
export const OWN_COPY_KINDS = [ASIDE_KIND.skill, ASIDE_KIND.agent] as const;

/** A flat seat file keeps its extension in the backup, so it reads as the file it was. */
export const FLAT_SEAT_SUFFIX = '.md';

/** A name's first backup is the bare name; a taken one counts up from this number. */
export const FIRST_TAKEN_NUMBER = 2;

export const ASIDE_LINE = /^(agent|skill|rule|hook) ([A-Za-z0-9][A-Za-z0-9._-]*)$/;

export const SAY = {
    moved: (kind: string, name: string, rel: string): string => `moved aside: ${kind} ${name} -> ${rel}`,
    backup: (rel: string): string => `backup: ${rel} - remove it with: node -e "require('fs').rmSync('${rel}',{recursive:true})"`,
    notOwn: (kind: string, name: string): string => `move-aside: ${kind} ${name} - not your own copy now, left as it is`,
    notInstalled: (kind: string, name: string): string => `move-aside: ${kind} ${name} - this run does not install it, left as it is`,
    failed: (kind: string, name: string, why: string): string => `move-aside: ${kind} ${name} could not be moved (${why}) - left as it is`,
    leftBehind: (kind: string, name: string, why: string): string => `move-aside: ${kind} ${name} - ${why}`,
} as const;
