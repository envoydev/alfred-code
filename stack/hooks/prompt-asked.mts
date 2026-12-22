// NO WORD OF A PROMPT OPENS AN ACT: the outside guard's write half has one caller left, so the function stays and says
// no until that line goes. A flat hook module by contract (the installer copies it by name, HOOK_MODULES).
export function promptWrite(_payload: unknown, _abs: string): boolean
{
    return false;
}
