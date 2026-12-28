// away-acts-prompts-constants.mts - the tables and way texts of the permission-prompt judge (away-acts-prompts.mts and its parts).
// Each list is what may pass: a program takes a shortened or joined option, so a flag on none of them stops.
// A flat hook module by contract (HOOK_MODULES).

export const WAY_PART = (parts: string): string => `Send this part alone: ${parts} - and the rest without it, as a call of its own. The rest is then judged by itself.`;
export const WAY_ADDRESS = (parts: string): string => `Send the fetch alone with its address written out, no variable in it, and the rest as a call of its own: ${parts}`;
export const WAY_COMPOSE = (command: string): string => `The .env here can name another compose file, so the command must name it. Run in place of that part: ${command}`;
export const WAY_SHAPE = (scratch: string): string => `Send each delete or fetch as a call of its own, every path and address written out in full: no variable but the scratch folder's own, no brace, no glob, no \${...:?}. This shape passes: rm -rf "${scratch}/<name>" "${scratch}/<name>". Send the rest as another call.`;
export const REST_KEY = 'rest:';
export const COMPOSE_KEY = 'compose:';
export const SHAPE_KEY = 'shape:';
export const WALK_KEY = 'walk:';
// The programs whose call is worth sending apart from a command nobody can read in full.
export const APART_NAMES: readonly string[] = ['rm', 'rmdir', 'curl', 'wget'];
// The `$(...)` of a part is judged this deep.
export const INNER_MAX = 2;

export const SLEEP_MAX = 60;
// Files git or a guard of this stack reads by name: taking one away changes what the next call is judged by.
export const GUARD_READS_RE = /(?:^|\/)(?:\.git(?:attributes|ignore|modules)$|\.claude-plugin(?:\/|$))/i;
export const RM_FLAGS = /^(?:-[rRfvd]+|--(?:recursive|force|verbose|dir))$/;
export const RM_RECURSES = /^(?:-[a-zA-Z]*[rR][a-zA-Z]*|--recursive)$/;
export const GIT_RM_FLAGS = /^(?:-r|-q|--quiet)$/;
// git reads a path of `git rm` as a pattern, so one with a sign of a pattern stops.
export const PATHSPEC_SIGN = /[*?[\]:]/;
export const MKDIR_FLAGS: readonly string[] = ['-p', '-v'];
export const MOVE_FLAGS = /^-[fnv]+$/;
// The git switches of the clean test: a monitor or a cache the repository names could call a changed or a new file clean.
export const CLEAN_SWITCHES: readonly string[] = ['-c', 'core.fsmonitor=false', '-c', 'core.untrackedCache=false', '--literal-pathspecs'];
// The most tracked files one delete is judged for, and the most entries of a folder looked at for a repository inside it.
export const TRACKED_MAX = 1000;
export const NESTED_MAX = 5000;

// `tar`: one cluster that creates or extracts, `-f`, one `-C`, and these long options in full.
export const TAR_CLUSTER = /^(?=[a-zA-Z]*[cx])[cxzjJvfkp]+$/;
export const TAR_BARE: readonly string[] = ['--create', '--extract', '--gzip'];

export const CURL_FIRST = '-q';                                              // as the first word alone: curl then reads no config file
export const CURL_BARE = /^(?:-[sSfLiIvg46]+|--(?:silent|show-error|fail|fail-with-body|location|include|head|verbose|globoff|compressed|ipv4|ipv6|http1\.1|http2))$/;
export const CURL_NUMBER: readonly string[] = ['-m', '--max-time', '--connect-timeout', '--retry', '--retry-delay', '--max-redirs'];
export const CURL_OUT: readonly string[] = ['-o', '--output'];
export const CURL_PROXY: readonly string[] = ['-x', '--proxy'];
export const CURL_WRITE: readonly string[] = ['-w', '--write-out'];
export const WGET_BARE = /^(?:-(?:q|nv|S)|-qO-|--(?:quiet|no-verbose|server-response|spider|no-config))$/;
export const WGET_NUMBER: readonly string[] = ['-T', '--timeout', '-t', '--tries'];
export const WGET_OUT: readonly string[] = ['-O', '--output-document'];
export const NUMBER_VALUE = /^\d{1,6}(?:\.\d{1,3})?$/;
export const LOOPBACK: readonly string[] = ['127.0.0.1', 'localhost', '[::1]'];
export const METADATA_HOSTS: readonly string[] = ['[fd00:ec2::254]', 'metadata.google.internal', '100.100.100.200'];   // compared after a dot at the end is cut
export const LINK_LOCAL_RE = /^(?:169\.254\.\d+\.\d+|\[(?:fe80:|::ffff:a9fe:)[\da-f:]*\])$/;   // over URL's hostname, which spells each number form out
export const HOST_LABEL_MAX = 40;                                            // a longer label carries data in the name
export const QUERY_MAX = 200;
export const ADDRESS_MAX = 300;                                              // the whole address, its host labels counted
// The address as typed: a scheme, then a host of plain characters or one in brackets, and a port. curl and `new URL` read
// each other character of that part in their own way.
export const AUTHORITY_RE = /^https?:\/\/(?:\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9._-]+)(?::\d{1,5})?(?=[/?#]|$)/i;
export const ADDRESS_BAD_CHARS = /[\s\\\x00-\x1f\x7f]/;
export const CURL_CONFIGS: readonly string[] = ['~/.curlrc', '~/_curlrc', '~/.config/curlrc', '$CURL_HOME/.curlrc', '$XDG_CONFIG_HOME/curlrc', '$XDG_CONFIG_HOME/.curlrc', '$APPDATA/.curlrc'];
export const WGET_CONFIGS: readonly string[] = ['~/.wgetrc', '$WGETRC'];
export const PROXY_NAME_RE = /^(?:https?|all|ftp)_proxy$/i;
export const TOKEN_PARAM_RE = /(?:^|[?&;#])(?:[\w.-]*(?:token|secret|password|passwd|pwd|signature|credential|session|jwt)[\w.-]*|sig|key|api[-_.]?key|access[-_.]?key(?:id)?|auth|authorization|code|x-(?:amz|goog)-[\w-]+)=/i;
export const TOKEN_PATH_RE = /\/(?![0-9a-f]{40}(?:\/|$))[A-Za-z0-9_-]{40,}(?:\/|$)/;
// A piece of an address this long is looked for in the repository in any letter case; a find counts where the repository spells
// it as a name of code.
export const CASELESS_MIN = 8;
export const CODE_NAME_RE = /[a-z][A-Z]|[A-Za-z]_[A-Za-z]/;

export const COMPOSE_NAMES: readonly string[] = ['compose.yaml', 'compose.yml', 'docker-compose.yaml', 'docker-compose.yml', 'compose.override.yaml', 'compose.override.yml', 'docker-compose.override.yaml', 'docker-compose.override.yml'];
// The file Compose takes where several stand in one folder, first to last (v5.7.1, by `config`): one of each list, in any pair.
export const COMPOSE_BASE: readonly string[] = ['compose.yaml', 'compose.yml', 'docker-compose.yml', 'docker-compose.yaml'];
export const COMPOSE_OVERRIDE: readonly string[] = ['compose.override.yml', 'compose.override.yaml', 'docker-compose.override.yml', 'docker-compose.override.yaml'];
export const COMPOSE_SERVICE_RE = /^[A-Za-z0-9][\w.-]*$/;
export const COMPOSE_READS_RE = /(?:^|[\s{,])["']?(?:include|extends)["']?\s*:/m;     // in a compose file: it opens another file
export const COMPOSE_BYTES_MAX = 200_000;
export const COMPOSE_ENV_RE = /^(?:COMPOSE_|DOCKER_)/i;
