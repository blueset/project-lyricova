import { afterEach, expect, it, vi } from "vitest";
import {
  fetchVocaloidLyrics,
  parseVocaloidLyrics,
  searchVocaloidLyrics,
} from "./vocaloidLyricsWiki.js";

afterEach(() => vi.unstubAllGlobals());

it("keeps language columns and version tabs separate and attaches notices to the right entry", () => {
  const entries = parseVocaloidLyrics(`
    <div class="mw-parser-output">
      <table class="vlw-infobox-song">
        <tr><td class="field-caption">Producer(s)</td></tr>
        <tr><td><div class="credits-text">A. Writer (music, lyrics)<br>V. Artist (illustration)</div></td></tr>
      </table>
      <div class="mw-customtoggle-lyrics-copyright"><b>Licensing</b>: <i>CC BY</i></div>
      <div id="mw-customcollapsible-lyrics-copyright"><div class="licensing">Credit the songwriter.</div></div>
      <div class="vlw-altver-infobox">
        <table>
          <tr><td class="field-caption">English Version</td></tr>
          <tr><td><div class="field-caption-small">Producer(s):</div>
            <div class="credits-text">A. Adapter (lyrics)<br>V. Artist (illustration)</div></td></tr>
        </table>
      </div>
      <div class="mw-heading mw-heading2"><h2 id="Lyrics">Lyrics</h2></div>
      <div class="tabber">
        <a class="tabber__tab" id="v1-label">Main version</a>
        <a class="tabber__tab" id="v2-label">English version</a>
        <article class="tabber__panel" aria-labelledby="v1-label">
          <div class="lyrics-options" data-id="1" data-languages="cn,py,eng,eng-alt"
            data-labels='{"cn":"Mandarin","py":"Pinyin","eng":"English 1","eng-alt":"English 2"}'></div>
          <div class="lyrics-anchor lyrics-table-1 lyrics-anchor-eng">
            <div class="vlw-official-english">This is an official English translation.</div>
          </div>
          <div class="lyrics-anchor lyrics-table-1 lyrics-anchor-eng-alt"><table class="translator-license">
            <tr><td>Ask before reposting the alternate translation.</td></tr></table></div>
          <table class="lyrics-table" id="lyrics-1">
            <tr class="lyrics-table-header"><th>Mandarin</th><th>Pinyin</th><th>English 1</th><th>English 2</th></tr>
            <tr><td><ruby>词<rt>cí</rt></ruby><br>句<sup class="reference">[1]</sup></td>
              <td>cí<br>jù</td><td>Word<br>Line</td><td>Term<br>Verse</td></tr>
            <tr><td colspan="4" class="merged">La</td></tr>
            <tr><td><br>末</td><td><br>mò</td><td><br>End</td><td><br>Finis</td></tr>
          </table>
          <div class="lyrics-anchor lyrics-table-1 lyrics-anchor-eng"><div class="vlw-translators">English translation by T. One</div></div>
          <div class="lyrics-anchor lyrics-table-1 lyrics-anchor-eng-alt"><div class="vlw-translators">English translation by T. Two</div></div>
        </article>
        <article class="tabber__panel" aria-labelledby="v2-label">
          <div class="poem"><p>A draft<br>with two lines</p><p>Another stanza</p></div>
        </article>
      </div>
      <div class="mw-heading mw-heading2"><h2>Notes</h2></div>
      <div class="poem">Unrelated content</div>
    </div>`);

  expect(
    entries.map(({ kind, label, version, text }) => ({
      kind,
      label,
      version,
      text,
    })),
  ).toEqual([
    {
      kind: "original",
      label: "Mandarin",
      version: "Main version",
      text: "词\n句\nLa\n\n末",
    },
    {
      kind: "romanization",
      label: "Pinyin",
      version: "Main version",
      text: "cí\njù\nLa\n\nmò",
    },
    {
      kind: "translation",
      label: "English 1",
      version: "Main version",
      text: "Word\nLine\nLa\n\nEnd",
    },
    {
      kind: "translation",
      label: "English 2",
      version: "Main version",
      text: "Term\nVerse\nLa\n\nFinis",
    },
    {
      kind: "original",
      label: "English",
      version: "English version",
      text: "A draft\nwith two lines\n\nAnother stanza",
    },
  ]);
  expect(entries[0]).toMatchObject({
    credits: ["A. Writer (music, lyrics)"],
    terms: ["Licensing: CC BY", "Credit the songwriter."],
  });
  expect(entries[2]).toMatchObject({
    credits: [
      "This is an official English translation.",
      "English translation by T. One",
    ],
    terms: [],
  });
  expect(entries[3]).toMatchObject({
    credits: ["English translation by T. Two"],
    terms: ["Ask before reposting the alternate translation."],
  });
  expect(entries[4].credits).toEqual(["A. Adapter (lyrics)"]);
});

it("recognizes a column-scoped translator credit even when the label only names the language", () => {
  const entries = parseVocaloidLyrics(`
    <h2>Lyrics</h2>
    <div class="lyrics-options" data-id="1" data-languages="eng,sp"></div>
    <table class="lyrics-table" id="lyrics-1">
      <tr class="lyrics-table-header"><th>English</th><th>Spanish</th></tr>
      <tr><td>Placeholder</td><td>Ejemplo</td></tr>
    </table>
    <div class="lyrics-anchor lyrics-table-1 lyrics-anchor-sp">
      <div class="vlw-translators">Spanish translation by T. Writer</div>
    </div>`);
  expect(entries[1]).toMatchObject({
    kind: "translation",
    label: "Spanish",
    credits: ["Spanish translation by T. Writer"],
  });
});

it("does not guess the role of an unlabelled version or include text outside the lyrics section", () => {
  expect(
    parseVocaloidLyrics(`
    <div class="poem">Navigation</div>
    <h2><span class="mw-headline" id="Lyrics">Lyrics</span></h2>
    <article class="tabber__panel"><div class="poem">A sample</div></article>
    <h2>References</h2><div class="poem">Not part of the song</div>
  `),
  ).toEqual([
    {
      kind: "unknown",
      label: "Lyrics",
      version: null,
      text: "A sample",
      credits: [],
      terms: [],
    },
  ]);
  expect(
    parseVocaloidLyrics("<div class='poem'>No lyrics section</div>"),
  ).toEqual([]);
});

it("leaves a standalone poem unclassified unless the source gives language context", () => {
  const html = "<h2>Lyrics</h2><div class='poem'>Example</div>";
  expect(parseVocaloidLyrics(html)[0].kind).toBe("unknown");
  expect(parseVocaloidLyrics(html, ["English"])[0]).toMatchObject({
    kind: "original",
    label: "English",
  });
});

it("copies shared table rows to both entries without dropping explicit stanza breaks", () => {
  const entries = parseVocaloidLyrics(`
    <h2>Lyrics</h2>
    <table class="lyrics-table">
      <tr class="lyrics-table-header"><th class="lyrics-jp">Japanese</th><th class="lyrics-eng">English</th></tr>
      <tr><td>First source<br><br></td><td>First translation<br><br></td></tr>
      <tr><td>Shared line</td></tr>
      <tr><td>Last source</td><td>Last translation</td></tr>
    </table>`);
  expect(entries.map((entry) => entry.text)).toEqual([
    "First source\n\nShared line\nLast source",
    "First translation\n\nShared line\nLast translation",
  ]);
});

it("does not apply a tab-specific song license to another version", () => {
  const entries = parseVocaloidLyrics(`
    <h2>Lyrics</h2>
    <a class="tabber__tab" id="original-label">Original version</a>
    <a class="tabber__tab" id="demo-label">Demo version</a>
    <article class="tabber__panel" aria-labelledby="original-label">
      <div class="mw-customtoggle-lyrics-copyright">Original license</div>
      <div class="poem">Original text</div>
    </article>
    <article class="tabber__panel" aria-labelledby="demo-label">
      <div class="mw-customtoggle-lyrics-copyright">Demo license</div>
      <div class="poem">Demo text</div>
    </article>`);
  expect(entries.map((entry) => entry.terms)).toEqual([
    ["Original license"],
    ["Demo license"],
  ]);
});

it("uses an explicitly labeled translation tab and resolves its translator notice by table ID", () => {
  const entries = parseVocaloidLyrics(`
    <h2>Lyrics</h2>
    <a class="tabber__tab" id="en">English translation</a>
    <a class="tabber__tab" id="fr">French translation</a>
    <article class="tabber__panel" aria-labelledby="en">
      <table class="lyrics-table" id="lyrics-1">
        <tr class="lyrics-table-header"><th class="lyrics-eng">English</th></tr>
        <tr><td>Translation one</td></tr>
      </table>
    </article>
    <article class="tabber__panel" aria-labelledby="fr">
      <table class="lyrics-table" id="lyrics-2">
        <tr class="lyrics-table-header"><th class="lyrics-fr">French</th></tr>
        <tr><td>Translation two</td></tr>
      </table>
    </article>
    <div class="lyrics-anchor lyrics-table-2 lyrics-anchor-fr">
      <div class="vlw-translators">French translation by T. Writer</div>
    </div>`);
  expect(entries.map(({ kind, credits }) => ({ kind, credits }))).toEqual([
    { kind: "translation", credits: [] },
    { kind: "translation", credits: ["French translation by T. Writer"] },
  ]);
});

it("ranks wiki song results in API search order and rejects non-song pages", async () => {
  const delayed = {
    pageid: 11,
    index: 4,
    title: "Example / B",
    canonicalurl: "https://vocaloidlyrics.miraheze.org/wiki/Example_/_B",
    categories: [{ title: "Category:Songs" }],
  };
  const fetch = vi.fn(async () =>
    Response.json({
      query: {
        pages: [
          delayed,
          { pageid: 12, index: 1, title: "Example (album)" },
          {
            ...delayed,
            pageid: 13,
            index: 2,
            title: "Example",
            canonicalurl: "https://vocaloidlyrics.miraheze.org/wiki/Example",
          },
        ],
      },
    }),
  );
  vi.stubGlobal("fetch", fetch);
  await expect(searchVocaloidLyrics(" Example ")).resolves.toEqual([
    {
      id: 13,
      title: "Example",
      url: "https://vocaloidlyrics.miraheze.org/wiki/Example",
    },
    {
      id: 11,
      title: "Example / B",
      url: "https://vocaloidlyrics.miraheze.org/wiki/Example_/_B",
    },
  ]);
});

it("distinguishes a missing article from upstream API errors", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ error: { code: "missingtitle" } }))
    .mockResolvedValueOnce(Response.json({ error: { code: "ratelimited" } }));
  vi.stubGlobal("fetch", fetch);
  await expect(fetchVocaloidLyrics(12)).resolves.toBeNull();
  await expect(fetchVocaloidLyrics(12)).rejects.toThrow(/ratelimited/);
});
