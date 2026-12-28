import { defineCustomView } from "@bake-native/react";

import { pdfReader, type PdfProps } from "../pdf-reader";

export type { PdfProps } from "../pdf-reader";
export default defineCustomView<PdfProps>(pdfReader);
