/**
 * The app's files, for a call that asks at once whether one exists. The names are read when the
 * first one asks and not before the first screen, which waits for no file.
 */
export async function files() {
  const fileSystem = await import("./file-system");
  await fileSystem.loadFileIndex();
  return fileSystem;
}
