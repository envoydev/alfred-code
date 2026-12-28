// The named values of the capped text reader.

// A manifest or source file over this size is not read: the scans look for names, never for data.
export const MAX_TEXT_BYTES = 512 * 1024;
export const BYTE_ORDER_MARK = /^\uFEFF/;
