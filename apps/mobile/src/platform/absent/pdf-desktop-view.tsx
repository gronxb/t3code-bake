import { NativeModuleRegistry, hasNative } from "@bake-native/core";
import { useGT } from "gt-react";
import { useCallback, useEffect, useEffectEvent, useState } from "react";
import type {
  PdfOpenResult,
  PdfPages,
  PdfPageResult,
} from "../../../native/pdf-pages/PdfPages.native";
import { Image } from "../image";
import type { PdfProps } from "../pdf-reader";
import { Pressable, Text, View } from "../views";
import { AbsentPart } from "./AbsentPart";

export type { PdfProps } from "../pdf-reader";

export default function Pdf(props: PdfProps) {
  const host =
    hasNative("PdfPages.open") && hasNative("PdfPages.render") && hasNative("PdfPages.close")
      ? NativeModuleRegistry.get<PdfPages>("PdfPages")
      : null;
  if (!host) return <AbsentPart name="PDF" />;
  return <Document key={props.source.uri} {...props} host={host} />;
}

function Document({
  source,
  password,
  host,
  initialPage,
  onPasswordRequired,
  onError,
  style,
}: PdfProps & { host: PdfPages }) {
  const uri = source.uri;
  const open = useCallback(() => host.open(uri, password ?? ""), [host, uri, password]);
  const [opened, setOpened] = useState<{ open: typeof open; result: PdfOpenResult } | null>(null);
  const document = opened?.open === open ? opened.result : null;
  const challenge = useEffectEvent(() =>
    onPasswordRequired?.({ incorrect: password !== undefined }),
  );
  const fail = useEffectEvent(() => onError?.());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- own the native document until the viewer closes, including late opens
  useEffect(() => {
    let closed = false;
    let handle = 0;
    void open().then(
      (result) => {
        handle = result.documentId;
        if (closed) {
          if (handle > 0) host.close(handle);
        } else if (result.passwordRequired) challenge();
        else if (handle <= 0 || result.pages <= 0) fail();
        else setOpened({ open, result });
      },
      () => {
        if (!closed) fail();
      },
    );
    return () => {
      closed = true;
      if (handle > 0) host.close(handle);
    };
  }, [host, open]);

  return (
    <View style={style}>
      {document ? (
        <PageViewer
          key={document.documentId}
          host={host}
          document={document}
          initialPage={initialPage ?? 0}
          onError={onError}
        />
      ) : null}
    </View>
  );
}

function PageViewer({
  host,
  document,
  initialPage,
  onError,
}: {
  host: PdfPages;
  document: PdfOpenResult;
  initialPage: number;
  onError?: () => void;
}) {
  const gt = useGT();
  const { documentId, pages } = document;
  const [page, setPage] = useState(() =>
    Number.isSafeInteger(initialPage) ? Math.max(0, Math.min(pages - 1, initialPage)) : 0,
  );
  const [loaded, setLoaded] = useState<{ index: number; image: PdfPageResult } | null>(null);
  const fail = useEffectEvent(() => onError?.());
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- each page is rendered asynchronously by the desktop PDF host
  useEffect(() => {
    let active = true;
    void host.render(documentId, page, 2048).then(
      (image) => {
        if (!active) return;
        if (!image.uri || image.width <= 0 || image.height <= 0) fail();
        else setLoaded({ index: page, image });
      },
      () => {
        if (active) fail();
      },
    );
    return () => {
      active = false;
    };
  }, [host, documentId, page]);
  const busy = loaded?.index !== page;
  const previous = gt`Previous page`;
  const next = gt`Next page`;
  return (
    <View className="flex-1">
      <View className="flex-1 items-center justify-center">
        {loaded && !busy ? (
          <Image
            key={loaded.image.uri}
            source={loaded.image}
            style={{ width: "100%", height: "100%" }}
            contentFit="contain"
            onError={onError}
          />
        ) : (
          <Text>{gt`Loading PDF...`}</Text>
        )}
      </View>
      <View className="flex-row items-center justify-center gap-4 p-2">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={previous}
          disabled={busy || page === 0}
          onPress={() => setPage(page - 1)}
          className="p-2 disabled:opacity-40"
        >
          <Text>{previous}</Text>
        </Pressable>
        <Text>{`${page + 1} / ${pages}`}</Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={next}
          disabled={busy || page === pages - 1}
          onPress={() => setPage(page + 1)}
          className="p-2 disabled:opacity-40"
        >
          <Text>{next}</Text>
        </Pressable>
      </View>
    </View>
  );
}
