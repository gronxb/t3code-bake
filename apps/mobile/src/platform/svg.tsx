import {
  Component,
  createElement,
  Fragment,
  useMemo,
  type ReactElement,
  type ReactNode,
  type SVGProps,
} from "react";

import { parseSvg, type Middleware, type SvgNode } from "./svg-tree";

export type { Middleware };
export type JsxAST = SvgNode;

type SvgElementProps = SVGProps<SVGSVGElement> & { readonly accessible?: boolean };

/**
 * The names of upstream's SVG library over the SVG elements that BakeNative draws itself.
 * Engine gap: a drawing cannot be read back as a picture, so `toDataURL` answers without one
 * and its callers take the path they have for a failed picture.
 */
export class Svg extends Component<Omit<SvgElementProps, "ref">> {
  toDataURL(done: (base64?: string) => void, _size?: { width: number; height: number }): void {
    done(undefined);
  }
  override render(): ReactNode {
    const { accessible, ...props } = this.props;
    return <svg aria-hidden={accessible === false ? true : undefined} {...props} />;
  }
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

// Engine gap: neither <pattern> nor <text> is drawn inside an <svg> on the native hosts.
export const Pattern = (_props: SVGProps<SVGPatternElement>): ReactNode => null;
export const Text = (_props: SVGProps<SVGTextElement>): ReactNode => null;

// What the engine's <svg> draws; anything else in a file is left out instead of failing the file.
const DRAWN = new Set(
  "svg g path rect circle ellipse line polyline polygon defs linearGradient radialGradient stop clipPath use".split(" "),
);

export function parse(xml: string, middleware?: Middleware): JsxAST | null {
  const root = parseSvg(xml);
  return root && middleware ? middleware(root) : root;
}

function elements(children: JsxAST["children"]): ReactNode {
  return children.map((child, index) =>
    typeof child === "string" || !DRAWN.has(child.tag) ? null : (
      <Fragment key={index}>{element(child)}</Fragment>
    ),
  );
}
function element(node: JsxAST): ReactElement {
  const { className: _className, ...props } = node.props;
  return createElement(node.tag, props, elements(node.children));
}

export function SvgAst(props: {
  readonly ast: JsxAST | null;
  readonly override?: Record<string, any>;
}): ReactNode {
  const { ast, override } = props;
  const drawn = useMemo(() => (ast ? elements(ast.children) : null), [ast]);
  if (!ast) return null;
  const { className: _className, ...own } = ast.props;
  return (
    <Svg {...own} {...override}>
      {drawn}
    </Svg>
  );
}

export function SvgXml(props: Omit<SvgElementProps, "ref"> & { readonly xml: string | null }): ReactNode {
  const { xml, ...override } = props;
  const ast = useMemo(() => (xml ? parse(xml) : null), [xml]);
  return <SvgAst ast={ast} override={override} />;
}

export default Svg;
