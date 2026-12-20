import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useForm } from "react-hook-form";
import { afterEach, expect, it } from "vitest";
import { SlugifyAdornment } from "./SlugifyAdornment";

afterEach(cleanup);

function SlugForm({ name = "", slug = "" }) {
  const form = useForm({
    values: { name, slug },
    resetOptions: { keepDirtyValues: true },
  });
  return (
    <form onSubmit={form.handleSubmit(() => {})}>
      <input aria-label="Name" {...form.register("name")} />
      <input
        aria-label="Slug"
        {...form.register("slug", { required: "Missing slug" })}
      />
      <SlugifyAdornment form={form} sourceName="name" destinationName="slug" />
      {form.formState.errors.slug?.message}
      <button type="submit">Save</button>
    </form>
  );
}

it("preserves a loaded slug until the user requests a reset", async () => {
  const user = userEvent.setup();
  const { rerender } = render(<SlugForm />);
  rerender(<SlugForm name="First" slug="saved-url" />);
  await user.type(screen.getByLabelText("Name"), " Edit");
  const slug = screen.getByLabelText("Slug");
  expect(slug).toHaveValue("saved-url");
  fireEvent.click(screen.getByRole("button", { name: "Reset slug" }));
  expect(slug).toHaveValue("first-edit");
});

it("revalidates a generated slug without overwriting later manual edits", async () => {
  const user = userEvent.setup();
  render(<SlugForm />);
  await user.click(screen.getByRole("button", { name: "Save" }));
  expect(await screen.findByText("Missing slug")).toBeVisible();
  const name = screen.getByLabelText("Name");
  await user.type(name, "New Tag");
  const slug = screen.getByLabelText("Slug");
  expect(slug).toHaveValue("new-tag");
  await waitFor(() => expect(screen.queryByText("Missing slug")).toBeNull());
  await user.type(slug, "-custom");
  await user.type(name, " changed");
  expect(slug).toHaveValue("new-tag-custom");
});
