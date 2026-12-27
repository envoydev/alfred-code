// away-acts-constants.mts - the named values of the away judge: its budget, its files, the close's words and the credential places.
// A flat hook module by contract (HOOK_MODULES).

export const AWAY_HOOK = 'permission-park';
export const AWAY_PART = 'away-acts';
export const AWAY_BUDGET_MS = 3000;
// One git call of a judge gets no more of the budget than this.
export const AWAY_GIT_MS = 2000;
export const LOOK_ENTRIES_MAX = 50_000;
export const LOOK_MS = 1000;
// A name of the hook's own environment that changes what docker, git, tar, curl or wget does. Claude Code itself sets GIT_EDITOR.
export const PRESET_STOPS = /^(?:COMPOSE_|DOCKER_|GIT_(?!(?:EDITOR|SEQUENCE_EDITOR|PAGER|TERMINAL_PROMPT)$|AUTHOR_|COMMITTER_)|TAR_OPTIONS$|CURL_HOME$|WGETRC$|(?:https?|all|ftp)_proxy$)/i;
export const AWAY_DONE_PREFIX = 'AWAY-DONE-';
export const AWAY_WAYS_PREFIX = 'AWAY-WAYS-';
export const DONE_LINES_MAX = 40;
export const DONE_CHARS_MAX = 9000;
// Where a close cut a listed line short.
export const CUT_MARK_RE = /(?=\.\.\.|\u2026|\[\.\.\.\])/g;
export const DONE_LEAD = 'Done alone while you were away:';
export const WAY_OUT = 'To be asked instead: type auto-run on present.';
// A line that still belongs to the done list under its label: an item of it, or a blank line. A label ends the list, unless the line
// opens with an act the list may name (`Grep TODO: x`).
export const DONE_ITEM_RE = /^\s*(?:[-*+]\s|$)/;
export const CLOSE_LABEL_RE = /^\s*(?:(?:[-*+]|#{1,6})\s+)?\**[A-Z][\w' -]{0,30}?(?:\s*\(\d+\))?\**\s*:/;
export const ITEM_MARK_RE = /^\s*(?:[-*+]\s+)?[`'"]*/;
// A close that already names the way out.
export const WAY_OUT_SAID_RE = /auto-run on present/i;
export const AWAY_PASS_REASON = 'away: the judge passed this act';
export const AWAY_CLASS = { read: 'routine', program: 'critical', 'data-file': 'critical', query: 'critical', discard: 'critical', prompt: 'routine' } as const;
// Credential places: a part of the typed or the real path, compared in lower case.
export const PLACE_PARTS: readonly string[] = ['.ssh', '.gnupg', '.aws', '.azure', '.kube', '.docker', '.netrc', '.npmrc', '.pypirc', '.git-credentials', '.mcps-secrets',
    '.secrets', 'secrets.json', 'secrets.yml', 'secrets.yaml', '.claude.json', '.pgpass', '.my.cnf', '.password-store', 'keychains', 'keyrings', '.mozilla', '.thunderbird',
    '.envrc', 'fish_history', '.zsh_sessions', 'rclone.conf'];
// Two or more parts in a row.
export const PLACE_RUNS: readonly (readonly string[])[] = [['.config', 'gh'], ['.config', 'gcloud'], ['library', 'mail'], ['library', 'messages'], ['library', 'safari'],
    ['library', 'cookies'], ['google', 'chrome'], ['.config', 'google-chrome'], ['.config', 'chromium'], ['bravesoftware'], ['microsoft', 'edge'],
    ['application support', 'firefox'], ['application support', 'arc'], ['arc', 'user data'], ['application support', 'vivaldi'], ['vivaldi', 'user data'], ['.config', 'vivaldi'],
    ['library', 'containers', 'com.apple.safari'], ['library', 'containers', 'com.apple.mail'], ['1password'], ['bitwarden'], ['keepassxc']];
export const PLACE_ROOTS: readonly string[] = ['/proc', '/dev', '/etc/shadow'];
export const PLACE_ROOTS_OK: readonly string[] = ['/dev/null'];
// `.env` and `.env.<name>`, and a `<name>.env`; the example, sample and template ones are none.
export const DOTENV_RE = /^\.env(?:\.(?!example$|sample$|template$|dist$).+)?$|^(?!(?:example|sample|template)\.env$).+\.env$/i;
export const CREDENTIAL_NAME_RE = /credential/i;
export const HISTORY_RE = /^\.\w*_history$/i;
export const KEY_FILE_RE = /\.(?:pem|pfx|p12|key|jks|kdbx|keychain|keychain-db)$/i;
// A code file named after a credential holds code: `credentials.ts` is no place in a walk.
export const SOURCE_EXT_RE = /\.(?:[cm]?[jt]sx?|cs|java|kt|go|rs|py|rb|php|swift|c|h|cc|cpp|hpp|m|mm|scala|sh|ps1|sql|css|scss|html?|vue|svelte|md)$/i;
// A walk filter the look reads as grep does: a name pattern of plain characters, `*` and `?`. A leading `**/` says any folder, which a
// name pattern already is. Anything else - a negation, a brace, a bracket, a list, a path - leaves nothing out.
export const ANY_DEPTH_RE = /^(?:\*\*\/)+/;
export const PLAIN_GLOB_RE = /^[^!/\\[\]{},\s]+$/;
export const REGEX_SPECIAL_RE = /[.+^${}()|[\]\\]/g;
