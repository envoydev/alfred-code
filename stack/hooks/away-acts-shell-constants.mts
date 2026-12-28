// away-acts-shell-constants.mts - the words bash and zsh take for themselves, as each shell lists them: `compgen -b`, `compgen -k`
// and `compgen -v` in bash, `${(k)builtins}`, `${(k)reswords}` and the special `${(k)parameters}` in zsh. A test holds these lists
// against the shells that are there. The away judge knows the few in KNOWN_BUILTINS and takes no other.
// A flat hook module by contract (HOOK_MODULES).

const words = (text: string): readonly string[] => text.split(/\s+/).filter(Boolean);

export const BASH_BUILTINS = words(`. : [ alias bg bind break builtin caller cd command compgen complete compopt continue declare dirs disown echo enable eval
exec exit export false fc fg getopts hash help history jobs kill let local logout mapfile popd printf pushd pwd read readarray readonly return set shift shopt source
suspend test times trap true type typeset ulimit umask unalias unset wait`);
export const BASH_KEYWORDS = words('if then else elif fi case esac for select while until do done in function time { } ! [[ ]] coproc');
export const ZSH_BUILTINS = words(`- . : [ alias autoload bg bindkey break builtin bye cd chdir command compadd comparguments compcall compctl compdescribe
compfiles compgroups compquote compset comptags comptry compvalues continue declare dirs disable disown echo echotc echoti emulate enable eval exec exit export false
fc fg float functions getln getopts hash history integer jobs kill let limit local log logout noglob popd print printf private pushd pushln pwd r read readonly rehash
return sched set setopt shift source suspend test times trap true ttyctl type typeset ulimit umask unalias unfunction unhash unlimit unset unsetopt vared wait whence
where which zcompile zformat zle zmodload zparseopts zregexparse zstyle`);
export const ZSH_RESERVED = words('! [[ case coproc declare do done elif else end esac export fi float for foreach function if integer local nocorrect readonly repeat select then time typeset until while { }');
export const RESERVED_WORDS: ReadonlySet<string> = new Set([...BASH_KEYWORDS, ...ZSH_RESERVED]);
export const SHELL_WORDS: ReadonlySet<string> = new Set([...BASH_BUILTINS, ...ZSH_BUILTINS, ...RESERVED_WORDS]);
// The builtins the judge knows the effect of. `export` takes `NAME=...` alone, `read` stands only at the head of a `while`.
export const KNOWN_BUILTINS: ReadonlySet<string> = new Set(['cd', 'echo', 'printf', 'test', '[', 'true', 'false', ':', 'export', 'read', 'pwd']);

// The parameters each shell gives a sense of its own, the ones bash 5 adds and the ones the manuals name beside the lists included.
export const BASH_PARAMETERS = words(`BASH BASHOPTS BASHPID BASH_ALIASES BASH_ARGC BASH_ARGV BASH_ARGV0 BASH_CMDS BASH_COMMAND BASH_COMPAT BASH_ENV
BASH_EXECUTION_STRING BASH_LINENO BASH_LOADABLES_PATH BASH_MONOSECONDS BASH_REMATCH BASH_SOURCE BASH_SUBSHELL BASH_VERSINFO BASH_VERSION BASH_XTRACEFD CDPATH CHILD_MAX
COLUMNS COMPREPLY COMP_CWORD COMP_KEY COMP_LINE COMP_POINT COMP_TYPE COMP_WORDBREAKS COMP_WORDS COPROC DIRSTACK EMACS ENV EPOCHREALTIME EPOCHSECONDS EUID EXECIGNORE
FCEDIT FIGNORE FUNCNAME FUNCNEST GLOBIGNORE GLOBSORT GROUPS HISTCMD HISTCONTROL HISTFILE HISTFILESIZE HISTIGNORE HISTSIZE HISTTIMEFORMAT HOME HOSTFILE HOSTNAME
HOSTTYPE IFS IGNOREEOF INPUTRC INSIDE_EMACS LINENO LINES MACHTYPE MAIL MAILCHECK MAILPATH MAPFILE OLDPWD OPTARG OPTERR OPTIND OSTYPE PATH PIPESTATUS POSIXLY_CORRECT
PPID PROMPT_COMMAND PROMPT_DIRTRIM PS0 PS1 PS2 PS3 PS4 PWD RANDOM READLINE_ARGUMENT READLINE_LINE READLINE_MARK READLINE_POINT REPLY SECONDS SHELL SHELLOPTS SHLVL
SRANDOM TERM TIMEFORMAT TMOUT TMPDIR UID _ auto_resume histchars`);
export const ZSH_PARAMETERS = words(`ARGC CDPATH COLUMNS EGID EUID FIGNORE FPATH FUNCNEST GID HISTCHARS HISTCMD HISTSIZE HOME IFS KEYBOARD_HACK LINENO LINES
MAILPATH MANPATH MODULE_PATH NULLCMD OPTARG OPTIND PATH PPID PROMPT PROMPT2 PROMPT3 PROMPT4 PS1 PS2 PS3 PS4 PSVAR RANDOM READNULLCMD SAVEHIST SECONDS SHLVL SPROMPT
LANG LC_ALL LC_COLLATE LC_CTYPE LC_MESSAGES LC_NUMERIC LC_TIME TERM TERMINFO TERMINFO_DIRS TRY_BLOCK_ERROR TRY_BLOCK_INTERRUPT TTYIDLE UID USERNAME WORDCHARS ZSH_EVAL_CONTEXT ZSH_SUBSHELL _ aliases argv builtins cdpath commands dirstack dis_aliases
dis_builtins dis_functions dis_functions_source dis_galiases dis_patchars dis_reswords dis_saliases fignore fpath funcfiletrace funcsourcetrace funcstack functions
functions_source functrace galiases histchars history historywords jobdirs jobstates jobtexts mailpath manpath module_path modules nameddirs options parameters
patchars path pipestatus prompt psvar reswords saliases status userdirs usergroups zsh_eval_context`);
export const SPECIAL_PARAMETERS: ReadonlySet<string> = new Set([...BASH_PARAMETERS, ...ZSH_PARAMETERS]);
// The only names a value may be given to before a command.
export const PREFIX_NAMES = /^(?:LANG|LC_[A-Z]+|TZ|NO_COLOR)$/;
