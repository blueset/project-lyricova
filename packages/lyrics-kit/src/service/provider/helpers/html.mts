// Load this ESM-only parser stack with import() even in the Node 22 CommonJS build.
import { selectAll, selectOne } from "css-select";
import { parse, serialize } from "parse5";
import {
  adapter as treeAdapter,
  type Htmlparser2TreeAdapterMap as Tree,
} from "parse5-htmlparser2-tree-adapter";

export { nextElementSibling, textContent } from "domutils";

export function parseHtml(html: string): Tree["document"] {
  return parse(html, { treeAdapter });
}

export function innerHtml(element: Tree["element"]) {
  return serialize(element, { treeAdapter });
}

export const findAll: typeof selectAll<Tree["node"], Tree["element"]> =
  selectAll;
export const findOne: typeof selectOne<Tree["node"], Tree["element"]> =
  selectOne;
