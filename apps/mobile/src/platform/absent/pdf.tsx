import type { PdfProps } from "../pdf-reader";
import { AbsentPart } from "./AbsentPart";

export type { PdfProps } from "../pdf-reader";
export default function Pdf(_props: PdfProps) {
  return <AbsentPart name="PDF" />;
}
