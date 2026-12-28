// THE PROJECT DATA ROOT - one folder, always `.alfred`, for what the stack keeps for a project: the docs, the hooks'
// state and statistics (stack/hooks/layout.mts) and the project's sensitive data. The ONE home of where each lives, read by
// the installer, init's plan, the preflight and the hooks, so none can disagree.
//
//   An install from before 3.11.0 could name another folder (a settings key, a stamp line). `dataRootOf` is the
//   one reader of those names, for the installer side alone, so an update finds the folder the data still sits in and
//   moves it (scripts/install/fixed-root.mts). The hooks read `.alfred` and nothing else.
//
// What moves, and who moves it: the docs move inline with the installer (docs.docsMovePlan), and the sensitive-data file
// with the one-time move, into a root whose .gitignore is written first. The stack ships no MCP server since 2.10.1, so
// no server's data is moved: what an older release's navigation index, browser profiles or memory database left under
// an older folder stays there, kept out of git by that folder's own .gitignore, which the move copies and leaves.
export { DATA_IGNORE_HEAD, DATA_ROOT_DEFAULT, DOCS_STATE_IGNORE, ENGINES, LEGACY_SECRETS_FILE, ROOT_ENTRIES, RUN_BOOKS, SECRET_FILES, SECRETS_FILE, SENSITIVE_DEFAULT } from './data-root/constants.mts';
export { checkDataPath, dataIgnoreText, docsInsideRoot, engineOfServer, engineServer, readPending, readRootLine, storeValues, targetOf } from './data-root/logic.mts';
export { dataRootOf, ensureRootIgnore, findSecretsFile, gitIgnores, moveEntry, sameRoot, settingFrom, stackEntries, writeText } from './data-root/effects.mts';
export { adoptCredentials, ensureSensitiveFile, renameSecrets, repointRunBooks } from './data-root/effects-store.mts';
