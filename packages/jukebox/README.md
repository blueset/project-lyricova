# Jukebox

The jukebox component as a music player and manager.

## Node dependencies

```bash
npm install
```

## Python 3 dependencies

```bash
pip install yt-dlp
```

## Binary dependencies

- MySQL
  - Setup `ngram` index: add `ngram_token_size=1` under `[mysqld]` section of
    `my.cnf`. See
    [MySQL docs](https://dev.mysql.com/doc/refman/8.0/en/fulltext-search-ngram.html)
    for details.
- [MeCab](https://taku910.github.io/mecab/)
- [MeCab IPADic NeologD](https://github.com/neologd/mecab-ipadic-neologd) @
  `/usr/local/lib/mecab/dic/mecab-ipadic-neologd`
- [ja-furigana](https://github.com/RyuuNeko1107/ja-furigana) on the `PATH` as
  `furigana`, with its dictionary (`furigana dict pull`). It is optional:
  without it, MeCab generates furigana alone, and fewer mistakes are marked.
- HarfBuzz `hb-subset` (`libharfbuzz-bin` on Debian/Ubuntu) on the API
  server and for browser tests.

## Config

See `.env.example`.

## Editing lyrics

Edit changes LRCX; Edit Plain changes the independent LRC sidecar. Save
shows which files will change and which source playback prefers. Removing a
single sidecar requires checking **Remove** and confirming the save. An LRC
shown as an initial fallback is not a second file. Raw source is retained
until you approve a transformation or change the structured lyrics.

Use **Problems** to locate invalid attachments, expand repeated timestamps,
normalize an offset, or review a 1 ms adjustment when two singers share a
start. Select the attachment lines that should move with the second singer.
Keep a copy of unresolved work in the local recovery draft.

In either Web Audio tagging tab, focus the lyric area for shortcuts. In
Inline Tagging use arrows to move, Space to add a dot while paused and
Shift+Space to add a release endpoint. Ctrl/Command+Enter toggles playback.
While playing, Space records a tap; releasing it records a paired endpoint.
Backspace undoes a gesture with optional replay. Delete clears a selected
tap without replay. Ctrl/Command+Left/Right in Inline (Left/Right in coarse
tagging) skips five listening seconds, or 2.5 seconds of audio at half speed.
Paused **Split here** and **Merge with next** preview changes before applying.

## Generated furigana

Two engines read the lyrics. ja-furigana decides, and MeCab gives a second
opinion, or reads the words that ja-furigana can't. The API then improves the
result in two steps (`packages/api/src/utils/furigana/`):

1. **Readings** are corrected with what your annotated songs, the `.lrcx` files
   next to your music, agree on. A correction needs at least two songs (covers
   of a song count once) and 60% of the songs with that word. Some only apply
   before certain characters: 明日 is あす before へ. Those whose reading the
   bundled dictionary has start turned on. The others are often artistic, such
   as 運命 as さだめ, and start turned off. Switch any of them in the dashboard
   under **Furigana → Reading fixes**.
2. **Each reading is divided between its kanji.** The first of these that knows
   the word decides: a split saved under **Furigana → Kanji splits**, the most
   common split in your songs, JMdict, then a search through the readings of
   each kanji. If none does, the whole word shares one reading and is listed for
   review.

Songs are checked for changes whenever furigana is generated, so new
annotations count immediately. Furigana that is already saved never changes.

### Checking it in the editor

**Refresh lyrics only** in the source loader, Translation or Furigana fetches
the linked song before trying its original version. It refreshes the provider
copy shared by these panels, not the edited files or song associations.
“Unknown” means no successful fetch time is available in this session.

Colours show which words need a look. Hover over one to see why.

- **Blue** could be right or wrong: fewer than 80% of your other songs read it
  this way, or MeCab disagrees with ja-furigana.
- **Red** is probably wrong: VocaDB has another reading, none of your other
  songs read the word this way, or it has no furigana. A disagreement between
  the engines is also red, unless at least 80% of your other songs back it up.

If the romanized lyrics on VocaDB have the line, only they count. Otherwise your
other songs and the engines do. If at least three songs have the same character
after the word, only those count, and if at least three songs all agree, the
engines don't have to.

**Generate** uses the romanized lyrics too. Where the engines disagree, it takes
the reading that VocaDB has, as long as your songs, an engine or a dictionary
know it for that word. Lines with a reading written in the lyrics stay as they
are.

Click a word to change it. The reading VocaDB has comes first, then those in
your songs, with how many songs use each, then those of the engines and the
bundled dictionaries. Artistic readings are offered here too, but never applied
on their own. You can also type a reading, either for the whole word
(`あおぞら`) or for each kanji (`あお,ぞら`). To give other text furigana, select
it in the current line. With **Auto apply** on, identical lines change too.

The small row under each line compares its readings with the romanized lyrics on
VocaDB. They are compared by sound, so spelling, spaces, punctuation, long
vowels and loanwords in English don't count. A reading in red is what the
furigana says, and the one in green is what the romaji says. Lines that the
romaji doesn't have get no row. This only points out differences, as VocaDB can
be wrong too.

**Monoruby** previews possible cuts using both generated readings and the
alternatives offered by the reading picker. Only an unambiguous partition
matching the existing reading is applied. The base text and original kana
spelling are preserved. **Apply all** skips matches that cut across an existing
ruby; edit those groups explicitly first.

### Updating the dictionaries

To update the bundled dictionary, set the release and checksum in
`packages/api/scripts/build-jmdict-furigana.mjs`, then run
`npm run furigana:dictionary -w @lyricova/api`. The engines and their
dictionaries are part of the image. See
[Refreshing build inputs](../../docs/container-publishing.md#refreshing-build-inputs).

This project uses the
[JMdict](https://www.edrdg.org/wiki/index.php/JMdict-EDICT_Dictionary_Project)
and [KANJIDIC](https://www.edrdg.org/wiki/index.php/KANJIDIC_Project) dictionary
files, the former as aligned by
[JmdictFurigana](https://github.com/Doublevil/JmdictFurigana). These files are
the property of the
[Electronic Dictionary Research and Development Group](https://www.edrdg.org/),
and are used in conformance with the Group's
[licence](https://www.edrdg.org/edrdg/licence.html) (CC BY-SA 4.0).

## Font delivery for browser glyph shaping

`GET /api/fonts` lists whitelisted fonts (id, URL, MIME type, script
coverage), and `GET /api/fonts/:fontId` streams the raw bytes for a
whitelisted `fontId` with correct `Content-Type`/`Cache-Control`/`ETag`
headers (404 for any unknown id, including path-traversal attempts — `fontId`
is only ever used as a lookup key, never concatenated into a filesystem
path). This exists so browser-side glyph shaping (e.g. a WASM glyph
renderer) can fetch the API package's existing raw SFNT bytes without
duplicating multi-megabyte binaries. Jukebox reaches these endpoints through
its normal `/api/:path*` backend proxy. Ringoll Canvas and Glyph Canvas use
`GET /api/fonts/coverage` to select fonts and `POST /api/fonts/:fontId/subset`
to request Source Han Sans and PlanGothic only for the characters each song
needs. Other fonts load whole as needed. See
[`docs/glyph-canvas-poc.md`](../../docs/glyph-canvas-poc.md) at the repo root
for the platform research, architecture, and known limitations behind it.

- The whitelist and server helpers live in
  `packages/api/src/fonts/{manifest,server}.ts`; the Express controller is
  `packages/api/src/controller/FontsController.ts`.
- Only API-owned raw OTF/TTF fonts used by the glyph renderer are exposed. Jukebox's
  `next/font` WOFF2 assets remain private build inputs and are not API assets.
- The isolated Vite fixture (`tests/browser`) cannot reach a running Next.js
  server, so `tests/browser/vite.config.mts` registers dev-server middleware
  that mounts the API's actual font controller at `/test-fonts`
  including the subset route — no font bytes are copied
  into the fixture. Fixture/spec code should resolve font URLs
  through `tests/browser/fixture/src/testFonts.ts#resolveTestFontUrl`, which
  defaults to `/test-fonts/:fontId` but honors a `VITE_FONT_BASE_URL`
  env override (e.g. `VITE_FONT_BASE_URL=http://127.0.0.1:8082/api/fonts`)
  for specs that need to hit a real Jukebox+API deployment instead.
