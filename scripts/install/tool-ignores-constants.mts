// The named values of the tool ignore files (install/tool-ignores.mts).

// The first and the last line of the stack's block.
export const MARK = "# alfred-code: the stack's data and copies, never this project's code - the installer keeps this block";
export const END = '# alfred-code: end';

// The files Prettier reads its settings from: a project that holds one uses Prettier.
export const PRETTIER_CONFIGS = ['.prettierrc', ...['json', 'json5', 'yaml', 'yml', 'toml', 'js', 'cjs', 'mjs', 'ts', 'cts', 'mts'].map((x) => `.prettierrc.${x}`),
    ...['js', 'cjs', 'mjs', 'ts', 'cts', 'mts'].map((x) => `prettier.config.${x}`)];
