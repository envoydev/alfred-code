// the documents one shell command reads, writes or clears, judged from its own text.

import { commandHeads } from './classify-checks.mts';
import { ARGV_READ_RE, DOCS_JS_HEAD_RE, DOC_PROBE_HEAD_RE, IN_PLACE_HEAD_RE, RUNTIME_HEAD_RE, SCRIPT_WRITE_RE } from './constants.mts';
import { bashDocRoots, foreignDocPath, grepPatternSpans, loopOnlyProbes, pipeStages, resolveAt, segmentHead } from './doc-touch.mts';
import type { DocTouchState } from './types.mts';
import { escapeRegExp } from '../core/values.mts';

// A command as the doc reader takes it, its own bindings expanded: `code` with the heredoc bodies blanked, `text` whole.
// `rowCwd` is where the call ran, `projectCwd` the session's own folder.
interface DocCommand { code: string; text: string; rowCwd: string | null; projectCwd: string | null }

// `NAME=` at the start of a matched word, and right before one whose value is quoted.
const BINDING_NAME_RE = /^[A-Za-z_]\w*=/;
const BINDING_OPENS_RE = /^[A-Za-z_]\w*=["']$/;

// The spans of a segment that are a grep's PATTERN: text it searches for, never a file it reads.
function patternSpans(seg: string): [number, number][] {
  return pipeStages(seg).flatMap(([from, stage]) => {
    const head = segmentHead(stage);
    const off = from + stage.length - head.length;
    return grepPatternSpans(head).map(([a, b]): [number, number] => [a + off, b + off]);
  });
}

// Whether a python script writes the path, which only one of its three ways names inside open(): `open("<path>","w")` is
// the segment's own test, `p = "<path>" ... open(p,"w")` and `Path("<path>").write_text(...)` are read here. The binding
// and its use sit on different lines of a heredoc, so the whole command is read and not the segment.
function boundWrite(text: string, escaped: string): boolean {
  const bound = new RegExp(`(\\w+)\\s*=\\s*(?:pathlib\\.)?(?:Path\\()?["'\`][^"'\`]*${escaped}`).exec(text);
  return bound !== null
    && new RegExp(`open\\(\\s*${bound[1]}\\s*,[^)]*["']w["']|\\b${bound[1]}\\.write_(text|bytes)\\(|\\bio\\.open\\(\\s*${bound[1]}\\s*,[^)]*["']w["']`).test(text);
}

// Each document under a docs root the command names, judged per occurrence against its own segment: a write only where the
// redirect, the tee or the script targets that path, and each document once a call. Judging the whole command would stamp
// every document of a `cat A && rm B` as written.
export function shellDocTouches({ code, text, rowCwd, projectCwd }: DocCommand): Map<string, DocTouchState> {
  const touched = new Map<string, DocTouchState>();
  const roots = bashDocRoots();
  const docPathRe = new RegExp(`(?:^|[\\s"'\`=(])((?:[^\\s"'\`;|&)]*/)?(?:${roots.map(escapeRegExp).join('|')})[^\\s"'\`;|&)]+)`, 'g');
  // Where each segment runs: the row's cwd, moved by a literal `cd`.
  let anchor = rowCwd;
  for (const seg of code.split(/&&|\|\||;|\n/)) {
    const head = segmentHead(seg);
    const cd = /^cd\s+(["']?)([^\s"'$`]+)\1\s*$/.exec(head.trim());
    if (cd) { anchor = resolveAt(anchor, cd[2]); continue; }
    // An existence test names a path and reads none of it: `[ -e "$p" ]`, `test -f`, `ls`, and a `for` list feeding
    // only such tests.
    const probe = DOC_PROBE_HEAD_RE.test(head) || loopOnlyProbes(seg, code);
    // An in-place edit is a write, never a read (`sed -i '' 's/.../' <plan>`, `perl -0pi -e ...`).
    const inPlace = IN_PLACE_HEAD_RE.test(head);
    const patterns = patternSpans(seg);
    for (const pm of seg.matchAll(docPathRe)) {
      const word = pm[1] ?? '';
      const at = pm.index + pm[0].length - word.length;
      if (patterns.some(([a, b]) => at >= a && at < b)) continue;
      const name = BINDING_NAME_RE.exec(word)?.[0] ?? ''; // an absolute path carries its `NAME=` in the match
      const p = word.slice(name.length).replace(/[/:,.]+$/, ''); // a trailing separator is punctuation, not the name
      if (p.includes('$')) continue; // unexpanded variable - not a literal doc path
      if (/[*?\[]/.test(p)) continue; // a GLOB names no one document
      const hit = roots.find((r) => p.includes(r));
      if (!hit) continue;
      if (foreignDocPath(resolveAt(anchor, p) || p, projectCwd)) continue; // another project's document
      const rel = p.slice(p.indexOf(hit) + hit.length);
      if (!rel || !/\.md$/i.test(rel)) continue; // a folder or a loose token is no document
      const esc = escapeRegExp(p);
      // An ASSIGNMENT is neither a read nor a write; only boundWrite turns a binding into a write.
      const assigned = name !== '' || pm[0][0] === '=' || BINDING_OPENS_RE.test(seg.slice(seg.lastIndexOf(' ', at - 1) + 1, at));
      // A runtime handed the path as an ARGUMENT whose script reads its argv and writes a file:
      // `python3 - "$P" <<'PY' ... open(p,'w')`.
      const argvWrite = !assigned && RUNTIME_HEAD_RE.test(head) && ARGV_READ_RE.test(text) && SCRIPT_WRITE_RE.test(text);
      // `rm` CLEARS a document, and `mkdir -p <dir>` neither reads nor writes one.
      const cleared = new RegExp(`\\brm\\s+(?:-\\w+\\s+)*["']?${esc}`).test(seg);
      const made = new RegExp(`\\bmkdir\\s+(?:-\\w+\\s+)*["']?${esc}`).test(seg);
      const isWrite = boundWrite(text, esc) || argvWrite || inPlace || new RegExp(`(>>?\\s*["']?${esc})|(\\btee\\s+(?:-a\\s+)?["']?${esc})|(open\\([^)]*${esc}[^)]*["']w["'])|(${esc}["'\`]?\\s*\\)?\\.write_(text|bytes)\\()`).test(seg);
      const state = touched.get(rel) || { r: false, w: false, c: false, p };
      if (isWrite) state.w = true;
      else if (cleared) state.c = true;
      else if (!made && !assigned && !probe) state.r = true;
      touched.set(rel, state);
    }
  }
  return touched;
}

// The docs.js verbs a command runs (show, toc, set, where). That route names no document path: the script resolves the
// file itself, so the call's result says which document was read or written.
export function docsJsVerbs(code: string, shell: string): Set<string> {
  const verbs = new Set<string>();
  for (const head of commandHeads(code, shell)) {
    const verb = DOCS_JS_HEAD_RE.exec(head.shell);
    if (verb) verbs.add(verb[1] ?? '');
  }
  return verbs;
}
