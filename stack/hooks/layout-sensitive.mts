// layout-sensitive.mts - the project's list of sensitive paths (.alfred/.sensitive-paths): its name, its parser and which path it
// covers. The data-class guard reads it, and `history.js find` leaves a listed file out. It sits with the layout parts because
// the engine is copied to a project without the guard (HOOK_ENGINES).

export const LIST_NAME = '.sensitive-paths';
export type SensitiveLists = { listed: string[], cleared: string[] };

export function parseSensitivePaths(text: unknown): SensitiveLists {
  const listed: string[] = [];
  const cleared: string[] = [];
  if (typeof text !== 'string') return { listed, cleared };
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('!')) {
      const rest = line.slice(1).trim();
      if (rest) cleared.push(rest);
    } else {
      listed.push(line);
    }
  }
  return { listed, cleared };
}

export function globMatch(glob: string, rel: string): boolean {
  let re = glob.includes('/') ? '^' : '^(?:.*/)?';
  for (let i = 0; i < glob.length; i++) {
    const c = (glob[i] as string);
    if (c === '*') {
      if (glob[i + 1] === '*' && glob[i + 2] === '/') {
        re += '(?:.*/)?';
        i += 2;
      } else if (glob[i + 1] === '*') {
        re += '.*';
        i++;
      } else {
        re += '[^/]*';
      }
    } else if (c === '?') {
      re += '[^/]';
    } else {
      re += c.replace(/[.+^${}()|[\]\\/]/g, '\\$&');
    }
  }
  // a run of `**/` or of `**` is one: a group for each would backtrack through every split of the path
  re = re.replace(/(?:\.\*|\(\?:\.\*\/\)\?){2,}/g, (run) => (run.split('(?:.*/)?').join('') ? '.*' : '(?:.*/)?'));
  return new RegExp(re + '$', 'i').test(rel);
}

// The globs a line stands for (pathState says which lines are read so), written as a person writes a path: a leading ./ and Windows separators are read, and a line
// that names a folder covers what is under it - at any depth where the line holds no other slash, as a bare glob matches.
function globsOf(line: string): string[] {
  const glob = line.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  if (glob.startsWith('/') || glob.split('/').includes('..')) return [];
  const folder = glob.replace(/(?<!\/)\/+$/, '');
  if (!folder || (folder === glob && /[*?]/.test(glob))) return glob ? [glob] : [];
  const under = `${folder.includes('/') ? '' : '**/'}${folder}/**`;
  return folder === glob ? [glob, under] : [under];
}

export function pathState(rel: string | null | undefined, lists: SensitiveLists | null | undefined): 'cleared' | 'listed' | null {
  if (rel === null || rel === undefined) return null;
  const usable = (g: string) => !g.includes('..') && !g.startsWith('/');
  const hit = (globs: string[] | null | undefined) => (globs || []).filter(usable).some((g) => globMatch(g, rel));
  if (hit(lists && lists.cleared)) return 'cleared';
  if ((lists?.listed || []).flatMap(globsOf).some((g) => globMatch(g, rel))) return 'listed';
  return null;
}
