// The named values of the library check (library-check-command.mts and library-check/).
import type { CopyKind } from './types.mts';

// The kinds of copy a stamp lists, in the order their rows print.
export const COPY_KINDS: readonly CopyKind[] = ['skills', 'agents', 'rules'];
// What a copy's row says of it.
export const STATE = Object.freeze({ ok: 'ok', missing: 'missing', drift: 'drift', behind: 'behind' });
export const STATE_WHY: Readonly<Record<string, string>> = Object.freeze({
    drift: 'edited in the project since update wrote it',
    missing: 'listed in the stamp, absent from the project',
    behind: 'the running stack ships a newer version',
});

// alfred-docs-root.md is never byte-identical between the pristine SOURCE (which ships the
// `__DOCS_ROOT__` placeholder) and the PROJECT copy (which the installer substitutes the resolved
// path into, then hashes) - so a raw source-vs-stamp hash compare would read it as permanently
// 'behind'. Restore the placeholder's CURRENT resolved value into the source content before
// hashing, so the normalised comparison matches what an up-to-date copy actually holds.
// alfred-preferences.md names its docs by the same substituted root (2026-10-21).
export const ROOTED_RULES: ReadonlySet<string> = new Set(['alfred-docs-root', 'alfred-preferences']);

// A `skillOverrides` value: the default, and the two that refuse a model's Skill call ('name-only' only hides the description).
export const MODE_ON = 'on';
export const REFUSED_MODES: ReadonlySet<unknown> = new Set(['off', 'user-invocable-only']);

// The release that moved every skill into the project and every seat into a library copy.
export const MOVED_IN = '2.1.0';

export const ROW = Object.freeze({
    nativeMissing: 'native-rule-missing',
    nativeUnmarked: 'native-rule-unmarked',
    nativeUnpicked: 'native-rule-unpicked',
    linkMissing: 'link-missing',
    linkDangling: 'link-dangling',
    linkUnpicked: 'link-unpicked',
    linkYours: 'link-yours',
    seatDenyLeft: 'seat-deny-left',
    excludeDrift: 'exclude-drift',
    agentsSharedRepo: 'agents-shared-repo',
});

// A row that is a note: named in the output, never counted as a finding.
export const NOTE_ROWS: ReadonlySet<string> = new Set([ROW.nativeUnmarked, ROW.linkYours, ROW.agentsSharedRepo]);

export const KIND = Object.freeze({ skills: 'skills', agents: 'agents' });
export const FILE = Object.freeze({ settings: 'settings.json', local: 'settings.local.json' });
export const EXCLUDES_KEY = 'claudeMdExcludes';
export const MARKDOWN_EXTENSION = /\.md$/;

export const rulePath = (name: string): string => `.claude/rules/${name}.md`;
export const linkPath = (kind: string, name: string): string => `.claude/${kind}/${name}`;
export const settingsPath = (file: string): string => `.claude/${file}`;

export const WHY = Object.freeze({
    nativeMissing: 'a picked rule with no native file - Claude Code does not load it; /alfred-code:update writes it',
    nativeUnmarked: 'a file of yours stands in for the stack\'s rule of this name - kept, and the stack\'s text does not load here',
    nativeUnpicked: 'a native file of a rule this project no longer picks; /alfred-code:update removes it',
    nativeUnserved: 'a native file of a rule, and Claude Code is not served here (ALFRED_CODE_AGENTS); /alfred-code:update removes it',
    linkMissing: 'a picked item with no link or recorded copy in .claude; /alfred-code:update links it',
    linkDangling: 'a link into the store whose target is gone; /alfred-code:update removes it',
    linkUnpicked: 'a link the stamp records, into the store, for an item this project does not pick; /alfred-code:update removes it',
    linkYours: 'kept, yours - update leaves it: a link into the store that the stamp does not record and no pick lists',
    seatDenyLeft: (seat: string, file: string): string => `Agent(alfred-code:${seat}) in ${file} does nothing - seats are no plugin item now${file === FILE.local
        ? ', and a project-scope update removes it' : '; /alfred-code:update removes it'}`,
    excludeDrift: (missing: number, stale: number): string => `claudeMdExcludes differs from the chain's: ${missing} missing, ${stale} the stack wrote that no longer apply; /alfred-code:update rewrites them`,
    agentsSharedRepo: (root: string): string => `this folder has no repository of its own under ${root}, which links agents - a session here also lists that root's seats`,
});
