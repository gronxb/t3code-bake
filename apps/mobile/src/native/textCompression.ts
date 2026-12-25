// Upstream packs cached text with a native module. BakeNative's SQLite takes no bytes, so the
// cache keeps the text itself; the reader already accepts both.
export const compressText = async (text: string): Promise<string | Uint8Array> => text;
/** Null when the data is damaged. Nothing here writes packed text, so any is. */
export const decompressText = async (_data: Uint8Array): Promise<string | null> => null;
