import { expect, it } from "vitest";
import { parseHmikuPage, parseHmikuSearch } from "./hmiku.js";

it("extracts AtWiki page IDs and descriptions only from wiki search results", () => {
  expect(
    parseHmikuSearch(`
      <ul><li><a href="?pageid=89">Navigation</a></li></ul>
      <div id="wikibody"><ul>
        <li><a href="?cmd=edit&amp;pageid=42"><b>A</b> &amp; B</a>
          First line
          More text</li>
        <li><a href="?pageid=other">Not a page</a></li>
        <li>Missing link</li>
      </ul></div>`),
  ).toEqual([{ id: "42", name: "A & B", desc: "First line" }]);
});

it("collects each lyrics section up to the next heading and keeps stanza breaks", () => {
  const page = parseHmikuPage(`<h2>A &amp; B</h2>
    <div id="wikibody">あい【登録タグ】
      <h3><span>歌詞</span> (1)</h3><!-- marker -->
      <div>One\n\nTwo\n\n\nThree</div>
      <h3>Notes</h3><div>Not lyrics</div>
      <h3>歌詞 (2)</h3><p>\nFour</p>
    </div>`);
  expect(page.title).toBe("A & B");
  expect(page.bodyText).toContain("あい【登録タグ】");
  expect(page.lyrics).toBe("One\nTwo\n\nThree\nFour");
});
