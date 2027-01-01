import { selectAll } from "css-select";
import { nextElementSibling } from "domutils";
import { parse } from "parse5";
import {
  adapter as treeAdapter,
  type Htmlparser2TreeAdapterMap as Tree,
} from "parse5-htmlparser2-tree-adapter";
import { getJson } from "./httpFetch.js";

const wiki = "https://vocaloidlyrics.miraheze.org";
const findAll = selectAll<Tree["node"], Tree["element"]>;
type Element = Tree["element"];

function isTag(node: Tree["node"] | null | undefined): node is Element {
  return !!node && treeAdapter.isElementNode(node);
}

export interface VocaloidLyricsSearchResult {
  id: number;
  title: string;
  url: string;
}

export interface VocaloidLyricsEntry {
  kind: "original" | "romanization" | "translation" | "unknown";
  label: string;
  version: string | null;
  text: string;
  credits: string[];
  terms: string[];
}

interface MediaWikiError {
  code: string;
}

interface MediaWikiSearch {
  error?: MediaWikiError;
  query?: {
    pages?: {
      pageid: number;
      title: string;
      index: number;
      canonicalurl: string;
      categories?: { title: string }[];
    }[];
  };
}

interface MediaWikiArticle {
  error?: MediaWikiError;
  parse?: { title: string; text: string; categories?: { category: string }[] };
}

function wikiRequest<T>(params: Record<string, string | number>) {
  return getJson<T>(
    `${wiki}/w/api.php`,
    { format: "json", formatversion: 2, ...params },
    {
      headers: {
        "User-Agent":
          "Lyricova wiki lookup (contact: https://github.com/blueset/project-lyricova/issues)",
      },
      redirect: "error",
      signal: AbortSignal.timeout(8000),
    },
  );
}

export async function searchVocaloidLyrics(keyword: string) {
  const title = keyword.trim();
  if (!title || title.length > 300) {
    throw new Error("Enter a search term of 1 to 300 characters.");
  }

  async function search(query: string): Promise<VocaloidLyricsSearchResult[]> {
    const data = await wikiRequest<MediaWikiSearch>({
      action: "query",
      generator: "search",
      gsrsearch: query,
      gsrnamespace: 0,
      gsrlimit: 25,
      gsrprop: "",
      prop: "info|categories",
      inprop: "url",
      clcategories: "Category:Songs",
    });
    if (data.error) {
      throw new Error(`Vocaloid Lyrics Wiki search failed: ${data.error.code}`);
    }
    return (data.query?.pages ?? [])
      .filter((page) =>
        page.categories?.some(
          (category) => category.title === "Category:Songs",
        ),
      )
      .sort((a, b) => a.index - b.index)
      .map(({ pageid, title, canonicalurl }) => {
        const url = new URL(canonicalurl);
        if (url.origin !== wiki) {
          throw new Error("Unexpected Vocaloid Lyrics Wiki article URL.");
        }
        return { id: pageid, title, url: url.href };
      });
  }

  const phrase = title.replace(/["\\]/g, " ").trim();
  const matches = phrase ? await search(`intitle:"${phrase}"`) : [];
  return matches.length ? matches : search(title);
}

export async function fetchVocaloidLyrics(id: number) {
  if (!Number.isInteger(id) || id < 1) throw new Error("Invalid wiki page ID.");
  const data = await wikiRequest<MediaWikiArticle>({
    action: "parse",
    pageid: id,
    prop: "text|categories",
    disableeditsection: 1,
  });
  if (data.error) {
    if (["missingtitle", "nosuchpageid"].includes(data.error.code)) return null;
    throw new Error(`Vocaloid Lyrics Wiki article failed: ${data.error.code}`);
  }
  if (!data.parse)
    throw new Error("Missing Vocaloid Lyrics Wiki article data.");

  const languages = (data.parse.categories ?? []).flatMap(({ category }) => {
    const label = category.replaceAll("_", " ").replace(/ songs$/, "");
    return Object.values(languageLabels).includes(label) ? [label] : [];
  });
  return parseVocaloidLyrics(data.parse.text, languages);
}

const languageLabels: Record<string, string> = {
  jp: "Japanese",
  cn: "Mandarin",
  yue: "Cantonese",
  kr: "Korean",
  eng: "English",
  sp: "Spanish",
  pt: "Portuguese",
  fr: "French",
  de: "German",
  ru: "Russian",
  id: "Indonesian",
};

function classes(node: Element) {
  return (node.attribs.class ?? "").split(/\s+/);
}

function textOf(node: Tree["node"], preserveWhitespace = false): string {
  if (node.type === "text") {
    return preserveWhitespace
      ? node.data
      : node.data.replace(/[ \t\r\n\f]+/g, " ");
  }
  if (!isTag(node)) return "";
  if (node.name === "br") return "\n";
  if (
    ["rt", "rp", "script", "style"].includes(node.name) ||
    classes(node).some((name) =>
      ["reference", "mw-editsection", "noprint"].includes(name),
    )
  ) {
    return "";
  }
  const contents = node.children
    .map((child) => textOf(child, preserveWhitespace || node.name === "pre"))
    .join("");
  return node.name === "p" ? `${contents.trim()}\n\n` : contents;
}

function plainText(nodes: Element[]) {
  return [...new Set(nodes.map((node) => textOf(node).trim()).filter(Boolean))];
}

function lyricistCredits(scope: Element) {
  return plainText(findAll(".credits-text", scope))
    .flatMap((text) => text.split("\n").map((line) => line.trim()))
    .filter((line) => /\b(?:lyrics?|lyricist|words)\b/i.test(line));
}

function isProducerHeading(node: Element) {
  return /^producers?(?:\(s\))?\s*:?$/i.test(textOf(node).trim());
}

function versionKey(label: string) {
  return label
    .trim()
    .toLowerCase()
    .replace(/\bver\.$/, "version");
}

function panelOf(node: Element): Element | null {
  for (let parent = node.parent; isTag(parent); parent = parent.parent) {
    if (classes(parent).includes("tabber__panel")) return parent;
  }
  return null;
}

function sectionHeading(node: Element) {
  if (/^h[2-6]$/.test(node.name)) return node;
  if (classes(node).includes("mw-heading")) {
    return findAll("h2,h3,h4,h5,h6", node)[0];
  }
}

function lyricsBlocks(document: Tree["document"]) {
  const blocks: Element[] = [];
  for (const heading of findAll("h2,h3,h4,h5,h6", document)) {
    if (!/^lyrics\b/i.test(textOf(heading).trim())) continue;
    const container =
      isTag(heading.parent) && classes(heading.parent).includes("mw-heading")
        ? heading.parent
        : heading;
    for (
      let sibling = nextElementSibling(container);
      sibling;
      sibling = nextElementSibling(sibling)
    ) {
      const next = sectionHeading(sibling);
      if (next && next.name <= heading.name) break;
      if (!blocks.includes(sibling)) blocks.push(sibling);
    }
  }
  return blocks;
}

function columnKind(
  id: string,
  label: string,
  index: number,
  hasTranslator: boolean,
): VocaloidLyricsEntry["kind"] {
  if (
    /^(?:rom(?:[-\d]|$)|py$|rr$|jyutping$)/i.test(id) ||
    isRomanization(label)
  ) {
    return "romanization";
  }
  if (
    hasTranslator ||
    /\btranslat(?:ion|ed)\b/i.test(label) ||
    /^(?:eng-|tl(?:-|$))/.test(id)
  ) {
    return "translation";
  }
  if (/^(?:orig|org|original)$/.test(id)) return "original";
  if (id === "eng" || /^English(?: \d+)?$/i.test(label)) {
    return index === 0 ? "original" : "translation";
  }
  if (index === 0 && label && !/^col-\d+$/.test(label)) return "original";
  return "unknown";
}

function isRomanization(label: string) {
  return /romaj[ia]|rōmaji|romani[sz]|pinyin|jyutping/i.test(label);
}

function explicitVersionKind(version: string | null) {
  if (!version) return undefined;
  if (isRomanization(version)) return "romanization";
  if (/\btranslat(?:ion|ed)\b/i.test(version)) return "translation";
}

function parseTable(
  table: Element,
  options: Element[],
  anchors: Element[],
  version: string | null,
  song: Pick<VocaloidLyricsEntry, "credits" | "terms">,
  versionTerms: string[],
) {
  const id = (table.attribs.id ?? "").replace(/^lyrics-/, "");
  const rows = findAll("tr", table);
  const headers = findAll(".lyrics-table-header th", table);
  const columns =
    options
      .find((option) => option.attribs["data-id"] === id)
      ?.attribs["data-languages"]?.split(",") ??
    headers.map(
      (header) =>
        classes(header)
          .find((name) => name.startsWith("lyrics-"))
          ?.slice(7) ?? "",
    );
  const cellsByColumn: string[][] = columns.map(() => []);
  for (const row of rows) {
    const cells = row.children.filter(
      (cell): cell is Element => isTag(cell) && cell.name === "td",
    );
    if (!cells.length) continue;
    let index = 0;
    const texts = columns.map(() => "");
    for (const cell of cells) {
      const span =
        cells.length === 1 && !classes(table).includes("one-column")
          ? columns.length
          : Math.max(1, Number.parseInt(cell.attribs.colspan ?? "1", 10) || 1);
      // A row separator supplies the first trailing line break.
      const text = textOf(cell)
        .replace(/^[ \t]+|[ \t]+$/gm, "")
        .replace(/\n$/, "");
      for (let i = index; i < Math.min(index + span, columns.length); i++) {
        texts[i] = text;
      }
      index += span;
    }
    texts.forEach((text, index) => cellsByColumn[index].push(text));
  }

  return columns.flatMap((column, index): VocaloidLyricsEntry[] => {
    const text = cellsByColumn[index].join("\n").trim();
    if (!text) return [];
    const label =
      (headers[index] && textOf(headers[index]).trim()) ||
      languageLabels[column] ||
      column;
    const notices = anchors.filter((anchor) => {
      const tokens = classes(anchor);
      return (
        column &&
        tokens.includes(`lyrics-table-${id}`) &&
        tokens.includes(`lyrics-anchor-${column}`)
      );
    });
    const credits = plainText(
      findAll(".vlw-translators, .vlw-official-english", notices),
    );
    const terms = plainText(findAll(".translator-license", notices));
    const kind =
      (columns.length === 1 && explicitVersionKind(version)) ||
      columnKind(column, label, index, !!(credits.length || terms.length));
    return [
      {
        kind,
        label: label || "Lyrics",
        version,
        text,
        credits: [
          ...(kind === "original" || kind === "romanization"
            ? song.credits
            : []),
          ...credits,
        ],
        terms: [
          ...(kind === "original" || kind === "romanization" ? song.terms : []),
          ...versionTerms,
          ...terms,
        ],
      },
    ];
  });
}

export function parseVocaloidLyrics(
  html: string,
  languages: string[] = [],
): VocaloidLyricsEntry[] {
  const document = parse(html, { treeAdapter });
  const blocks = lyricsBlocks(document);
  const producer = findAll(".vlw-infobox-song .field-caption", document).find(
    isProducerHeading,
  );
  const creditRow =
    isTag(producer?.parent) && nextElementSibling(producer.parent);
  const pageCredits = creditRow ? lyricistCredits(creditRow) : [];
  const copyright = findAll(
    ".mw-customtoggle-lyrics-copyright, #mw-customcollapsible-lyrics-copyright .licensing",
    document,
  );
  const pageTerms = plainText(copyright.filter((notice) => !panelOf(notice)));
  const versionCredits = new Map<string, string[]>();
  for (const box of findAll(".vlw-altver-infobox", document)) {
    const title = plainText(findAll(".field-caption", box))[0];
    const producer = findAll(".field-caption-small", box).find(
      isProducerHeading,
    );
    if (title && isTag(producer?.parent)) {
      versionCredits.set(versionKey(title), lyricistCredits(producer.parent));
    }
  }
  const tabs = new Map(
    findAll(".tabber__tab[id]", blocks).map((tab) => [
      tab.attribs.id,
      textOf(tab).trim(),
    ]),
  );
  const options = findAll(".lyrics-options", blocks);
  const anchors = findAll(".lyrics-anchor", document);
  const containers = findAll("table.lyrics-table, .poem, pre", blocks);
  return containers.flatMap((node): VocaloidLyricsEntry[] => {
    const panel = panelOf(node);
    const version =
      (panel && tabs.get(panel.attribs["aria-labelledby"])) || null;
    const inVersion = (candidate: Element) => panelOf(candidate) === panel;
    const versionTerms = panel ? plainText(copyright.filter(inVersion)) : [];
    const song = {
      credits:
        (version && versionCredits.get(versionKey(version))) ||
        (!version || /^(?:original|main)\b/i.test(version)
          ? pageCredits
          : pageCredits.map((credit) => `Song page credit: ${credit}`)),
      terms:
        pageTerms.length && versionTerms.length
          ? [`Song page: ${pageTerms.join("\n")}`]
          : pageTerms,
    };
    if (node.name === "table") {
      const tableId = node.attribs.id;
      const uniqueId =
        tableId &&
        containers.filter(
          (candidate) =>
            candidate.name === "table" && candidate.attribs.id === tableId,
        ).length === 1;
      return parseTable(
        node,
        options.filter(inVersion),
        uniqueId ? anchors : anchors.filter(inVersion),
        version,
        song,
        versionTerms,
      );
    }
    const text = textOf(node).trim();
    if (!text) return [];
    const label =
      Object.values(languageLabels).find((language) =>
        version?.toLowerCase().startsWith(`${language.toLowerCase()} ver`),
      ) ?? (languages.length === 1 ? languages[0] : "Lyrics");
    const unambiguous = containers.filter(inVersion).length === 1;
    const notices = unambiguous
      ? anchors
          .filter(inVersion)
          .filter((anchor) => classes(anchor).includes("lyrics-table-"))
      : [];
    const credits = plainText(
      findAll(".vlw-translators, .vlw-official-english", notices),
    );
    const terms = plainText(findAll(".translator-license", notices));
    const kind =
      explicitVersionKind(version) ??
      (credits.length || terms.length
        ? "translation"
        : (version && /\b(?:original\b|version\b|ver\.)/i.test(version)) ||
            (!panel && languages.length === 1 && unambiguous)
          ? "original"
          : "unknown");
    const songCredit = kind === "original" || kind === "romanization";
    return [
      {
        kind,
        label,
        version,
        text,
        credits: [...(songCredit ? song.credits : []), ...credits],
        terms: [...(songCredit ? song.terms : []), ...versionTerms, ...terms],
      },
    ];
  });
}
