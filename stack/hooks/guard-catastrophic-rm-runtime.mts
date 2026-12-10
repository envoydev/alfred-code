import path from 'path';
import type { GitRead, Payload } from './guard-catastrophic-rm-types.mts';
import { reader } from './guard-catastrophic-rm-base.mts';
import { isCatastrophic, targetWipes } from './guard-catastrophic-rm-target.mts';


// ---- a recursive delete through a runtime or another shell API (audit 2026-10-30 HK-11) ----------------------------
// `python3 -c "shutil.rmtree(os.path.expanduser('~'))"`, `node -e "fs.rmSync(os.homedir(), {recursive: true})"`, perl's
// `rmtree($ENV{HOME})`, ruby's `FileUtils.rm_rf(Dir.home)` and .NET's `[IO.Directory]::Delete($HOME, $true)` all passed:
// the runtime's script is read here the way shell-writes.mts reads a runtime's write (`runtimeScripts`, the one reader of
// them). A delete call that recurses, whose target the script names as the home directory, the cwd, the filesystem root
// or a literal path judged like an rm operand above, is the rm case. A target the script computes is not judged; a call
// inside a string literal is text.
const RT_HOME = [
    /^os\.path\.expanduser\(\s*(['"])~\1\s*\)$/, /^(?:pathlib\.)?Path\.home\(\s*\)$/, /^os\.environ\[\s*(['"])(?:HOME|USERPROFILE)\1\s*\]$/,
    /^os\.(?:environ\.get|getenv)\(\s*(['"])(?:HOME|USERPROFILE)\1\s*\)$/, /^(?:require\(\s*(['"])(?:node:)?os\1\s*\)|os)\.homedir\(\s*\)$/,
    /^process\.env(?:\.(?:HOME|USERPROFILE)|\[\s*(['"])(?:HOME|USERPROFILE)\1\s*\])$/, /^\$ENV\{\s*(['"]?)(?:HOME|USERPROFILE)\1\s*\}$/,
    /^glob\(\s*(['"])~\1\s*\)$/, /^Dir\.home$/, /^ENV\[\s*(['"])(?:HOME|USERPROFILE)\1\s*\]$/, /^\$(?:HOME|env:(?:HOME|USERPROFILE))$/i,
    /^\[(?:System\.)?Environment\]::GetFolderPath\(\s*(['"]?)UserProfile\1\s*\)$/i,
];
const RT_CWD = [/^os\.getcwd\(\s*\)$/, /^process\.cwd\(\s*\)$/, /^Dir\.pwd$/, /^\$PWD$/, /^\(?\s*Get-Location\s*\)?$/i, /^(?:pathlib\.)?Path\.cwd\(\s*\)$/];
// The calls that delete a tree, each with whether it recurses on its own (`always`) or only when its options say so.
// node's `rm` / `rmdir` on any receiver (`fs.`, `require('fs').`, `fsp.`): recursive only when its options say so.
const RT_DELETE = /(?:\b(shutil\.rmtree|File::Path::rmtree|rmtree|remove_tree|rimraf(?:\.sync)?|(?:fse|fsExtra|fs)\.(?:removeSync|remove|emptyDirSync|emptyDir)|FileUtils\.(?:rm_rf|rm_r|remove_dir|remove_entry(?:_secure)?|rmtree))|((?<=[\w$)\]])\.(?:rmSync|rmdirSync|rm|rmdir))|(\[(?:System\.)?IO\.Directory\]::Delete|\bDirectory\.Delete))(\s*\(|[ \t]+(?=\S))/g;
// The argument list after an opening paren (to its close), or a paren-less call's words to the end of its statement.
function callArgs(body: string, from: number, paren: boolean): string[] | null
{
    if (!paren)
    {
        const end = body.slice(from).search(/[;\n]/);
        return [body.slice(from, end < 0 ? body.length : from + end).trim()];
    }
    const args: string[] = [];
    let depth = 0;
    let q: string | null = null;
    let start = from;
    for (let i = from; i < body.length; i++)
    {
        const ch = (body[i] as string);
        if (q) { if (ch === '\\') i++; else if (ch === q) q = null; continue; }
        if (ch === '"' || ch === "'" || ch === '`') { q = ch; continue; }
        if ('([{'.includes(ch)) depth++;
        else if (')]}'.includes(ch))
        {
            if (depth === 0) { args.push(body.slice(start, i).trim()); return args; }
            depth--;
        }
        else if (ch === ',' && depth === 0) { args.push(body.slice(start, i).trim()); start = i + 1; }
    }
    return null; // unclosed: not a call this reader can judge
}
function runtimeTarget(expr: unknown, body: string, depth: number = 0): string | null
{
    const e = String(expr || '').trim().replace(/;$/, '');
    if (RT_HOME.some((re) => re.test(e))) return '~';
    if (RT_CWD.some((re) => re.test(e))) return '.';
    const lit = /^(['"])([^'"\n]*)\1$/.exec(e) || /^os\.path\.expanduser\(\s*(['"])([^'"\n]*)\1\s*\)$/.exec(e) || /^(?:pathlib\.)?Path\(\s*(['"])([^'"\n]*)\1\s*\)$/.exec(e);
    if (lit) return (lit[2] as string);
    // a name the script bound once to one of the above (`h = os.path.expanduser('~')` then `shutil.rmtree(h)`)
    const name = /^\$?([A-Za-z_]\w*)$/.exec(e);
    if (name && depth < 2)
    {
        const bind = new RegExp(`(?:^|[\\s;{(,])(?:(?:const|let|var|my)\\s+)?\\$?${name[1]}\\s*=\\s*([^;\\n]+)`, 'm').exec(body);
        if (bind) return runtimeTarget(bind[1], body, depth + 1);
    }
    return null;
}
export function runtimeWipe(rawCommand: string, read: GitRead | null, payload: Payload, powershell: boolean): boolean
{
    const scripts = [];
    try { scripts.push(...reader().runtimeScripts(read ? read.command : rawCommand)); } catch { /* unread: the segment test stands */ }
    if (powershell) scripts.push({ body: rawCommand, index: 0, runtime: 'pwsh', shellExpands: false, P: null });
    const cwd = path.resolve(payload.cwd || process.env.CLAUDE_PROJECT_DIR || process.cwd());
    for (const s of scripts)
    {
        const body = String(s.body || '');
        if (!/rmtree|remove_tree|rimraf|rm_r|remove_dir|remove_entry|\brm(?:Sync|dir|dirSync)?\s*\(|remove(?:Sync)?\s*\(|emptyDir|Delete\s*\(/.test(body)) continue;
        let inStr: (index: number) => boolean = () => false;
        try { inStr = reader().codeStrings(body); } catch { /* every match counts */ }
        let vars = null;
        let dir = cwd;
        try
        {
            if (s.P) { vars = reader().shellVars(s.P, { cwd }); dir = vars.pwdAt(s.index) || cwd; }
        }
        catch { vars = null; }
        for (const m of body.matchAll(RT_DELETE))
        {
            if (inStr(m.index as number)) continue;
            const args = callArgs(body, (m.index as number) + m[0].length, (m[4] as string).includes('('));
            if (!args || !args.length) continue;
            const recursive = m[1] ? true : m[2] ? args.slice(1).some((a) => /\brecursive\s*:\s*true\b/.test(a)) : args.slice(1).some((a) => /true/i.test(a));
            if (!recursive) continue;
            let t = runtimeTarget(args[0], body);
            if (t === null) continue;
            if (s.shellExpands && vars && /[$`]/.test(t)) t = vars.expand(t, s.index);
            if (isCatastrophic(t) || targetWipes(t, dir)) return true;
        }
    }
    return false;
}
