import { defineCustomView } from "@bake-native/react";

import { target } from "../host-platform";
import { AbsentPart } from "./AbsentPart";

import { pdfReader, type PdfProps } from "../pdf-reader";
export type { PdfProps } from "../pdf-reader";
const Reader = defineCustomView<PdfProps>(pdfReader);
export default function Pdf(props: PdfProps) {
  return target === "android" ? <Reader {...props} /> : <AbsentPart name="PDF" />;
}
