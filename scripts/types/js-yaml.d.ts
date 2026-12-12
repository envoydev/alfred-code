// js-yaml ships no types and no @types/js-yaml is installed; the repo's scripts call only `load`.
declare module 'js-yaml'
{
    export function load(text: string): unknown;
    const yaml: { load: typeof load };
    export default yaml;
}
