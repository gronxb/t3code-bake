import type {
  LinkPillContent,
  MarkdownLinkStyle,
  MarkdownLinkVariantStyle,
  MarkdownStyle,
} from "./markdown-types";

// What the app's own link handler opens. `t3-*` are the app's links; `sandbox:` names a file.
const APP_SCHEMES = new Set([
  "http",
  "https",
  "mailto",
  "tel",
  "file",
  "sandbox",
  "t3-thread",
  "t3-context",
  "t3-citation",
]);
// Such a character can hide a scheme.
const CONTROL_CHARACTER = /[\u0000-\u001F\u007F]/;

/** Whether a link may be pressed. `javascript:`, `data:` and unknown schemes stay plain text. */
export function isAppLink(url: string): boolean {
  const target = url.trim();
  if (!target || CONTROL_CHARACTER.test(target)) return false;
  // A colon after a slash, `?` or `#` belongs to a path, not to a scheme.
  const scheme = /^([^/\\?#:]*):(.*)$/.exec(target);
  if (!scheme) return true;
  const [, name = "", rest = ""] = scheme;
  // A Windows drive (`C:\a.ts`) or a file's position (`a.ts:12:3`).
  if (/^[A-Za-z]$/.test(name) && /^[\\/]/.test(rest)) return true;
  if (/^\d+(?::\d+|-\d+)?(?:#.*)?$/.test(rest)) return true;
  return APP_SCHEMES.has(name.toLowerCase());
}

const IMAGE_URL = /^(?:https?:\/\/|file:\/\/|data:image\/)/i;
export const isImageUrl = (url: string): boolean => IMAGE_URL.test(url);

/** How one link looks. */
export interface LinkLook extends MarkdownLinkStyle {
  readonly label?: string;
  readonly pill?: {
    readonly borderRadius: number;
    readonly paddingHorizontal: number;
    readonly paddingVertical: number;
    readonly borderWidth: number;
    readonly borderColor: string;
  };
}

const PILL = {
  borderRadius: 8,
  paddingHorizontal: 6,
  paddingVertical: 2,
  borderWidth: 1,
  borderColor: "transparent",
};

function linkLook(
  base: MarkdownLinkStyle,
  variant: MarkdownLinkVariantStyle,
  content: LinkPillContent | undefined,
): LinkLook {
  const look = {
    fontFamily: variant.fontFamily ?? base.fontFamily,
    color: variant.color ?? base.color,
    underline: variant.underline ?? base.underline,
    backgroundColor: variant.backgroundColor,
  };
  if (!variant.pill) return look;
  return {
    ...look,
    label: content?.label,
    pill: { ...PILL, ...(variant.pill === true ? {} : variant.pill) },
  };
}

/** Finds a link's look: the longest matching `linkVariants` pattern, or the plain link style. */
export function createLinkLooks(
  style: Pick<MarkdownStyle, "link" | "linkVariants">,
  content: Readonly<Record<string, LinkPillContent>> | undefined,
): (url: string) => LinkLook {
  const base = style.link ?? {};
  const variants = Object.entries(style.linkVariants ?? {})
    .sort(([a], [b]) => b.length - a.length)
    .map(([pattern, variant]) => ({ pattern: new RegExp(pattern), variant }));
  const known = new Map<string, LinkLook>();
  return (url) => {
    let look = known.get(url);
    if (!look) {
      const variant = variants.find((entry) => entry.pattern.test(url))?.variant;
      look = variant ? linkLook(base, variant, content?.[url]) : base;
      known.set(url, look);
    }
    return look;
  };
}
