import { Share as HostShare } from "../../native/share/Share.native";

/** Upstream shares a message or a link; the host takes the same under the web's names. */
export const Share = {
  async share(
    content: {
      readonly message?: string;
      readonly url?: string;
      readonly title?: string;
    },
    _options?: object,
  ) {
    return HostShare.share({ title: content.title, text: content.message, url: content.url });
  },
};
