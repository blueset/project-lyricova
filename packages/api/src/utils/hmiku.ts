import { selectAll } from "css-select";
import { nextElementSibling, textContent } from "domutils";
import { parse } from "parse5";
import {
  adapter as treeAdapter,
  type Htmlparser2TreeAdapterMap as Tree,
} from "parse5-htmlparser2-tree-adapter";

const findAll = selectAll<Tree["node"], Tree["element"]>;

export function parseHmikuSearch(html: string) {
  const document = parse(html, { treeAdapter });
  return findAll("#wikibody ul li", document).flatMap((item) => {
    const links = findAll("a", item);
    const id = links[0]?.attribs.href?.match(/pageid=(\d+)/)?.[1];
    if (!id) return [];
    const desc = textContent(item)
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean)[1];
    return [{ id, name: textContent(links), desc }];
  });
}

export function parseHmikuPage(html: string) {
  const document = parse(html, { treeAdapter });
  const title = textContent(findAll("h2", document));
  const bodyText = textContent(findAll("#wikibody", document));
  const sections = findAll("#wikibody h3:contains(歌詞)", document);
  const lines: string[] = [];
  for (const heading of sections) {
    let node = nextElementSibling(heading);
    while (node && node.name !== "h3") {
      lines.push(textContent(node));
      node = nextElementSibling(node);
    }
  }
  const lyrics = lines
    .join("")
    .replace(/\n{3,}/g, "\n␊\n")
    .replace(/\n\n/g, "\n")
    .replace(/␊/g, "");
  return { title, bodyText, lyrics };
}
