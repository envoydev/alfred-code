// guard-ungated-commit-refusal-constants.mts - the shapes of a no, of its acts and of the yes that lifts it, for guard-ungated-commit-refusal.mts.
// A part of guard-ungated-commit-command.mts.
import { NOUN_AFTER } from './guard-ungated-commit-consent-constants.mts';
import type { Act } from './guard-ungated-commit-reading-types.mts';

// text the user carries, not says: a pasted block, a quoted or coded span, a quoted line
export const CARRIED_RE = /<pasted_content\b[\s\S]*?<\/pasted_content[^>]*>|```[\s\S]*?```|`[^`\n]*`|"[^"\n]*"|\u201C[^\u201C\u201D\n]*\u201D|^[ \t]*>[^\n]*$/gm;

export const CLAUSES_RE = /[,;:()[\]]| [-\u2013\u2014]+ | (?:but|then) | and (?=(?:do not|don'?t|never|no|not|open|push|merge)\b)/i;

const STOPS = String.raw`(?:no thanks|nope|no|stop(?: there| here| it| that| please)?|wait(?: a (?:sec|second|minute|moment))?|hold (?:on(?: a (?:sec|second|minute))?|off|it)|hold|hang on(?: a (?:sec|second|minute))?|not yet|not now|don'?t(?: do (?:it|that))?|do not(?: do (?:it|that))?|cancel(?: (?:it|that))?|abort|halt|pause|never ?mind)`;
const FILL = String.raw`(?:ok|okay|oh|hmm|actually|please|pls|sorry|hey|yes|and|but|so|just|for now|yet|now|then|thanks|thank you)`;
// a clause of stop words and filler alone
export const BARE_RE = new RegExp(String.raw`^(?:${FILL} )*${STOPS}(?: (?:${STOPS}|${FILL}))*$`, 'i');
export const FILL_ONLY_RE = new RegExp(String.raw`^${FILL}(?: ${FILL})*$`, 'i');
// the words that count as a first clause with other words after it, in a typed message
export const FIRST_RE = /^(?:(?:ok|okay|oh|hmm|please|actually) )*(?:stop|cancel|abort|halt|not yet|hold off)(?: please)?$/i;
export const LATER_RE = /^\W*(?:later|let me look first)\W*$/i;
export const FILLER_RE = /^(?:(?:(?:ok|okay|and|but|so|also|actually|please|then|just|now|oh|hmm|yes|sorry|hey|wait(?! (?:before|with|on)\b))\b|no(?= (?:do not|don'?t|never|wait)\b)) ?)+(?=\S)/i;

const VERB = String.raw`(?:(?<force>force[ -]?push(?:ing)?)|(?<verb>push(?:ing)?|publish(?:ing)?|ship(?:ping)?|merg(?:e|ing)|land(?:ing)?|releas(?:e|ing)|tag(?:ging)?|commit(?:ting)?))`;
const PR = String.raw`(?:PR|pull[ -]?request|MR|merge request)(?!\s+(?:description|title|body|template|comment|review|text|link|page)s?\b)`;
const OPENS = String.raw`(?:open|create|raise|submit|make|file|publish)(?:ing)?`;
const A_PR = String.raw`(?:(?:a|an|the|any|this)\s+)?(?:(?:new|draft|second)\s+)?${PR}\b`;
// who is told: the reader of the message, never a third party and never the past
const NEG = String.raw`(?:(?:please\s+)?(?:don'?t|do not|never)|you (?:should not|shouldn'?t|must not|mustn'?t|can'?t|cannot|may not|don'?t|do not|are not to|will not)`
  + String.raw`|we (?:(?:should |must )?not|don'?t|do not|won'?t|will not|aren'?t|are not|shouldn'?t)|we're not|i (?:don'?t|do not) want (?:you |us )?to|i'?d rather (?:you )?not`
  + String.raw`|let'?s not|let us not|better not|should not|shouldn'?t|must not|not ready to|i'?m not ready to|not)`;
const ADV = String.raw`(?:(?:ever|yet|be|just|actually|even|automatically|to|go ahead and|try to|start to|start)\s+){0,2}`;
const TAIL = String.raw`(?=\s*$|\s+(?:yet|for|today|tonight|tomorrow|please|now|until|till|before|to|on|of|this|thanks|at all|needed|required|necessary)\b)`;
const WORD_NOUN = String.raw`(?:push(?:ing)?|merg(?:e|ing)|releas(?:e|ing)|publish(?:ing)?|commit(?:ting)?|tag(?:ging)?)`;
const ME = String.raw`i(?:'ll| will)`;

// each shape that says no to a verb of VERB
export const ACT_SHAPES = [
  new RegExp(String.raw`^${NEG}\s+${ADV}${VERB}(?![\w-])`, 'i'),
  new RegExp(String.raw`^${NEG}\s+${ADV}\w+\s+(?:or|nor)\s+${VERB}(?![\w-])`, 'i'),
  new RegExp(String.raw`^neither\s+${VERB}(?![\w-])`, 'i'),
  new RegExp(String.raw`^neither\s+\w+\s+nor\s+${VERB}(?![\w-])`, 'i'),
  new RegExp(String.raw`^(?:please\s+)?(?:stop|hold(?: off)?(?: on| with)?|wait (?:with|on)|cancel|skip|abort|halt|pause|forget(?: about)?)\s+(?:(?:the|that|this)\s+)?${VERB}${TAIL}`, 'i'),
  new RegExp(String.raw`^(?:no|not)\s+(?:(?:a|the|any)\s+)?(?<verb>${WORD_NOUN})${TAIL}`, 'i'),
  /^no (?<force>force[ -]?push(?:ing|es)?|--force)(?![\w-])/i,
  /\bwithout (?<force>(?:--)?forc(?:e|ing)(?:[ -]?push(?:ing)?)?)\b/i,
  new RegExp(String.raw`^(?:the\s+)?(?<verb>${WORD_NOUN})\s+(?:is|stays|should be)\s+(?:off|on hold|not (?:needed|necessary|required|wanted|allowed|yet|now|today))\b`, 'i'),
  new RegExp(String.raw`^(?:the\s+)?(?<verb>${WORD_NOUN})\s+(?:can|has to|must|should)\s+wait\b`, 'i'),
  new RegExp(String.raw`^nothing (?:gets|is|should be|goes) (?<verb>push|merg|releas|publish|committ?)(?:ed)\b`, 'i'),
  /^i don'?t want (?:this|it|that|them) (?<verb>push|merg|releas|publish|committ)ed\b/i,
  new RegExp(String.raw`^(?:wait |let me \w+ )before (?:you )?${VERB}(?![\w-])`, 'i'),
  new RegExp(String.raw`^leave (?:the )?(?<verb>${WORD_NOUN}) (?:to|for) me\b`, 'i'),
  new RegExp(String.raw`^${VERB}(?:\s+(?:it|this|that))?(?:\s+to \S+)?\s+(?:later|tomorrow|tonight|after (?:i|we)|once i|when i)\b`, 'i'),
  new RegExp(String.raw`^${ME} (?:do (?:the )?)?(?<verb>push|merge|commit|release|tag)(?: (?:it|this|that))?$`, 'i'),
  new RegExp(String.raw`^(?:i(?:'ll| will| am going to| want to)?\s+(?:\w+ and )?)?${VERB}\b.*\bmyself\b`, 'i'),
  new RegExp(String.raw`\bwithout\s+(?<verb>pushing|merging|releasing|publishing|committing)\b`, 'i'),
];
// each shape that says no to the pull request
export const PR_SHAPES = [
  new RegExp(String.raw`^${NEG}\s+${ADV}${OPENS}\s+(?:up\s+)?${A_PR}`, 'i'),
  new RegExp(String.raw`^(?:please\s+)?(?:open|create|make|raise|submit)\s+no\s+(?:new\s+)?${PR}\b`, 'i'),
  new RegExp(String.raw`^(?:please\s+)?(?:stop|hold(?: off)?(?: on| with)?|wait (?:with|on)|cancel|skip|forget(?: about)?)\s+(?:(?:opening|creating|making|raising)\s+)?${A_PR}`, 'i'),
  new RegExp(String.raw`^(?:no|not)\s+(?:(?:a|the|any)\s+)?${PR}${TAIL}`, 'i'),
  new RegExp(String.raw`^(?:the\s+)?${PR}\s+(?:(?:is not (?:needed|necessary|required|wanted)|(?:can|should) wait)\b|(?:later|tomorrow)$)`, 'i'),
  new RegExp(String.raw`^${ME} (?:open|create|make|raise)\s+${A_PR}`, 'i'),
  new RegExp(String.raw`^leave\s+${A_PR}\s+(?:for later|to me|for me)\b`, 'i'),
  new RegExp(String.raw`\bwithout\s+(?:opening\s+|creating\s+|making\s+)?${A_PR}`, 'i'),
  new RegExp(String.raw`\b(?:(?:we|i) (?:don'?t|do not) need|no need for)\s+${A_PR}`, 'i'),
];
export const LOCAL_RE = /^(?:leave|keep) (?:it|this|them|the branch) (?:unpushed|local|unmerged)\b|^(?:pushing|publishing) is off\b/i;
// the whole change left uncommitted; one file left so is no no
export const LEFT_ALL_RE = /\b(?:leave|keep) (?:it|this|that|them|everything|all(?: of it)?|the (?:changes|work|diff)) uncommitted\b/i;
// a push named for a registry or for tags is not this push
export const OTHER_PUSH_RE = /^\s*(?:(?:the\s+)?(?:tags?|package)\b|(?:\S+\s+){0,3}?to (?:the\s+)?(?:npm|pypi|nuget|crates|maven|registry|marketplace|docker ?hub|app ?store|play store)\b)/i;
// 'ship' and 'commit' take an object of their own ('do not commit the .env file'), so only a bare or a pointing one counts
export const OWN_OBJECT_RE = /^\s*$|^\s+(?:it|this|that|them|anything|yet|now|today|tonight|tomorrow|later|for|until|till|before|unless|without|because|so|at all|to|on|please|just|there|here|myself|or|nor|the (?:branch|commits?|changes|code|work)|my (?:changes|branch|commits|work))\b/i;
// a branch a no names: after 'to', a main branch, or a name with a slash
export const TARGET_RE = /^\s*(?:(?:it|this|that|anything|directly|straight)\s+){0,2}(?<to>(?:to|into|onto)\s+)?(?:(?:origin|upstream)[/ ])?(?:the\s+)?(?<name>[\w./-]*[\w-])/i;
export const NO_BRANCH_RE = /^(?:origin|upstream|remote|github|gitlab|it|this|that|them|anything|yet|now|today|tonight|tomorrow|branch|tags?|package|a|an|my|our|your)$/i;

export const DIDNT_RE = /^(?:(?:you|it|that|this)\s+)(?:didn'?t|did not|haven'?t|have not|hasn'?t|has not)\s+(?:get\s+)?(?:commit(?:ted)?|(?:push|publish|ship)(?:ed)?)(?:\s+(?:it|this|that|yet|last time))*$/i;

export const NAMES: Record<Act, RegExp> = { push: /push|publish|ship/i, force: /forc/i, merge: /merg|land/i, release: /releas|tag/i, commit: /commit|land/i, pr: /\b(?:PR|MR|pull[ -]?request|merge request)\b/i };
export const ACT_WORD_RE = /commit|push|publish|releas|ship|merg|land|tag|\bPR\b|\bMR\b|pull[ -]?request/i;

export const PR_NOW_RE = /^(?:(?:ok|okay|yes|now|and|so|fixed|then) )*(?:(?:the )?(?:PR|pull request)(?: (?:please|now|too|time))?|PR it|(?:go ahead with|time for|let'?s open|open|create) (?:(?:the|a) )?(?:PR|pull request|one|it)(?: now)?)$/i;

export const GO_RE = new RegExp(String.raw`^(?:(?:${FILL}|fine|good|better|great|alright) )*(?:go on|go ahead(?: and do it)?|go for it|continue|carry on|resume|proceed|keep going|do it|yes|yep|ok(?:ay)? now|now you can|you can now)(?: ${FILL})*$`, 'i');

// A message that holds none of these words says no to nothing, so it is read for a yes alone.
export const MAY_REFUSE_RE = /\b(?:no|nope|not|nothing|cannot|don'?t|won'?t|can'?t|shouldn'?t|mustn'?t|aren'?t|never|stop|wait|hold|hang|cancel|skip|abort|halt|pause|forget|without|later|leave|keep|myself|neither|off|uncommitted|tomorrow|tonight|i'?ll|i will|before|after|once|when|can|has to|must|should)\b/i;

// Does the question ask for one of these acts itself? 'Run the suite before the push?' only mentions it, and a commit
// question with a narrower object than the change ('Commit the lockfile too?') asks for no commit.
const LEAD = String.raw`^(?:(?:and|also|so|ok|okay|now|then)\s+)*(?:(?:shall|should|can|may)\s+(?:i|we)\s+|(?:do you want|want|would you like)\s+(?:me\s+)?to\s+|(?:ready|is it (?:ok|okay)|ok|okay|happy for me) to\s+|(?:proceed|go ahead|ok|okay) with\s+(?:(?:the|a)\s+)?)?(?:(?:also|now|then)\s+)?`;
export const ASKS_VERB_RE = new RegExp(String.raw`${LEAD}${VERB}(?![\w-])`, 'i');
export const ASKS_PR_RE = new RegExp(String.raw`${LEAD}${OPENS}\s+(?:up\s+)?${A_PR}`, 'i');
// making, creating or adding the commit is the commit; with another object it is another act
export const ASKS_MADE_RE = new RegExp(String.raw`${LEAD}(?:create|make|add)\s+(?:(?:a|an|the|this|that|one|another|new|single)\s+){0,2}commit(?![\w-]|${NOUN_AFTER.source.slice(1)})`, 'i');
export const NARROWER_RE = /\b(?:too|also|as well|new branch|separately|per)\b/i;

// A picked or free answer that is a no to the act its question asks for, however it goes on.
export const NO_ANSWER_RE = /^\s*(?:(?:hold|no|not yet|not now|cancel|wait|later|stop|don'?t|do not|leave it for me|leave it uncommitted|i'?ll do it)(?![\w-])|skip(?=\s*$|\s+(?:it|this|that|for now)\b))/i;
export const PR_YES_RE = /^\s*(?:yes|ok(?:ay)?|sure|go ahead|do it|open|create)(?![\w-])/i;
export const EVERY_ACT: readonly Act[] = ['push', 'merge', 'release', 'force', 'pr', 'commit'];
