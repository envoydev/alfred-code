import path from 'path';
import type { DocDef } from './preferences-session-types.mts';
import { prelude } from './preferences-session-base.mts';


export const PREFS = 'preferences';
// The hand-over order is the priority order: the user's own two docs first, the captured project doc after them.
export const CODE_DOCS: DocDef[] = [
  { key: 'PERSONAL-CODE', file: 'PERSONAL-CODE-PREFERENCES.md', entries: true },
  { key: 'ARCHITECTURE', file: 'ARCHITECTURE-PREFERENCES.md', entries: true },
  { key: 'PROJECT-CODE', file: 'PROJECT-CODE-PREFERENCES.md', sectioned: true },
];
export const GIT_DOC: DocDef = { key: 'GIT', file: 'GIT-PREFERENCES.md' };
export const PERSONAL_DOC: DocDef = { key: 'PERSONAL', file: 'PERSONAL-PREFERENCES.md' };
// preferences.js caps the doc at 3,000 chars; the push cuts a hand-edited one a little past that, at a line or a word.
export const PUSH_CAP = 3200;
export const ALL_DOCS = [...CODE_DOCS, GIT_DOC];
// The pasted text's budget, ONE room for both holds of a call (git first); the frame lines around it stay under 1,000
// more, so a denial stays under Claude Code's 10,000-char hook output cap. preferences.js caps the git doc at 5,000, so
// it fits whole and leaves the code docs room beside it; the user's code and architecture docs have no doc cap (the
// user's ruling of 2026-10-22) - what does not fit one room comes with the retry, one entry at most 5,000.
export const INLINE_CAP = 7000;
// Under this much room left after the git doc, the code docs wait for the retry instead of being named in a crumb.
export const CODE_MIN_ROOM = 1000;
export const DOC_READ_BYTES = 512 * 1024;
export const EDIT_TOOLS = /^(Write|Edit|MultiEdit|NotebookEdit)$/;
// A navigation server's two edit tools, by name under any registration (docs-session-pretool.mts NAV_EDIT).
export const NAV_EDIT = /^mcp__.+__(?:rename_symbol|safe_delete_symbol)$/;
// A filesystem server's five write tools - the set the config and cross-project guards take (audit 2026-11-03 SYS-02;
// append_file and copy_file, batch 74) - and the keys naming what each writes: a write, an edit or an append its `path`, a
// move its `source` and `destination` (hooks audit 2026-11-29 B2-X1), a copy its `destination` alone (it only reads its
// source, so holding the source would be a false edit hold). An edit_file dry run writes nothing.
export const FS_WRITE = /^mcp__.+__(?:write_file|edit_file|move_file|append_file|copy_file)$/;
export const FS_COPY = /^mcp__.+__copy_file$/;
export const FS_PATH_KEYS = Object.freeze(['path', 'source', 'destination']);
export const FS_DRY_RUN = /^mcp__.+__edit_file$/;
// Its symbol lookups, which read code as a Read does - a seat told to locate before it reads may never call Read.
export const NAV_READ = /^mcp__.+__(?:find_symbol|find_referencing_symbols|get_symbols_overview|find_declaration|find_implementations)$/;
// The harness's own readers and the input key naming what each reads: a Grep and an LSP call read code as a Read does, so
// a judge that greps instead of locating skips no part (the user's ruling of 2026-10-22, 'Hold both, steer off Grep').
export const READ_PATH = new Map([['Read', 'file_path'], ['Grep', 'path'], ['LSP', 'filePath']]);
export const GREP_STEER = 'Locate a symbol through the navigation tools your start line orders (LSP first) - Grep is for a literal you already located.';
// The shell's grep words, which earn the same line.
export const SHELL_GREP = /^(?:grep|egrep|fgrep|rg|select-string|sls)$/i;
// The main session's RUN - the last orchestration skill it started, typed (UserPromptExpansion) or called (Skill), bare
// only: another plugin's skill is its own. A review run's first Skill call runs with the code docs as context, and a typed one is
// handed them, its first reads bringing the rest (the user's ruling of 2026-10-22, 'Hold its first review skill'); the
// architecture analyzer is handed the architecture doc only inside an architecture quality run, never the map capture's.
export const RUN_NAME = /^(?:(?:alfred-)?(?:capture|loop|task|issue|mode)-[\w-]+|review-code|review-security|code-review|security-review)$/;
const REVIEW_RUN = /^(?:review-code|review-security|code-review|security-review|loop-code-quality|loop-architecture-quality)$/; // legacy
const ARCH_RUN = /^loop-architecture-quality$/; // legacy
// The types a session record holds. A record an older version wrote has one `part`, 'chain' for every type.
export const partsMarked = (marks: { parts?: unknown; part?: unknown }): string[] | undefined => (Array.isArray(marks.parts) ? marks.parts.map(String)
  : marks.part === 'chain' ? ['architecture-quality', 'code-quality', 'test-coverage-quality'] : typeof marks.part === 'string' && marks.part ? [marks.part] : undefined);
// A capture-quality or loop-quality run goes by its types (hook-prelude.mts qualityParts, recorded beside the run; an older copy's
// capture name is read from its words there): the code and architecture types review the code, the architecture type reads the
// architecture doc (2026-10-29).
export function runKinds(run: unknown, parts: readonly string[] | undefined): { review: boolean, arch: boolean } {
  const name = String(run || '');
  const p = prelude();
  const held = parts ?? (p && typeof p.qualityParts === 'function' ? p.qualityParts(name, '') : []);
  const arch = ARCH_RUN.test(name) || held.includes('architecture-quality');
  return { review: arch || REVIEW_RUN.test(name) || held.includes('code-quality'), arch };
}
// A design run in the chat ends in a plan and may never edit a scoped file, so no edit hold hands it the code docs: its
// load is handed them beside the skill's own text and never denied (item 4 gap D, 2026-10-25). A seat has its start's.
export const DESIGN_RUN = /^(?:task-design|issue-diagnoser|task-build-from-scratch)$/;
// A reader that prints the whole file, and the words that cut what a reader prints (a pipe into head reads a peek).
export const WHOLE_READER = /^(?:cat|bat|less|more|nl|type|get-content|gc)$/i;
export const PARTIAL_WORD = /^(?:head|tail|grep|egrep|fgrep|rg|sed|awk|wc|cut|select-string|sls|select-object)$/i;
export const PARTIAL_FLAG = /^-(?:TotalCount|Head|Tail|First|Last)$/i;
// The shell words that print a file's text, as a Read does; `wc` and `ls` print none of it.
export const SHELL_READ = /^(?:cat|bat|less|more|nl|type|get-content|gc|head|tail|grep|egrep|fgrep|rg|sed|awk|cut|select-string|sls)$/i;
// The read-only judges: a solution designer, a verifier, the three seats whose findings a preference shapes - the
// code-quality analyzer, the security auditor and the integration reviewer - and the output scoring, which grades a plan
// against the docs its producer read, handed the code docs. The architecture
// analyzer, which reports smells, is handed the architecture doc alone (the user's ruling of 2026-10-22). A bare name is
// the stack's own only where the install stamp records its copy (the copy route). A project's own agent of the same name,
// or another plugin's, is no judge here: like any seat it gets the code docs only by the C10 rule, `seatGetsPush`.
export const JUDGE = /^(?:[\w-]*solution-designer|[\w-]+-verifier|code-quality-analyzer|security-auditor|integration-reviewer|output-scoring)$/;
export const ARCH_SEAT = /^architecture-analyzer$/;
// The built-in seats that never write: they get no push at their start (C10, 2026-11-27). A closed set - any other built-in,
// general-purpose among them, may edit. The built-in `web-fetch` seat needs no entry: Claude Code runs SubagentStart hooks
// for it from managed settings only (code.claude.com/docs/en/hooks, 'SubagentStart').
export const READ_ONLY_BUILTINS = Object.freeze(['Explore', 'Plan', 'claude-code-guide', 'statusline-setup']);
// A seat definition's own `tools:` entry (a line, or a list of `- tool` lines under it) inside its frontmatter, the edit
// tools that make a seat write, and the grant of every tool.
export const SEAT_FRONTMATTER = /^---\r?\n([\s\S]*?)\r?\n---/;
export const SEAT_TOOLS_ENTRY = /^tools:[ \t]*([^\n]*(?:\n[ \t]*-[^\n]*)*)/m;
// L2-26: the seat's own `disallowedTools:` entry, same shape. A seat denied both Edit and Write cannot write, whatever `tools:` grants.
export const SEAT_DISALLOWED_ENTRY = /^disallowedTools:[ \t]*([^\n]*(?:\n[ \t]*-[^\n]*)*)/m;
export const seatDenies = (list: string, tool: string) => new RegExp(`(?:^|[\\s,"'[-])${tool}(?=$|[\\s,"'\\]])`).test(list);
export const SEAT_EDIT_TOOL = /(?:^|[\s,"'[-])(?:Edit|Write|MultiEdit|NotebookEdit)(?=$|[\s,"'\]])/;
export const SEAT_ALL_TOOLS = /^["']?\*["']?$/;
export const STAMP_BYTES = 64 * 1024;
// The stamp line of the full copy route, whose seats sit on `picked-agents:` (copiedSeats).
export const STAMP_COPY_ROUTE = /^seats-route:[ \t]*copy[ \t]*$/m;
// The locked keys the seed carries, for an install whose seed is not beside this hook.
export const KNOWN_LOCKED = /^(?:consent|checkpoint|safety|attribution|checks)$/;
export const SEED = path.join(import.meta.dirname, '..', 'skills', 'capture-preferences', 'references', 'git-seed.md');
