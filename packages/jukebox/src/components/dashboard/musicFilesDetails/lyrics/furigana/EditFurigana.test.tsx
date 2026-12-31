import {
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { FURIGANA } from "lyrics-kit/core";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useLyricsStore } from "../state/editorState";
import EditFurigana from "./EditFurigana";

const { query, useQuery } = vi.hoisted(() => ({
  query: vi.fn(),
  useQuery: vi.fn(),
}));
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => ({ query }),
  useQuery,
}));
vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));

const { getState } = useLyricsStore;

beforeEach(async () => {
  const { furigana } = getState();
  furigana.setSelectedLine(-1);
  furigana.setAutoApplyIdentical(true);
  furigana.setVocaDbRomaji("");
  await waitFor(() =>
    expect(getState().furigana.romajiMatching.flat()).toEqual([]),
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const tomorrow = {
  leftIndex: 0,
  rightIndex: 2,
  readings: [
    { segments: [["明日", "あした"]], songs: 41, share: 0.9 },
    { segments: [["明日", "あす"]], songs: 1, share: 0.1 },
    {
      segments: [
        ["明", "みょう"],
        ["日", "にち"],
      ],
      songs: 0,
      share: 0,
    },
  ],
};

/** Edit lines such as `明日は<あした,0,2>`, whose first word is 明日. */
function edit(lines: string[], romanized = "") {
  getState().setLrcx(
    lines
      .map((line, i) => {
        const [, content, furigana] = /^(.*?)(<.*)?$/.exec(line)!;
        const time = `[00:0${i}.000]`;
        return `${time}${content}${furigana ? `\n${time}[fu]${furigana}` : ""}`;
      })
      .join("\n"),
  );
  getState().parse();
  useQuery.mockReturnValue({
    data: {
      transliterate: { furiganaWords: lines.map(() => [tomorrow]) },
      vocaDBLyricsSnapshot: {
        entries: [
          { translationType: "Original", value: "" },
          { translationType: "Romanized", value: romanized },
        ],
      },
    },
  });
  render(<EditFurigana fileId={1} songId={2} />);
}

const furiganaOf = (line: number) =>
  getState().lyrics!.lines[line].attachments[FURIGANA]?.attachment.map(
    ({ content, range }) => [content, ...range],
  );

it("cuts the authored reading using the picker instead of the generated default", async () => {
  edit(["明日<みょうにち,0,2>"]);
  query.mockResolvedValue({
    data: { transliterate: { karaoke: [[["明日", "あした"]]] } },
  });
  await userEvent.click(screen.getByText("Monoruby"));
  await userEvent.click(await screen.findByText("Apply cuts"));
  expect(furiganaOf(0)).toEqual([
    ["みょう", 0, 1],
    ["にち", 1, 2],
  ]);
  expect(getState().lyrics?.lines[0].content).toBe("明日");
});

/** The words in the list, or in the line that is being edited. */
const words = (text: string) => screen.getAllByText(text, { selector: "ruby" });
const picker = () => screen.queryByRole("dialog");
const choices = () =>
  within(picker()!)
    .getAllByRole("listitem")
    .map(({ textContent }) => textContent);

it("shows where the romaji on VocaDB disagrees with the furigana", async () => {
  edit(
    ["明日はラブソング、君と<あした,0,2><きみ,9,10>"],
    "Asu wa love song, kimi to",
  );
  const said = await screen.findByRole("insertion");
  expect(said).toHaveTextContent("あす");
  expect(screen.getByRole("deletion")).toHaveTextContent("あした");
  expect(said.parentElement).toHaveTextContent(
    "あしたあすはラブソング、きみと",
  );
  expect(words("明日")[0]).toHaveAttribute("title", "VocaDB has あす");
  expect(words("君")[0]).not.toHaveAttribute("title");
});

it("marks readings that few of your songs use, if there is no romaji", () => {
  edit(["明日は<あす,0,2>", "明日も<あした,0,2>"]);
  const [rare, common] = words("明日");
  expect(rare).toHaveAttribute(
    "title",
    "10% of your other songs read it this way here",
  );
  expect(common).not.toHaveAttribute("title");
});

it("asks for readings without counting the song itself", () => {
  edit(["明日は<あした,0,2>", "ああ"]);
  expect(useQuery).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ variables: { text: "明日は\nああ", fileId: 1 } }),
  );
});

describe("generating furigana", () => {
  /** The engines disagree on 明日. In the second line, its reading is given. */
  const lyrics = ["明日は", "明日(あした)は"];
  const [ashita, ...others] = tomorrow.readings;
  const disputed = {
    ...tomorrow,
    readings: [{ ...ashita, disputed: true }, ...others],
  };

  async function generate(romanized: string) {
    const user = userEvent.setup();
    query.mockImplementation(async ({ variables: { text } }) => {
      const isPlain = text === "明日は\n明日は";
      return {
        data: {
          transliterate: {
            karaoke: lyrics.map(() => [
              ["明日", "あした"],
              ["は", "は"],
            ]),
            furiganaWords: lyrics.map(() => (isPlain ? [disputed] : [])),
          },
        },
      };
    });
    edit(lyrics, romanized);
    await user.click(screen.getByRole("button", { name: "Generate" }));
  }

  it("follows VocaDB where the engines disagree, but not the lyrics", async () => {
    await generate("asu wa\nasu wa");
    expect(furiganaOf(0)).toEqual([["あす", 0, 2]]);
    expect(furiganaOf(1)).toEqual([["あした", 0, 2]]);
  });

  it("needs no second request without romaji", async () => {
    await generate("");
    expect(furiganaOf(0)).toEqual([["あした", 0, 2]]);
    expect(query).toHaveBeenCalledOnce();
  });

  it.each(["Generate", "Monoruby"])(
    "%s keeps what was changed in the meantime",
    async (name) => {
      await generate("asu wa\nasu wa");
      const clickDuring = async (change: () => void) => {
        query.mockImplementation(async () => {
          change();
          const karaoke = lyrics.map(() => [["明日は", "みらいは"]]);
          return { data: { transliterate: { karaoke, furiganaWords: [] } } };
        });
        await userEvent.click(screen.getByRole("button", { name }));
      };

      await clickDuring(() =>
        getState().furigana.replaceFurigana(
          0,
          [0, 2],
          [["明日", "みょうにち"]],
        ),
      );
      expect(furiganaOf(0)).toEqual([["みょうにち", 0, 2]]);
      expect(toast.error).toHaveBeenLastCalledWith(
        expect.stringContaining("changed"),
      );

      await clickDuring(() => {
        getState().setLrcx("[00:01.000]また明日は\n[00:02.000]明日は");
        getState().parse();
      });
      expect(getState().lyrics!.lines[0].content).toBe("また明日は");
      expect([furiganaOf(0), furiganaOf(1)]).toEqual([undefined, undefined]);
      expect(toast.error).toHaveBeenCalledTimes(2);
    },
  );
});

it("changes a word in the list to another reading, in identical lines too", async () => {
  const user = userEvent.setup();
  edit(["明日は<あした,0,2>", "明日も<あした,0,2>", "明日は<あした,0,2>"]);
  await user.click(words("明日")[0]);
  expect(picker()).toHaveAccessibleName("Furigana for 明日");
  expect(choices()).toEqual(["あした41 songs", "あす1 song", "みょうにち"]);
  expect(
    screen.getByRole("button", { name: /^あした/, current: true }),
  ).toBeInTheDocument();

  await user.click(screen.getByRole("button", { name: "みょうにち" }));
  expect(picker()).toBeNull();
  const divided = [
    ["みょう", 0, 1],
    ["にち", 1, 2],
  ];
  expect([0, 1, 2].map(furiganaOf)).toEqual([
    divided,
    [["あした", 0, 2]],
    divided,
  ]);
});

it("offers what VocaDB has first", async () => {
  const user = userEvent.setup();
  edit(["明日は<あした,0,2>"], "asu wa");
  await screen.findByRole("insertion");
  await user.click(words("明日")[0]);
  expect(choices()).toEqual([
    "あすVocaDB · 1 song",
    "あした41 songs",
    "みょうにち",
  ]);
});

it("offers readings for kanji in the list that have no furigana", async () => {
  const user = userEvent.setup();
  edit(["明日昨日は昨日<きのう,5,7>"]);
  await user.click(screen.getByText("明日"));
  expect(picker()).toHaveAccessibleName("Furigana for 明日");
  await user.click(screen.getByRole("button", { name: /^あす/ }));
  expect(furiganaOf(0)).toEqual([
    ["あす", 0, 2],
    ["きのう", 5, 7],
  ]);
});

it("works with the keyboard in the selected line", async () => {
  const user = userEvent.setup();
  edit(["明日は<あした,0,2>"]);
  await user.click(screen.getByText("は"));
  expect(picker()).toBeNull();

  const word = screen.getByRole("button", { name: "Change 明日 (あした)" });
  word.focus();
  await user.keyboard("{Enter}");
  expect(screen.getByRole("button", { name: /^あした/ })).toHaveFocus();
  await user.keyboard("{Escape}");
  expect(picker()).toBeNull();
  expect(word).toHaveFocus();

  await user.keyboard("{Enter}{Tab}{Enter}");
  expect(furiganaOf(0)).toEqual([["あす", 0, 2]]);
});

it("hides the picker when the word is clicked again", async () => {
  const user = userEvent.setup();
  edit(["明日は<あした,0,2>"]);
  await user.click(words("明日")[0]);
  // The line is now selected, so it is also shown above the list.
  const [inPanel, inList] = words("明日");
  await user.click(inList);
  expect(picker()).toBeNull();

  await user.click(inPanel);
  expect(picker()).not.toBeNull();
  await user.click(screen.getAllByText("は").at(-1)!);
  expect(picker()).toBeNull();
});

it("takes a typed reading for all of a word, or for each kanji", async () => {
  const user = userEvent.setup();
  edit(["明日は<みょう,0,1><にち,1,2>"]);
  const type = async (reading: string) => {
    await user.click(words("明")[0]);
    const input = screen.getByRole("textbox", { name: "明日" });
    expect(input).toHaveValue("みょう,にち");
    await user.clear(input);
    await user.type(input, `${reading}{Enter}`);
    expect(picker()).toBeNull();
  };
  await type("あ,す");
  expect(furiganaOf(0)).toEqual([
    ["あ", 0, 1],
    ["す", 1, 2],
  ]);

  cleanup();
  edit(["明日は<みょう,0,1><にち,1,2>"]);
  await type("みらい");
  expect(furiganaOf(0)).toEqual([["みらい", 0, 2]]);
});

it("removes the furigana of a word", async () => {
  const user = userEvent.setup();
  edit(["明日は<みょう,0,1><にち,1,2>"]);
  await user.click(words("日")[0]);
  await user.click(screen.getByRole("button", { name: "Remove furigana" }));
  expect(furiganaOf(0)).toBeUndefined();
});

it("offers readings for selected text without taking the focus", async () => {
  // jsdom has no layout.
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  const user = userEvent.setup();
  edit(["明日はまた"]);
  await user.click(screen.getByText("はまた"));
  const select = async (start: number, end: number) => {
    const text = screen.getByText("明日はまた").firstChild!;
    document.getSelection()!.setBaseAndExtent(text, start, text, end);
    await waitFor(() => expect(picker()).not.toBeNull());
  };

  await select(3, 5);
  expect(picker()).toHaveAccessibleName("Furigana for また");
  expect(within(picker()!).queryAllByRole("listitem")).toEqual([]);
  expect(picker()).not.toContainElement(document.activeElement as HTMLElement);
  expect(
    screen.queryByRole("button", { name: "Remove furigana" }),
  ).not.toBeInTheDocument();
  await user.keyboard("{Escape}");

  await select(0, 2);
  await user.click(screen.getByRole("button", { name: /^あす/ }));
  expect(furiganaOf(0)).toEqual([["あす", 0, 2]]);
});

it("tells when it can't find readings", () => {
  edit(["明日は<あした,0,2>"]);
  cleanup();
  useQuery.mockReturnValue({ error: new Error("No connection") });
  render(<EditFurigana fileId={1} songId={2} />);
  expect(toast.error).toHaveBeenCalledWith(
    expect.stringContaining("No connection"),
  );
});
