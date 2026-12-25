import type { ProjectChipIcon } from "../lib/projectIcon";

const SVG_DATA_URL_PREFIX = "data:image/svg+xml;base64,";

/**
 * The picture for a project's chip in the text input. Engine gap (#1170): a drawing cannot be read
 * back as a picture, so an emoji, a monogram and an SVG favicon have none.
 */
export const readProjectChipImage = (icon: ProjectChipIcon): string | null =>
  icon.kind === "favicon" && !icon.uri.startsWith(SVG_DATA_URL_PREFIX) ? icon.uri : null;
