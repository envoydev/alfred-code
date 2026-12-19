// communication-reminder-settings.mts - D4 of the kg-findings design: a settings file that stopped parsing during a session is named at once.
// Claude Code reads only strict JSON from `.claude/settings.json` and `.claude/settings.local.json`; a comma or a quote lost in
// an edit makes it report a Settings Error at the next start, and until then the file's permission rules and hooks are not in
// effect. The prompt hook (communication-reminder-command.mts) prepends one line per broken file to its context.
// SECURITY: the line carries the line and column ONLY, never the parser's message - Node's JSON message quotes raw file text,
// and a settings `env` value that lost its quotes could put a part of a secret into the context.
// Each file is named once per change: the state file holds `<mtimeMs>:<size>` per file, and a file is reported only while that
// key differs from the stored one. Never throws: an unreadable file or state dir adds nothing or just repeats the line.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

const FILES = ['.claude/settings.json', '.claude/settings.local.json'];

// The 1-based line and column of an index in the text.
function lineColumn(text: string, index: number): { line: number; column: number } {
  const before = text.slice(0, Math.max(0, Math.min(index, text.length)));
  const line = before.split('\n').length;
  return { line, column: before.length - (before.lastIndexOf('\n') + 1) + 1 };
}

const noteText = (file: string, line: number, column: number): string =>
  `!! ${file} does not parse (line ${line}, column ${column}): Claude Code reads only strict JSON, so at the next start it reports a Settings Error and this file's permission rules and hooks are not in effect. Fix the file now.`;

// One line per broken file whose state differs from the last one reported, empty otherwise.
export function settingsParseNotes(root: string, stateDir: string = os.tmpdir()): string[] {
  try {
    const statePath = path.join(stateDir, `alfred-settings-parse-${createHash('sha1').update(root).digest('hex').slice(0, 16)}.json`);
    let seen: Record<string, string> = {};
    try { const raw = JSON.parse(fs.readFileSync(statePath, 'utf8')); if (raw && typeof raw === 'object' && !Array.isArray(raw)) seen = raw; } catch { /* no state: everything counts as new */ }
    const next: Record<string, string> = { ...seen };
    const notes: string[] = [];
    for (const file of FILES) {
      try {
        const abs = path.join(root, file);
        const stat = fs.statSync(abs);
        const key = `${stat.mtimeMs}:${stat.size}`;
        let text = fs.readFileSync(abs, 'utf8');
        if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
        try { JSON.parse(text); delete next[file]; continue; } catch (e) {
          if (!(e instanceof SyntaxError)) continue;
          if (seen[file] === key) continue;
          const at = /position (\d+)/.exec(e.message);
          const { line, column } = lineColumn(text, at ? Number(at[1]) : text.length);
          notes.push(noteText(file, line, column));
          next[file] = key;
        }
      } catch { /* a missing or unreadable file adds nothing */ }
    }
    if (JSON.stringify(next) !== JSON.stringify(seen)) { try { fs.writeFileSync(statePath, JSON.stringify(next)); } catch { /* best effort */ } }
    return notes;
  } catch { return []; }
}
