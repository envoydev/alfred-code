// guard-read-whole-file-hint.mts - the navigation hint a denial of guard-read-whole-file-command.mts carries: how to locate a symbol, or what to grep for where no lookup indexes the file.
// A part of that command: it keeps no state of its own.
import pathMod from 'node:path';
import { dataRoot } from './guard-read-whole-file-base.mts';
import { LOAD_NAV, MARKUP_EXT, UNINDEXED } from './guard-read-whole-file-constants.mts';
import { realPathOf } from './guard-read-whole-file-size.mts';

const underDataRoot = (p: unknown): boolean =>
{
  const root = dataRoot();
  if (!root || /[\s$]/.test(root)) return false;
  const norm = String(p).replace(/\\/g, '/');
  return norm === root || norm.startsWith(`${root}/`) || norm.includes(`/${root}/`);
};
// A file OUTSIDE the project is in no index this session's navigation tools hold (audit 2026-10-11 SD16, 5e550007: a
// sibling repo's service worker was denied with the navigation remedy, the grep -C 3 fallback cut the handler that
// held the decisive line, and a wrong bug claim reached the user and two handoff memories for 12h).
function outsideProject(p: unknown): boolean {
  const root = process.env.CLAUDE_PROJECT_DIR || '';
  const s = String(p || '');
  if (!root || !s || !pathMod.isAbsolute(s)) return false;
  const rel = pathMod.relative(realPathOf(pathMod.resolve(root)), realPathOf(pathMod.resolve(s)));
  return rel === '..' || rel.startsWith(`..${pathMod.sep}`) || pathMod.isAbsolute(rel);
}
export const navHint = (p: unknown): string => (MARKUP_EXT.test(String(p))
  ? `A markup template has no symbols to navigate - locate inside it instead:\n`
    + `  grep -n '<element, binding or text you need>' '${p}'   ->  then Read with offset+limit on the lines it names.`
  : UNINDEXED.test(String(p)) || underDataRoot(p)
  ? `No symbol lookup indexes this tree (the data root \`${dataRoot()}\`, \`.claude\`, the old \`.serena\` / \`.playwright\`).\n`
    + `Locate inside the file instead:\n`
    + `  grep -n '<pattern>' '${p}'   ->  then Read with offset+limit on the lines it names.`
  : outsideProject(p)
  ? `This file is outside the project, so no navigation index covers it. Locate inside the file instead:\n`
    + `  grep -n '<function, handler or key you need>' '${p}'   ->  then Read with offset+limit from the line it names\n`
    + `  through the end of that function (a grep -C window cuts a handler in half).`
  : `Locate first with the navigation tools your session-start tool order ranks: LSP documentSymbol on '${p}'\n` +
  `to list its symbols, goToDefinition / findReferences for one (or the navigation server the order names first),\n` +
  `then Read with offset+limit on the range they return. Where they are deferred, load them first with\n` +
  LOAD_NAV +
  `With none of them: grep -n '<symbol>' '${p}', then Read the range it names.`);
