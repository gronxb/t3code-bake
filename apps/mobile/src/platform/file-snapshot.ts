interface FileSource {
  readonly uri: string;
  bytes(): Promise<Uint8Array<ArrayBuffer>>;
}

export function fileSnapshot(
  file: FileSource,
  _settled: () => Promise<void>,
): Promise<Pick<Uint8Array<ArrayBuffer>, "slice">> {
  return file.bytes();
}
