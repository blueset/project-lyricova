# lyrics-kit

![npm](https://img.shields.io/npm/v/lyrics-kit)

Fetch and parse lyrics from various sources.

This project is ported and expanded from
[ddddxxx/LyricsKit](https://github.com/ddddxxx/LyricsKit), and is licenced under
AGPL v3.

## Install

```shell
$ npm install lyrics-kit
```

### Install locally

```shell
npm install
```

## Usage

### Typescript (ES6 import)

```typescript
import {
  LyricsSearchRequest as Request,
  LyricsProviderManager as Manager,
  LyricsProviderSource as Source,
  Lyrics,
} from "lyrics-kit";

async () => {
  const request = Request.fromInfo(
    "Song title",
    "Artist name",
    /* duration in seconds */ 320.1,
  );
  // Get lyrics from all sources.
  let manager = new Manager();
  let lyrics: Lyrics[] = manager.getLyrics(request);

  // Get lyrics from a set of sources
  manager = new Manager([Source.netease, Source.kugou]);
  lyrics = manager.getLyrics(request);

  // Get lyrics from a single source
  source = Source.qqMusic.build();
  lyrics = source.getLyrics(request);

  // Get LRCX text
  for (const lyric of lyrics) {
    console.log("========== BEGIN LRCX CONTENT ==========");
    console.log(lyric.toString());
    console.log("=========== END LRCX CONTENT ===========");
  }
};
```

---

## Appendix: LRCX specification

Taken from
[ddddxxx/LyricsKit](https://github.com/ddddxxx/LyricsKit/blob/master/README.md).

```
<lrcx>              ::= <line> (NEWLINE <line>)*
<line>              ::= <id tag>
                      | <lyric line>
                      | <lyric attachment>
                      | ""

<id tag>            ::= <tag>
<tag>               ::= "[" <tag content> "]"
<tag content>       ::= <tag key>
                      | <tag key> ":" <tag value>
<tag key>           ::= [0-9a-zA-Z_-]+
<tag value>         ::= <character except NEWLINE or "]">+

<lyric line>        ::= <time tag> <character except NEWLINE>*
<lyric attachment>  ::= <time tag> <attachment tag> <attachment body>

<time tag>          ::= "[" (<minute> ":")* <second> ("." <millisecond>)* "]"

<attachment tag>            ::= <tag>
<attachment body>           ::= <plain text attachment>
                              | <index based attachment>
                              | <range based attachment>
<plain text attachment>     ::= <character except NEWLINE>+
<index based attachment>    ::= <index based segment>+
<range based attachment>    ::= <range based segment>+
<index based segment>       ::= "<" <segment value> "," <segment index> ">"
<range based segment>       ::= "<" <segment value> "," <segment range> ">"
<segment value>             ::= <characters except NEWLINE, "," or ">">
<segment index>             ::= <number>
<segment range>             ::= <lowerBound> "," <upperBound>
```

Predefind attachment tags:

| Tag             | Key  | Value Type                                       | Attachment type | Description              |
| --------------- | ---- | ------------------------------------------------ | --------------- | ------------------------ |
| Translation     | `tr` | [RFC 4646](https://www.ietf.org/rfc/rfc4646.txt) | plain text      |                          |
| Word time tag   | `tt` | -                                                | index based     | Timestamp in millisecond |
| Furigana / Ruby | `fu` | -                                                | range based     |                          |
| Romaji          | `ro` | -                                                | range based     | (Not used in Lyricova.)  |

Lyricova’s extension:

| Tag      | Key    | Value Type      | Attachment type | Description                                                                                                                                                                                                                                                                |
| -------- | ------ | --------------- | --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Metadata | `meta` | `role`, `minor` | plain text      | `role` (int ≥ 0): specifies the singer of the line, where the default value 0 is usually the main singer. Up to 3 roles (0, 1, 2) are supported in Lyricova Jukebox. <br/> `minor` (`0`, `1`): specifies if the line should be rendered in a smaller size. Default is `0`. |

<details>
<summary>My previous intepretation</summary>

```grammar
lrcx                    ::= [line (NEWLINE line)*]
line                    ::= id_tag | lyric_line | ""

// ID tags

id_tag                  ::= "[" text_tag_key ":" tag_text "]"
                          | "[length:" fixed_2_number "]"
                          | "[offset:" number "]"
id_tag_key              ::= "ti" | "al" | "ar" | "au" | "by"
tag_text                ::= < all printable characters except NEWLINE, ":" or "]">

// Lyric line

lyric_line              ::= time_tag text [NEWLINE time_tag inline_time_tag] [NEWLINE time_tag translation] [NEWLINE time_tag ruby]
time_tag                ::= ["-"] decimal decimal decimal* ":" decimal decimal ":" decimal decimal decimal
text                    ::= <all printable characters except NEWLINE, "[" or "]">

// Inline time tags

inline_time_tag         ::= inline_time_tag_element inline_time_tag_element* [duration_tag]
inline_time_tag_element ::= "<" non_negative_integer "," non_negative_integer ">"
duration_tag            ::= "<" non_negative_integer ">"

// Translation

translation             ::= "[tr" [ ":" text ] "]" text

// Ruby (furigana / romaji for Japanese)

ruby                    ::= "[" ("fu" | "ro") "]" ruby_tags
ruby_tags               ::= ruby_tag ruby_tag*
ruby_tag                ::= "<" ruby_tag_text "," non_negative_integer "," non_negative_integer ">"
ruby_text_text          ::= <all printable characters except NEWLINE, "<" or ">">

// Numbers

fixed_2_number          ::= decimal decimal* "." decimal decimal
number                  ::= ["-"] integer ["." decimal decimal*]
decimal                 ::= "0".."9"
integer                 ::= negative_integer | zero | positive_integer
negative_integer        ::= "-" positive_integer
zero                    ::= "0"
positive_integer        ::= "1".."9" decimal*
non_negative_integer    ::= zero | positive_integer
```

</details>

## LRCX compatibility

`new Lyrics(source)` reads compact starts such as `[00:01][00:05]Hi`.
Each occurrence has independent attachments. Repeat the starts on an
attachment to share its value, or specify just one start to target that row.
`toString()` writes one start per timed line. It rounds seconds to milliseconds
before formatting and preserves a trailing duration in `[tt]<1001,2><2000>`.
The word times are relative to the start; the duration here is two seconds.

Use `scanLrcx(source)` from `lyrics-kit/core` before converting raw input.
It returns physical lines in source order, with 1-based line numbers,
half-open UTF-16 spans excluding line endings, and all leading `startsMs`
in file time. A `[tags]` payload contains absolute taps: when it names
distinct starts, the scanner retains it for review but `Lyrics` does not
assign it to any occurrence. Keep the original source until the owner is
resolved; `toString()` cannot restore unassigned attachments.

Inline indices and half-open ruby ranges use JavaScript UTF-16 code units,
not [grapheme clusters]. This may result in a discrepancy with LyricsX.

[grapheme clusters]: http://unicode.org/reports/tr29/

---

    lyrics-kit: Fetch and parse lyrics from various sources.
    Copyright (C) 2024  Eana Hufwe
    Copyright (C) 2020  ddddxxx

    This program is free software: you can redistribute it and/or modify
    it under the terms of the GNU Affero General Public License as published by
    the Free Software Foundation, either version 3 of the License, or
    (at your option) any later version.

    This program is distributed in the hope that it will be useful,
    but WITHOUT ANY WARRANTY; without even the implied warranty of
    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
    GNU Affero General Public License for more details.

    You should have received a copy of the GNU Affero General Public License
    along with this program.  If not, see <http://www.gnu.org/licenses/>.
