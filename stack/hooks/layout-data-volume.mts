// layout-data-volume.mts - the one reader of macOS's second spelling of a path: `/System/Volumes/Data/<path>` and `/<path>` are one
// place through the data volume's firmlinks, and realpath keeps the one it is given. One fixed prefix, no resolver, case
// folded as that file system folds it. On any other system the path is a path like any other. No imports: the delete guard,
// the cross-project guard and the layout engine each read it (copied with the engine, HOOK_ENGINES).
const DATA_VOLUME = /^\/System\/Volumes\/Data(?=\/|$)/i;

export const withoutDataAlias = (p: string, platform: string = process.platform): string =>
    (platform === 'darwin' && DATA_VOLUME.test(p) ? p.replace(DATA_VOLUME, '') || '/' : p);
