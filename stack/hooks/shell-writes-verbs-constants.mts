// shell-writes-verbs-constants.mts - the named values of the write verbs: which flag of each takes a value, which names a file.
// A part of shell-writes.mts, whose head says what the reader is for and which re-exports the names its callers use.

export const CURL_FLAGS = 'sSLfkviIONgGjJlnqR#:Z';
export const WGET_FLAGS = 'qvnckNrpSx';
// sort's own flags, so PowerShell's `Sort-Object -Property` names no file
export const SORT_FLAGS = 'bdfghiMnRrVcCmsuz';
export const TAR_VERBS: ReadonlySet<string> = new Set(['tar', 'bsdtar', 'gtar']);
export const NO_VALUES: ReadonlySet<string> = new Set();
export const ZIP_VALUE: ReadonlySet<string> = new Set(['-b', '--temp-path', '-n', '--suffixes', '-t', '--from-date', '-tt', '--before-date', '-P', '--password', '-s', '--split-size',
  '-lf', '--logfile-path', '-Z', '--compression-method']);
export const ZIP_OUT: ReadonlySet<string> = new Set(['-O', '--output-file', '--out']);
export const GH_CLONE_VALUE: ReadonlySet<string> = new Set(['-u', '--upstream-remote-name']);
// Whole options that open a longer name the readers know, so none of them is that name shortened.
export const LONG_WHOLE: ReadonlySet<string> = new Set(['--list', '--checkpoint', '--version']);
export const TAR_MODES: Record<string, string> = { '--extract': 'x', '--get': 'x', '--create': 'c', '--append': 'r', '--update': 'u' };
export const TAR_MODE_LONG: readonly string[] = Object.keys(TAR_MODES);
export const TAR_ABSOLUTE_LONG: readonly string[] = ['--absolute-names', '--absolute-paths'];
// The names that count shortened, a list per program: the program that runs reads such a word as that option, or refuses it.
// A name in another program's list is read wrong: `--p` is --parents for cp and --physical for ln.
export const TAR_SHORT_LONG: readonly string[] = ['--directory', '--file', '--strip-components', '--transform', '--xform', '--owner', '--group', '--files-from',
  '--use-compress-program'];
const MV_SHORT_LONG = ['--target-directory', '--no-target-directory', '--suffix'];
// cp alone takes the next word for these two: rsync's --sparse is a flag
export const CP_VALUE_LONG: readonly string[] = ['--sparse', '--no-preserve'];
export const COPY_SHORT_LONG: Readonly<Record<string, readonly string[]>> = {
  mv: MV_SHORT_LONG,
  cp: [...MV_SHORT_LONG, '--parents', '--recursive', '--archive', ...CP_VALUE_LONG],
  ln: [...MV_SHORT_LONG, '--symbolic'],
  install: [...MV_SHORT_LONG, '--mode', '--owner', '--group', '--strip-program'],
};
export const TAR_VALUE_LONG = ['--directory', '--file', '--strip-components', '--transform', '--xform', '--exclude', '--exclude-from', '--files-from',
  '--use-compress-program', '--owner', '--group', '--mode', '--mtime', '--newer', '--after-date', '--format', '--blocking-factor', '--record-size',
  '--label', '--volno-file', '--to-command', '--checkpoint-action', '--suffix', '--rsh-command', '--index-file', '--level', '--listed-incremental'];
export const COPY_VALUE_SHORT: Record<string, string> = { cp: 'S', mv: 'S', ln: 'S', install: 'mogSt', rsync: 'eBfMT@' };
export const COPY_VALUE_LONG = new Set(['--suffix', '--target-directory', '--mode', '--owner', '--group', '--strip-program', '--exclude', '--include',
  '--filter', '--rsh', '--rsync-path', '--files-from', '--exclude-from', '--include-from', '--backup-dir', '--chmod', '--chown', '--usermap',
  '--groupmap', '--link-dest', '--compare-dest', '--copy-dest', '--partial-dir', '--temp-dir', '--log-file', '--log-file-format',
  '--out-format', '--password-file', '--port', '--timeout', '--contimeout', '--bwlimit', '--max-size', '--min-size', '--max-delete',
  '--block-size', '--compress-level', '--skip-compress', '--modify-window', '--info', '--debug', '--iconv', '--checksum-choice',
  '--compress-choice', '--sockopts', '--address', '--protocol', '--outbuf', '--stop-after', '--stop-at', '--remote-option']);
export const PS_COPY = new Set(['copy-item', 'cpi', 'copy', 'move-item', 'mi', 'move']);
export const PATCH_VALUE = 'pFDBYzVgrodi';
export const CLONE_VALUE = new Set(['-b', '--branch', '-o', '--origin', '--depth', '--reference', '--reference-if-able', '-c', '--config', '--template',
  '--separate-git-dir', '-u', '--upload-pack', '-j', '--jobs', '--filter', '--shallow-since', '--shallow-exclude', '--bundle-uri', '--server-option', '--ref-format', '--revision']);
export const INIT_VALUE = new Set(['--template', '--separate-git-dir', '-b', '--initial-branch', '--object-format', '--ref-format']);
export const RESTORE_VALUE = new Set(['--source', '--conflict', '--pathspec-from-file']);
