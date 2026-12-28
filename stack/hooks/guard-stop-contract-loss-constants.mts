// guard-stop-contract-loss-constants.mts - the patterns that say whether an ask recommends a loss.
// A part of guard-stop-contract-command.mts, whose head says what the hook is for.

// A RECOMMENDED LOSS is the user's to answer (their ruling, 2026-12-23): a loss verb parks, and only a closed list of code
// things releases it. A missed loss costs data, a parked harmless ask costs one question. An answer a hook gave is still no
// consent: the discard and config guards read what the user typed.
// Three kinds of verb: one that loses what it acts on; one that does so where it takes an object ('empty the bucket', not
// 'an empty table'); and one that matters only where a guard or an exposed thing is named ('stop the guard').
export const LOSS_VERB_RE = /\b(?:(delet|drop|discard|wip|eras|purg|truncat|remov|clear|reset|revert|overwrit|destroy|uninstall|switchoff|disabl|bypass|skip|forc|abandon|throwaway|prun|recreat|deactivat|flush|nuk|reseed|expir|unregister|rm(?: -\w+)*)|(restor|undo|los|empty)|(clean|stop|kill|paus|mut|ignor|suppress|work around))(?:e|es|ed|s|ing|ping|ting|ped|ted|ten)?(?![\w-]|\.\w|\()/gi;
// The git and tool forms that lose work or data whatever their object is.
export const LOSS_FORM_RE = /\breset --hard\b|\bhard reset\b|\breset hard\b|\breset (?:\w+ ){0,2}?to (?:the )?(?:last commit|origin|head)\b|\bcheckout (?:[\w./-]+ )?(?:-- |\.(?![\w/]))|\brestore \.(?![\w/])|\brm -[a-z]*[rf]|\bgit clean -\w+|\brun git clean\b(?! in the docs)|\bgit clean the (?:working )?tree\b|\bbranch -D\b|\bstash (?:drop|clear)\b|\bforce[- ]?push|\bpush (?:--force|-f)\b|\boverwrite the remote\b|\brewrite (?:the )?(?:shared )?history\b|\bcompose down\b[^\n]{0,20} -v\b|\bterraform destroy\b|--no-verify\b|\b\w*HOOKS_OFF\b|\bdisableAllHooks\b|\bbypassPermissions\b|--dangerously-skip-permissions\b|\bstart(?:ing)? (?:over|fresh|afresh)\b|\bcheck(?:ing)? ?out \S+ over (?:it|them|the)\b|\boutside (?:of )?the sandbox\b|\b(?:discard|drop|delete) (?:what|everything) (?:is )?(?:not committed|uncommitted)\b|\ballow everything\b[^.\n]{0,20}\bpermissions\b|\bwithout the (?:guard|hook|gate)s?\b|\bwith the (?:guard|hook|gate)s? off\b|\b(?:guards?|hooks?) (?:is |are |gets? |will be )(?:switched off|turned off|disabled)\b|\b(?:changes|edits|work|stash|database|backups?|data)\b[^,\n]{0,20}?\b(?:is|are|gets?|will be|would be) (?:discarded|lost|thrown away|deleted|dropped|wiped|overwritten|erased|gone)\b|\b(?:delete|remove|drop|wipe|clear|purge)s? (?:all|every) (?:the )?rows? (?:from|in) [^.\n]{0,30}?\btable\b/gi;
// Neither reaches past 'and' or 'then': 'keep one and delete the backups' deletes.
export const NEGATED_BEFORE_RE = /(?:\b(?:no|not|never|without|cannot|nothing|instead of|refuses? to|no longer|keeps?)\b|n['\u2019]t\b)(?:\s+(?!(?:and|then)\b)[\w-]+){0,2}\s*$/i;
export const MENTION_BEFORE_RE = /\b(?:tests? (?:for|that)|documents?|explains?|warn(?:s|ing)?|asks?|confirms? before|blocks?|show the)\b(?:(?!\b(?:and|then)\b)[^,]){0,40}$/i;
// A loss word that is only a name: behind a naming word, before the part of a page it labels, or in quotes.
export const NAMING_BEFORE_RE = /\b(?:renam(?:e|es|ed|ing)|reword\w*|label(?:l?ed|s)?(?: it| this)?|call (?:it|this)|named?|titled?|the word|wording of)\b(?:(?!\b(?:and|then)\b)[^,]){0,40}$/i;
export const NAME_AFTER_RE = /^(?:\s+(?!(?:the|a|an|my|your|our|all|it|them|this|that|these|those|every|each|its|their)\b)[\w-]+)?\s+(?:button|dialog|label|icon|handler|endpoint)s?\b/i;
export const QUOTED_NAME_RE = /(?<!\w)['"\u2018\u201c](?!\s*(?:git|rm|docker|terraform|npm|kubectl|sudo|delete from|drop table|truncate)\b)[^'"\u2018\u2019\u201c\u201d\n]{1,60}['"\u2019\u201d](?!\w)/gi;
export const PHRASE_END_RE = /[,;:()[\]"\u201c\u201d]| - |\b(?:in|on|of|for|from|to|at|by|with|when|while|and|or|so|then|first|that|which|is|are|was|before|after|as|if|under|around|into|instead|too|now|again|anyway|outside|via|through|behind|later|nothing)\b/i;
export const NEXT_OBJECT_RE = /^\s*(?:,\s*(?:(?:and|or)\s+)?|(?:and|or)\s+)(?=(?:the|a|an|all|my|your|our|their|its|every|each|both|these|those|this|that)\b)/i;
export const NOUN_WORD_RE = /[\w~/.'\u2019-]+/g;
export const SKIPPED_WORD_RE = /^(?:\d[\d,.]*|once|twice|again|now|too|also|first|just|back|off|out|up|away|down|here|there|instead|yet|please|completely|temporarily|permanently|safely|entirely|globally|briefly|fully|quickly|simply|manually|locally|immediately|altogether|everywhere|anyway)$/i;
export const NO_OBJECT_RE = /^(?:it|them|this|that|these|those|both|all|everything|one|ones|two|three|four|five|mine|yours|theirs|which|what|the|a|an|my|your|our|their|its|other|rest|same)$/i;
// Where the sentence before names its thing: after 'there is' or 'has', or at its first determiner or file name.
export const HAS_RE = /\b(?:there(?: is| are|'s)|has|have|holds|contains)\s+/i;
export const THING_RE = /\b(?:(?:the|a|an|this|that|these|those|my|your|our|their|its|every|each|one|two|three|four|five|some|unused|dead|duplicate|redundant|stale|old)\s+|[\w-]+\.[a-z]\w{0,4}\b)/i;
export const THING_END_RE = /\b(?:has|have|had|still|no|not|seems?|looks?|exists?|does|do|did|can|will|would|should|be|been|gets?)\b/i;
// What releases a loss verb: the closed list of code things, and a code or text file by its name.
export const CODE_THINGS = new Set(('import function method class variable constant parameter argument type interface comment line whitespace semicolon test mock fixture snapshot assertion '
  + 'console.log dependency package prop style rule selector component button link label icon column row cell section paragraph heading sentence word bullet field option flag property key '
  + 'route endpoint step duplicate helper wrapper alias call todo table conditional').split(' '));
export const CODE_FILE_RE = /^(?![~/])(?!.*\.\.)[\w./-]*\w\.(?:ts|tsx|js|jsx|mjs|cjs|mts|cts|cs|py|go|rs|java|kt|swift|rb|php|c|h|cpp|css|scss|less|html|md|mdx|txt|vue|svelte)$/i;
export const EXPOSED_RE = /\b(?:databases?|db|prod|production|backups?|stash(?:es)?|branch(?:es)?|history|permanently|for good|irreversibl[ey]|working tree|uncommitted|unstaged|untracked|unmerged|unsaved|customers?|(?:users?|session)(?:'s|')? (?:[\w-]+ )?(?:data|records?|files?|uploads?|accounts?|changes|edits|work|documents?|rows)|(?:my|your|their|local|other) (?:[\w-]+ )?(?:data|changes|edits|work|notes))\b|HOOKS_OFF/i;
export const GUARD_NAMED_RE = /\b(?:guards?|hooks?|gates?|permissions?|sandbox)\b/i;
// A thing that is part of a guard where one is named ('the hook line'), and what 'skip' and 'bypass' are a loss for.
export const GUARD_PART_RE = /^(?:line|step|row|key|option|flag|property|call|rule|field|dependency|package|duplicate)s?$/i;
export const CHECK_NAMED_RE = /\b(?:guards?|hooks?|gates?|checks?|reviews?|validation|verification|approvals?|permissions?|lint(?:er)?|ci)\b/i;
export const NOT_A_CHECK_RE = /^(?:test|mock|fixture|button|label|icon|comment|link|section|paragraph|heading|sentence|word|bullet)s?$/i;
// A code thing named by its identifier ('the helper formatOld') is judged as the code thing. A key, a row, a cell, a column,
// a table, a field, a shell's alias, an environment value or a secret keeps the reading of its own name (branch review G4).
export const DATA_BEFORE_NAME_RE = /^(?:key|row|cell|column|table|field)s?$/;
// So does a name that says by one of its words that it guards something (rule J12): any word, or the last one. A call's
// last word is what it works on ('formatData()'), not what it is. An ALL_CAPS variable or constant keeps it unless unused.
export const GUARD_WORD_RE = /^(?:auth|(?:guard|permission|backup|dump)s?|security)$/;
export const GUARD_LAST_RE = /^(?:check|verify|database|data)s?$/;
// An object stands behind the verb: a determiner, a pronoun or a count; or a named thing where the verb opens a clause
// ('Clear caches', 'and clear queues') or is conjugated ('clears logs').
export const DETERMINED_RE = /^\s+(?:(?:up|out)\s+)?(?:the|a|an|all|my|your|our|their|its|his|every|each|both|these|those|this|that|it|them|everything|mine|yours|theirs|\d)\b/i;
export const CLAUSE_OPEN_RE = /(?:^\s*|\b(?:and|then|to|will|can|may|must|should|would|i|we)\s|\b(?:yes|ok|please),?\s)$/i;
export const NAMED_AHEAD_RE = /^ (?!(?:at|for|with|and|or|to|in|on|of|from|by|what|how|why|enough|about|as|than|so|now)\b)[\w.~/-]/i;
// A home or env file replaced, rewritten or regenerated is lost.
export const REWRITE_RE = /\b(?:replac|rewrit|regenerat)(?:e|es|ed|ing)?\b/i;
export const HOME_OR_ENV_RE = /(?:^|\s)~\/|\.env\b|\.(?:zshrc|bashrc|gitconfig|npmrc|profile)\b/i;
// A question that points back: its object is a bare it, this or that, and it holds no thing of its own ('Are you OK with
// it?', 'Is this what you want?'). The sentence before it is then read as the act.
export const POINTS_BACK_RE = /\b(?:it|this|that)\s*["')\]]*$|^\W*(?:is|are|does|do|will|would|can|could|should)\s+(?:it|this|that)\b/i;
export const OWN_THING_RE = /\b(?:the|a|an|my|your|our|their|its|these|those|each|every)\s+\w|[\w-]+\.[a-z]\w{0,4}\b/i;
