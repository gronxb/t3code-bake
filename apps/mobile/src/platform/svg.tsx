import {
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

// What the engine's <svg> draws; anything else in a file is left out instead of failing the file.
const DRAWN = new Set(
  "svg g path rect circle ellipse line polyline polygon defs linearGradient radialGradient stop clipPath use".split(
    " ",
  ),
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
  const drawing: Record<string, any> = { ...own, ...override };
  return (
    <svg
      width={drawing.width}
      height={drawing.height}
      viewBox={drawing.viewBox}
      preserveAspectRatio={drawing.preserveAspectRatio}
      fill={drawing.fill}
      stroke={drawing.stroke}
      strokeWidth={drawing.strokeWidth}
      strokeLinecap={drawing.strokeLinecap}
      strokeLinejoin={drawing.strokeLinejoin}
      opacity={drawing.opacity}
      color={drawing.color}
      className={drawing.className}
      aria-hidden={drawing["aria-hidden"]}
    >
      {drawn}
    </svg>
  );
}

export function SvgXml(
  props: SVGProps<SVGSVGElement> & { readonly xml: string | null },
): ReactNode {
  const { xml, ...override } = props;
  const ast = useMemo(() => (xml ? parse(xml) : null), [xml]);
  return <SvgAst ast={ast} override={override} />;
}
