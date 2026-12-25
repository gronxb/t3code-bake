// Reads the text of an SVG file into elements, and applies the simple rules of its <style>.

export interface SvgNode {
  readonly tag: string;
  readonly props: Record<string, any>;
  readonly children: Array<SvgNode | string>;
}
export type Middleware = (root: SvgNode) => SvgNode;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text: string): string =>
  text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (whole, name: string) => {
    if (name.startsWith("#")) {
      const code = /^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole;
    }
    return ENTITIES[name] ?? whole;
  });
const camel = (name: string): string =>
  name.replace(/[-:]([a-z])/g, (_, letter: string) => letter.toUpperCase());

export function parseDeclarations(css: string): Record<string, string> {
  const style: Record<string, string> = {};
  for (const part of css.split(";")) {
    const colon = part.indexOf(":");
    if (colon < 1) continue;
    const name = part.slice(0, colon).trim();
    style[name.startsWith("--") ? name : camel(name)] = part
      .slice(colon + 1)
      .replace(/\s*!important\s*$/, "")
      .trim();
  }
  return style;
}

function readAttributes(source: string): Record<string, any> {
  const props: Record<string, any> = {};
  for (const [, name, double, single] of source.matchAll(
    /([^\s=/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g,
  )) {
    if (name!.startsWith("xmlns") || /^on/i.test(name!)) continue;
    const value = decode(double ?? single ?? "");
    if (name === "class") props.className = value;
    else if (name === "style") props.style = parseDeclarations(value);
    else props[camel(name!)] = value;
  }
  return props;
}

/** The end of the tag that starts at `from`: a `>` inside quotes does not close it. */
function tagEnd(xml: string, from: number): number {
  let quote = "";
  for (let at = from; at < xml.length; at += 1) {
    const char = xml[at]!;
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") quote = char;
    else if (char === ">") return at;
  }
  throw new Error("The SVG ends inside a tag");
}

/** The root element, or null when the text holds none. Scripts are never kept. */
export function parseSvg(xml: string): SvgNode | null {
  const top: SvgNode = { tag: "", props: {}, children: [] };
  const open: SvgNode[] = [top];
  let at = 0;
  const skipTo = (end: string) => {
    const found = xml.indexOf(end, at);
    if (found < 0) throw new Error(`The SVG has no ${end}`);
    at = found + end.length;
    return found;
  };
  while (at < xml.length) {
    const parent = open[open.length - 1]!;
    const start = xml.indexOf("<", at);
    const text = xml.slice(at, start < 0 ? undefined : start);
    if (text.trim() && parent !== top) parent.children.push(decode(text));
    if (start < 0) break;
    at = start;
    if (xml.startsWith("<!--", at)) skipTo("-->");
    else if (xml.startsWith("<![CDATA[", at))
      parent.children.push(xml.slice(start + 9, skipTo("]]>")));
    else if (xml.startsWith("<?", at)) skipTo("?>");
    else if (/^<!doctype/i.test(xml.slice(at, at + 9))) {
      const subset = xml.slice(at, tagEnd(xml, at)).includes("[");
      skipTo(subset ? "]" : ">");
      if (subset) skipTo(">");
    } else {
      const end = tagEnd(xml, at);
      const body = xml.slice(at + 1, end);
      at = end + 1;
      if (body.startsWith("/")) {
        const name = body.slice(1).trim();
        if (open.length < 2 || parent.tag !== name)
          throw new Error(`Unexpected </${name}> in the SVG`);
        open.pop();
        continue;
      }
      const closed = body.endsWith("/");
      const inner = closed ? body.slice(0, -1) : body;
      const tag = /^[^\s/]+/.exec(inner)?.[0] ?? "";
      const node: SvgNode = { tag, props: readAttributes(inner.slice(tag.length)), children: [] };
      if (tag !== "script") parent.children.push(node);
      if (!closed) open.push(node);
    }
  }
  if (open.length > 1) throw new Error(`<${open[open.length - 1]!.tag}> is not closed in the SVG`);
  return top.children.find((child): child is SvgNode => typeof child !== "string") ?? null;
}

/**
 * Writes the rules of <style> elements into the elements they match. It knows lists of one tag,
 * class or id (and those joined, `path.a`), which is what drawing tools write; a rule with
 * anything else, or inside an at-rule, does not apply.
 */
export const inlineStyles: Middleware = (root) => {
  const rules: Array<{ tag: string; id: string; classes: string[]; rank: number; css: string }> =
    [];
  const collect = (node: SvgNode) => {
    if (node.tag !== "style") {
      for (const child of node.children) if (typeof child !== "string") collect(child);
      return;
    }
    const css = node.children.join("").replace(/\/\*[\s\S]*?\*\//g, "");
    for (const [, selectors, body] of css
      .replace(/@[^{;]+\{(?:[^{}]*\{[^{}]*\})*[^{}]*\}/g, "")
      .matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      for (const selector of selectors!.split(",")) {
        const match = /^([\w-]+|\*)?((?:[.#][\w-]+)*)$/.exec(selector.trim());
        if (!match || !match[0]) continue;
        const parts = match[2]!.match(/[.#][\w-]+/g) ?? [];
        const ids = parts.filter((part) => part[0] === "#");
        const classes = parts.filter((part) => part[0] === ".").map((part) => part.slice(1));
        if (ids.length > 1) continue;
        const tag = match[1] === "*" ? "" : (match[1] ?? "");
        const rank = ids.length * 10_000 + classes.length * 100 + (tag ? 1 : 0);
        rules.push({ tag, id: ids[0]?.slice(1) ?? "", classes, rank, css: body! });
      }
    }
  };
  collect(root);
  rules.sort((left, right) => left.rank - right.rank);
  const apply = (node: SvgNode): SvgNode => {
    const classes = String(node.props.className ?? "").split(/\s+/);
    const style: Record<string, string> = {};
    for (const rule of rules) {
      if (rule.tag && rule.tag !== node.tag) continue;
      if (rule.id && rule.id !== node.props.id) continue;
      if (rule.classes.every((name) => classes.includes(name)))
        Object.assign(style, parseDeclarations(rule.css));
    }
    return {
      tag: node.tag,
      props: { ...node.props, ...style, ...node.props.style },
      children: node.children
        .filter((child) => typeof child === "string" || child.tag !== "style")
        .map((child) => (typeof child === "string" ? child : apply(child))),
    };
  };
  return apply(root);
};
