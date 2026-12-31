import { describe, expect, it } from "vitest";
import { matchRomaji } from "./romajiMatching";

const withReading = /(\p{sc=Han}+|\p{sc=Latn}+|\d+)\[(.+?)\]/gu;

/** `明日[あした]は` is 明日 read as あした, then は. */
function ruby(line: string): [string, string][] {
  const groups: [string, string][] = [];
  const addPlain = (text: string) => text && groups.push([text, text]);
  let end = 0;
  for (const match of line.matchAll(withReading)) {
    addPlain(line.slice(end, match.index));
    groups.push([match[1], match[2]]);
    end = match.index + match[0].length;
  }
  addPlain(line.slice(end));
  return groups;
}

/** The comparison of each line, written as `[-furigana-]{+romaji+}`. */
const compare = (lyrics: string, romaji: string) =>
  matchRomaji(lyrics.split("\n").map(ruby), romaji).map((line) =>
    line
      .map(({ reading, instead }) =>
        instead === undefined
          ? reading
          : `[-${reading}-]` + (instead && `{+${instead}+}`),
      )
      .join(""),
  );

/** How a line reads when the romaji agrees with all of its furigana. */
const asRead = (line: string) => line.replaceAll(withReading, "$2");

describe("matchRomaji", () => {
  it("shows what the romaji says in place of a different reading", () => {
    expect(compare("明日[あした]は晴[は]れる", "asu wa hareru")).toEqual([
      "[-あした-]{+あす+}ははれる",
    ]);
  });

  it("tells where in the line each part is", () => {
    const line = ruby("青[あお]空[そら]と明日[あした]");
    expect(matchRomaji([line], "aozora to asu")).toEqual([
      [
        { range: [0, 1], reading: "あお" },
        { range: [1, 2], reading: "そら", instead: "ぞら" },
        { range: [2, 3], reading: "と" },
        { range: [3, 5], reading: "あした", instead: "あす" },
      ],
    ]);
    expect(matchRomaji([ruby("身[しん]体[たい]")], "karada")).toEqual([
      [{ range: [0, 2], reading: "しんたい", instead: "からだ" }],
    ]);
  });

  it.each([
    ["新聞[しんぶん]を", ["shinbun o", "shimbun wo", "Sinbun wo!"]],
    ["東京[とうきょう]の", ["toukyou no", "tōkyō no", "tôkyô no", "Tokyo no"]],
    ["今夜[こんや]", ["konya", "kon'ya", "kon ya"]],
    ["禁煙[きんえん]", ["kinen", "kin-en"]],
    ["地図[ちず]が続[つづ]く", ["chizu ga tsuzuku", "tizu ga tuduku"]],
    ["一致[いっち]", ["itchi", "icchi", "itti"]],
    ["服[ふく]と邪魔[じゃま]", ["fuku to jama", "huku to zyama"]],
    ["姉[ねぇ]、待[ま]って…", ["nee matte", "ne~ matte"]],
  ])("hears %s in any spelling", (lyrics, spellings) => {
    for (const romaji of spellings) {
      expect(compare(lyrics, romaji)).toEqual([asRead(lyrics)]);
    }
  });

  it("accepts loanwords in English, and still sees the word next to them", () => {
    expect(
      compare(
        "君[くん]にラブソングとLOVE[ラブ]を",
        "kimi ni love song to LOVE o",
      ),
    ).toEqual(["[-くん-]{+きみ+}にラブソングとラブを"]);
  });

  it.each([
    ["失敗[しっぱい]だ", "Fail da", "[-しっぱい-]{+Fail+}だ"],
    ["愛[あい]だ", "love da", "[-あい-]{+love+}だ"],
    ["上[うえ]に", "up ni", "[-うえ-]{+up+}に"],
  ])(
    "shows what isn't Japanese as it is written: %s",
    (lyrics, romaji, diff) => {
      expect(compare(lyrics, romaji)).toEqual([diff]);
    },
  );

  it.each([
    ["身[しん]体[たい]が", "karada ga", "[-しんたい-]{+からだ+}が"],
    // One syllable can't be shared by two kanji.
    ["今[こん]日[じつ]も", "kyo mo", "[-こんじつ-]{+きょ+}も"],
  ])(
    "joins the parts of a word that is read as a whole: %s",
    (lyrics, romaji, diff) => {
      expect(compare(lyrics, romaji)).toEqual([diff]);
    },
  );

  it("points at the part of a word that differs", () => {
    expect(
      compare("青[あお]空[そら]と一[いっ]歩[ほ]", "aozora to ippo"),
    ).toEqual(["あお[-そら-]{+ぞら+}といっ[-ほ-]{+ぽ+}"]);
  });

  it.each([
    ["一[いち]歩[ぽ]", "ippo", "[-いち-]{+いっ+}ぽ"],
    ["言[い]う", "yuu", "[-い-]{+ゆ+}う"],
  ])("only shows whole kana: %s", (lyrics, romaji, diff) => {
    expect(compare(lyrics, romaji)).toEqual([diff]);
  });

  it("notices a single extra sound", () => {
    expect(compare("何[なん]もない", "nani mo nai")).toEqual([
      "[-なん-]{+なに+}もない",
    ]);
  });

  it("ignores words that only the romaji has", () => {
    expect(
      compare("道[みち]を歩[ある]く", "(hey hey!) michi o zutto aruku"),
    ).toEqual(["みちをあるく"]);
  });

  it("gives the reading of kanji that have no furigana yet", () => {
    expect(compare("明日は晴れる", "asu wa hareru")).toEqual([
      "[-明日-]{+あす+}は[-晴-]{+は+}れる",
    ]);
  });

  it("gives the reading of numbers, unless the romaji has digits too", () => {
    const line = "重[おも]さは10倍[ばい]";
    expect(compare(line, "omosa wa juubai")).toEqual([
      "おもさは[-10-]{+じゅう+}ばい",
    ]);
    for (const romaji of ["omosa wa 10-bai", "omosa wa 10bai"]) {
      expect(compare(line, romaji)).toEqual(["おもさは10ばい"]);
    }
    expect(compare("1[ワン]2[ツー]で", "1, 2 de")).toEqual(["ワンツーで"]);
  });

  it("gives neighbours a romaji word each", () => {
    expect(
      compare("3、2、1で空[くう]星[せい]", "san, ni, ichi de sora hoshi"),
    ).toEqual([
      "[-3-]{+さん+}、[-2-]{+に+}、[-1-]{+いち+}で[-くう-]{+そら+}[-せい-]{+ほし+}",
    ]);
  });

  it("shows a word that the romaji leaves out", () => {
    expect(
      compare("その深[ふか]い夜[よる]を越[こ]えて", "sono yoru o koete"),
    ).toEqual(["その[-ふか-]いよるをこえて"]);
  });

  describe("over several lines", () => {
    it("keeps a difference on the line it belongs to", () => {
      expect(
        compare(
          "夢[ゆめ]の中[ちゅう]\n君[きみ]を呼[よ]ぶ\n歌[うた]の後[うし]ろ",
          "yume no naka\nkimi o yobu\nuta no ushiro",
        ),
      ).toEqual(["ゆめの[-ちゅう-]{+なか+}", "きみをよぶ", "うたのうしろ"]);
    });

    it("follows lines that the romaji joins, splits or spaces out", () => {
      expect(
        compare(
          "空[くう]を見[み]る\n星[せい]が降[ふ]る\n夜[よる]が明[あ]けたら 君[きみ]に会[かい]いに行[い]く",
          "sora o miru hoshi ga furu\n\n\nyoru ga aketara\nkimi ni\nai ni iku",
        ),
      ).toEqual([
        "[-くう-]{+そら+}をみる",
        "[-せい-]{+ほし+}がふる",
        "よるがあけたら きみに[-かい-]{+あ+}いにいく",
      ]);
    });

    it("says nothing about a line the romaji doesn't have", () => {
      expect(
        compare(
          "朝[あさ]が来[く]る\n窓[まど]を開[ひら]けて\n風[かぜ]を待[ま]つ",
          "asa ga kuru\nkaze o matsu",
        ),
      ).toEqual(["あさがくる", "", "かぜをまつ"]);
    });

    it("says nothing about a line without any sounds", () => {
      expect(compare("♪\n\n歌[うた]おう", "la la la\n\nutaou")).toEqual([
        "",
        "",
        "うたおう",
      ]);
    });

    it("skips lines that only the romaji has", () => {
      expect(
        compare(
          "朝[ちょう]が来[く]る\n風[ふう]を待[ま]つ",
          "la la la, la la la\nasa ga kuru\nmado o akete\nkaze o matsu\n(fade out)",
        ),
      ).toEqual(["[-ちょう-]{+あさ+}がくる", "[-ふう-]{+かぜ+}をまつ"]);
    });
  });
});
