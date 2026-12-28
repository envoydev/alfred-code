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
export const LONG_WHOLE: ReadonlySet<string> = new Set(['--list', '--checkpoint', '--version', '--partial', '--backup', '--compress', '--checksum']);
export const TAR_MODES: Record<string, string> = { '--extract': 'x', '--get': 'x', '--create': 'c', '--append': 'r', '--update': 'u' };
export const TAR_MODE_LONG: readonly string[] = Object.keys(TAR_MODES);
export const TAR_ABSOLUTE_LONG: readonly string[] = ['--absolute-names', '--absolute-paths', '--insecure'];
// GNU tar's words that rewrite the archive `-f` names (-A is --concatenate)
export const TAR_EDIT_LONG: readonly string[] = ['--delete', '--concatenate', '--catenate'];
// The names that count shortened, a list per program: the program that runs reads such a word as that option, or refuses it.
// A name in another program's list is read wrong: `--p` is --parents for cp and --physical for ln.
export const TAR_SHORT_LONG: readonly string[] = ['--directory', '--file', '--strip-components', '--transform', '--xform', '--owner', '--group', '--files-from',
  '--use-compress-program'];
const MV_SHORT_LONG = ['--target-directory', '--no-target-directory', '--suffix'];
// The options that take the next word, a list per program: `--owner` is a flag of rsync, `--debug` of cp, `--sparse` of rsync.
// `--target-directory` is read on its own.
const INSTALL_VALUE = ['--mode', '--owner', '--group', '--strip-program'];
const CP_VALUE = ['--sparse', '--no-preserve'];
// Samba's rsync alone takes these, so they count whole only; the second list macOS's openrsync takes shortened too
const RSYNC_OWN = ['--chown', '--usermap', '--groupmap', '--skip-compress', '--info', '--debug', '--iconv', '--checksum-choice', '--compress-choice',
  '--outbuf', '--stop-after', '--stop-at', '--remote-option'];
const RSYNC_VALUE = ['--suffix', '--exclude', '--include', '--filter', '--rsh', '--rsync-path', '--files-from', '--exclude-from', '--include-from',
  '--backup-dir', '--chmod', '--link-dest', '--compare-dest', '--copy-dest', '--partial-dir', '--temp-dir', '--log-file', '--log-file-format',
  '--out-format', '--password-file', '--port', '--timeout', '--contimeout', '--bwlimit', '--max-size', '--min-size', '--max-delete', '--block-size',
  '--compress-level', '--modify-window', '--sockopts', '--address', '--protocol', '--checksum-seed', '--read-batch', '--write-batch',
  '--only-write-batch'];
export const COPY_SHORT_LONG: Readonly<Record<string, readonly string[]>> = {
  mv: MV_SHORT_LONG,
  cp: [...MV_SHORT_LONG, '--parents', '--recursive', '--archive', ...CP_VALUE],
  ln: [...MV_SHORT_LONG, '--symbolic'],
  install: [...MV_SHORT_LONG, ...INSTALL_VALUE],
  rsync: [...RSYNC_VALUE, '--recursive', '--archive', '--relative'],
};
export const TAR_VALUE_LONG = ['--directory', '--cd', '--file', '--strip-components', '--transform', '--xform', '--exclude', '--exclude-from', '--files-from',
  '--use-compress-program', '--owner', '--group', '--mode', '--mtime', '--newer', '--after-date', '--format', '--blocking-factor', '--record-size',
  '--label', '--volno-file', '--to-command', '--checkpoint-action', '--suffix', '--rsh-command', '--index-file', '--level', '--listed-incremental'];
export const COPY_VALUE_SHORT: Record<string, string> = { cp: 'S', mv: 'S', ln: 'S', install: 'mogSt', rsync: 'eBfMT@' };
export const COPY_VALUE_LONG: Readonly<Record<string, readonly string[]>> = {
  mv: ['--suffix'], cp: ['--suffix', ...CP_VALUE], ln: ['--suffix'], install: ['--suffix', ...INSTALL_VALUE], rsync: [...RSYNC_VALUE, ...RSYNC_OWN],
};
export const PS_COPY = new Set(['copy-item', 'cpi', 'copy', 'move-item', 'mi', 'move']);
export const PATCH_VALUE = 'pFDBYzVgrodi';
export const CLONE_VALUE = new Set(['-b', '--branch', '-o', '--origin', '--depth', '--reference', '--reference-if-able', '-c', '--config', '--template',
  '--separate-git-dir', '-u', '--upload-pack', '-j', '--jobs', '--filter', '--shallow-since', '--shallow-exclude', '--bundle-uri', '--server-option', '--ref-format', '--revision']);
export const INIT_VALUE = new Set(['--template', '--separate-git-dir', '-b', '--initial-branch', '--object-format', '--ref-format']);
export const RESTORE_VALUE = new Set(['--source', '--conflict', '--pathspec-from-file']);
