import { PROVIDER_SEND_TURN_MAX_FILE_BYTES } from "@t3tools/contracts/chatAttachment";
import { imageMimeTypeFromBytes } from "@t3tools/shared/image";
import { files } from "./files";

export function isBrowserDocument(source: Blob | string): source is File {
  return (
    typeof source !== "string" &&
    "name" in source &&
    typeof source.name === "string" &&
    source.name.length > 0 &&
    !/^image\//i.test(source.type)
  );
}

export async function stageBrowserImage(blob: Blob, id: string) {
  if (
    import.meta.env.BAKE_TARGET !== "web" ||
    !blob.size ||
    blob.size > PROVIDER_SEND_TURN_MAX_FILE_BYTES
  )
    throw new Error("Unsupported clipboard image size or host.");
  const mime = imageMimeTypeFromBytes(new Uint8Array(await blob.slice(0, 12).arrayBuffer()));
  if (!mime || mime !== blob.type) throw new Error("Unexpected clipboard image format.");
  const { File, Paths } = await files();
  const { writePhotoBlob } = await import("../../native/file-system/FileSystem.web");
  const file = new File(Paths.cache, "t3-composer-paste", id + "." + mime.slice(6));
  await file.writeFromHost((uri) => writePhotoBlob(uri, blob));
  return file.uri;
}
