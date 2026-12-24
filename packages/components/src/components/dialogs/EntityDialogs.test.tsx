import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AlbumEntityDialog } from "./AlbumEntityDialog";
import { ArtistEntityDialog } from "./ArtistEntityDialog";
import { SongEntityDialog } from "./SongEntityDialog";

const mutate = vi.fn().mockResolvedValue({});
const scrollIntoView = HTMLElement.prototype.scrollIntoView;
const client = { mutate, cache: { evict: vi.fn() } };
vi.mock("@apollo/client/react", () => ({
  useApolloClient: () => client,
}));
vi.mock("../inputs/useEntitySearch", () => ({
  useEntitySearch: () => ({
    apolloResults: [],
    vocaDBResults: [],
    utaiteDBResults: [],
    isLoading: false,
  }),
}));

const artist = {
  id: 3,
  name: "Artist",
  sortOrder: "artist",
  type: "Producer",
  utaiteDbId: null,
  mainPictureUrl: null,
};

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  HTMLElement.prototype.scrollIntoView = scrollIntoView;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it("closes the artist editor without saving on Cancel", async () => {
  const user = userEvent.setup();
  const toggleOpen = vi.fn();
  render(
    <ArtistEntityDialog
      isOpen
      keyword=""
      toggleOpen={toggleOpen}
      setKeyword={vi.fn()}
      setArtist={vi.fn()}
      artistToEdit={artist}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(toggleOpen).toHaveBeenCalledWith(false);
  expect(mutate).not.toHaveBeenCalled();
});

it("treats a loaded artist as clean after reverting an edit", async () => {
  const user = userEvent.setup();
  const toggleOpen = vi.fn();
  const props = {
    keyword: "",
    toggleOpen,
    setKeyword: vi.fn(),
    setArtist: vi.fn(),
  };
  const { rerender } = render(<ArtistEntityDialog {...props} isOpen={false} />);
  rerender(<ArtistEntityDialog {...props} isOpen artistToEdit={artist} />);
  expect(screen.getByRole("combobox", { name: "Type" })).toHaveTextContent(
    "Producer",
  );
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.type(name, "X{Backspace}");
  expect(name).toHaveValue("Artist");
  await user.keyboard("{Escape}");
  expect(toggleOpen).toHaveBeenCalledWith(false);
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it("returns from the close button prompt and saves the artist without asking again", async () => {
  const user = userEvent.setup();
  const toggleOpen = vi.fn();
  const setArtist = vi.fn();
  render(
    <ArtistEntityDialog
      isOpen
      keyword=""
      toggleOpen={toggleOpen}
      setKeyword={vi.fn()}
      setArtist={setArtist}
      artistToEdit={artist}
    />,
  );
  const name = screen.getByRole("textbox", { name: "Name" });
  await user.type(name, " edit");
  const close = screen.getByRole("button", { name: "Close" });
  await user.click(close);
  await user.click(screen.getByRole("button", { name: "Continue editing" }));
  await waitFor(() => expect(close).toHaveFocus());
  expect(name).toHaveValue("Artist edit");
  expect(toggleOpen).not.toHaveBeenCalled();

  const updateArtist = { ...artist, name: "Artist edit" };
  mutate.mockResolvedValueOnce({ data: { updateArtist } });
  await user.click(screen.getByRole("button", { name: "Update" }));
  await waitFor(() => expect(setArtist).toHaveBeenCalledWith(updateArtist));
  expect(toggleOpen).toHaveBeenCalledExactlyOnceWith(false);
  expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
});

it.each([
  {
    editor: "album",
    name: "Album name",
    menus: ["Roles", "Effective roles", "Categories"],
  },
  { editor: "song", name: "Track name", menus: ["Roles", "Categories"] },
])(
  "closes the artist menu before asking to discard the $editor draft",
  async ({ editor, name, menus }) => {
    const user = userEvent.setup();
    const toggleOpen = vi.fn();
    const props = {
      isOpen: true,
      create: true,
      keyword: "",
      toggleOpen,
      setKeyword: vi.fn(),
    };
    render(
      editor === "album" ? (
        <AlbumEntityDialog {...props} setAlbum={vi.fn()} />
      ) : (
        <SongEntityDialog {...props} setSong={vi.fn()} />
      ),
    );
    const title = screen.getByRole("textbox", { name });
    await user.type(title, "Draft");
    await user.click(screen.getByRole("button", { name: "Add artist" }));
    await user.click(screen.getByRole("combobox", { name: "Roles" }));
    await user.click(screen.getByRole("option", { name: "Lyricist" }));

    for (const label of menus) {
      const picker = screen.getByRole("combobox", { name: label });
      await user.click(picker);
      expect(screen.getByRole("listbox")).toBeVisible();
      await user.keyboard("{Escape}");
      expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
      expect(toggleOpen).not.toHaveBeenCalled();
      expect(picker).toHaveFocus();
      expect(title).toHaveValue("Draft");
    }

    await user.keyboard("{Escape}");
    const prompt = screen.getByRole("alertdialog", {
      name: "Discard unsaved changes?",
    });
    expect(
      within(prompt).getByRole("button", { name: "Continue editing" }),
    ).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() =>
      expect(
        screen.getByRole("combobox", { name: "Categories" }),
      ).toHaveFocus(),
    );
    expect(title).toHaveValue("Draft");
    expect(screen.getByText("Lyricist")).toBeVisible();
    expect(toggleOpen).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(screen.getByRole("button", { name: "Discard changes" }));
    expect(toggleOpen).toHaveBeenCalledExactlyOnceWith(false);
    expect(mutate).not.toHaveBeenCalled();
  },
);

it("discards only the nested artist draft and leaves the original album selection clean", async () => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  const user = userEvent.setup();
  const toggleOpen = vi.fn();
  render(
    <AlbumEntityDialog
      isOpen
      keyword=""
      toggleOpen={toggleOpen}
      setKeyword={vi.fn()}
      setAlbum={vi.fn()}
      albumToEdit={{
        id: 4,
        name: "Album",
        sortOrder: "album",
        artists: [{ ...artist, ArtistOfAlbum: null }],
      }}
    />,
  );
  await user.click(screen.getByText("Artist (#3)"));
  await user.click(screen.getByText(/Manually add/));
  const name = screen.getByRole("textbox", { name: "Name" });
  expect(name).toHaveValue("Artist");
  await user.type(name, " draft");
  await user.keyboard("{Escape}");
  await user.click(screen.getByRole("button", { name: "Continue editing" }));
  await waitFor(() => expect(name).toHaveFocus());
  expect(name).toHaveValue("Artist draft");
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  await user.click(screen.getByRole("button", { name: "Discard changes" }));

  expect(toggleOpen).not.toHaveBeenCalled();
  expect(screen.getByText("Artist (#3)")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Cancel" }));
  expect(toggleOpen).toHaveBeenCalledExactlyOnceWith(false);
  expect(mutate).not.toHaveBeenCalled();
});

it("asks before an outside click discards a song role preset", async () => {
  const user = userEvent.setup();
  const toggleOpen = vi.fn();
  render(
    <SongEntityDialog
      isOpen
      toggleOpen={toggleOpen}
      setKeyword={vi.fn()}
      setSong={vi.fn()}
      songToEdit={{
        id: 5,
        name: "Song",
        sortOrder: "song",
        artists: [{ ...artist, ArtistOfSong: null }],
      }}
    />,
  );
  await user.click(screen.getByRole("button", { name: "P" }));
  fireEvent.pointerDown(document.body, { button: 0 });
  fireEvent.click(document.body);
  await user.click(
    await screen.findByRole("button", { name: "Continue editing" }),
  );
  expect(screen.getByText("Lyricist")).toBeVisible();
  expect(toggleOpen).not.toHaveBeenCalled();
});

it("keeps the surviving artist and edits together when removing the preceding row", async () => {
  const user = userEvent.setup();
  const outerSubmit = vi.fn();
  const artists = ["First", "Second"].map((name, index) => ({
    id: index + 1,
    name,
    sortOrder: name,
    type: "Producer",
    utaiteDbId: null,
    mainPictureUrl: null,
    ArtistOfSong: null,
  }));
  render(
    <form onSubmit={outerSubmit}>
      <SongEntityDialog
        isOpen
        toggleOpen={vi.fn()}
        setKeyword={vi.fn()}
        setSong={vi.fn()}
        songToEdit={{ id: 5, name: "Song", sortOrder: "song", artists }}
      />
    </form>,
  );
  await user.type(screen.getAllByPlaceholderText("Custom name")[1], "Alias");
  await user.click(screen.getAllByRole("button", { name: "Remove artist" })[0]);
  expect(screen.getByPlaceholderText("Custom name")).toHaveValue("Alias");
  expect(screen.getByText("Second (#2)")).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Update" }));
  await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
  expect(outerSubmit).not.toHaveBeenCalled();
  expect(mutate.mock.calls[0][0].variables.data.artistsOfSong).toEqual([
    expect.objectContaining({ artistId: 2, customName: "Alias" }),
  ]);
});

it("requires a song for an appended album track and removes its error with the row", async () => {
  const user = userEvent.setup();
  render(
    <AlbumEntityDialog
      isOpen
      keyword=""
      toggleOpen={vi.fn()}
      setKeyword={vi.fn()}
      setAlbum={vi.fn()}
      albumToEdit={{ id: 4, name: "Album", sortOrder: "album" }}
    />,
  );
  await user.click(screen.getByRole("button", { name: "Add Song" }));
  const submit = screen.getByRole("button", { name: "Update" });
  await user.click(submit);
  expect(await screen.findByText("Song entity must be selected")).toBeVisible();
  expect(mutate).not.toHaveBeenCalled();
  await user.click(screen.getByRole("button", { name: "Remove track" }));
  await user.click(submit);
  await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
  expect(mutate.mock.calls[0][0].variables.data.songsInAlbum).toEqual([]);
});

it("submits one album artist category alongside multiple roles", async () => {
  const user = userEvent.setup();
  render(
    <AlbumEntityDialog
      isOpen
      keyword=""
      toggleOpen={vi.fn()}
      setKeyword={vi.fn()}
      setAlbum={vi.fn()}
      albumToEdit={{
        id: 4,
        name: "Album",
        sortOrder: "album",
        artists: [
          {
            id: 8,
            name: "Artist",
            sortOrder: "artist",
            type: "Producer",
            utaiteDbId: null,
            ArtistOfAlbum: {
              categories: "Nothing",
              roles: ["Composer"],
              effectiveRoles: ["Arranger"],
            },
          },
        ],
      }}
    />,
  );

  await user.click(screen.getByRole("combobox", { name: "Categories" }));
  await user.click(screen.getByRole("option", { name: "Producer" }));
  await user.click(screen.getByRole("combobox", { name: "Roles" }));
  await user.click(screen.getByRole("option", { name: "Lyricist" }));
  await user.click(screen.getByRole("button", { name: "Update" }));
  await waitFor(() => expect(mutate).toHaveBeenCalledOnce());
  expect(mutate.mock.calls[0][0].variables.data.artistsOfAlbum).toEqual([
    {
      artistId: 8,
      categories: "Producer",
      roles: ["Composer", "Lyricist"],
      effectiveRoles: ["Arranger"],
    },
  ]);
});
