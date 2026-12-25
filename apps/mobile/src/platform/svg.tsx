import type { ReactNode, SVGProps } from "react";

// The names of upstream's SVG library over the SVG elements that BakeNative draws itself.
export function Svg(props: SVGProps<SVGSVGElement>): ReactNode {
  return <svg {...props} />;
}
export const Path = (props: SVGProps<SVGPathElement>): ReactNode => <path {...props} />;
export const Rect = (props: SVGProps<SVGRectElement>): ReactNode => <rect {...props} />;
export const Circle = (props: SVGProps<SVGCircleElement>): ReactNode => <circle {...props} />;
export const Defs = (props: SVGProps<SVGDefsElement>): ReactNode => <defs {...props} />;
export const Stop = (props: SVGProps<SVGStopElement>): ReactNode => <stop {...props} />;
export const LinearGradient = (props: SVGProps<SVGLinearGradientElement>): ReactNode => (
  <linearGradient {...props} />
);
export const RadialGradient = (props: SVGProps<SVGRadialGradientElement>): ReactNode => (
  <radialGradient {...props} />
);

export default Svg;

// Still missing, so their users do not compile yet: SvgXml, SvgAst and parse (SVG from text),
// Pattern and Text (the engine draws neither inside an <svg>).
