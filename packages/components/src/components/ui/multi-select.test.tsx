import { cleanup, render } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { afterEach, expect, it, vi } from "vitest";
import { MultiSelect } from "./multi-select";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("hydrates the same labeled input on Apple devices without mismatched ARIA attributes", () => {
  const field = (
    <>
      <label htmlFor="tags">Tags</label>
      <MultiSelect id="tags" isMulti options={[]} />
    </>
  );
  const container = document.createElement("div");
  container.innerHTML = renderToString(field);
  document.body.appendChild(container);
  const input = container.querySelector("input");
  vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const errors = vi.spyOn(console, "error").mockImplementation(() => {});
  const view = render(field, { container, hydrate: true });

  expect(errors).not.toHaveBeenCalled();
  expect(view.getByRole("combobox", { name: "Tags" })).toBe(input);
  expect(input).not.toHaveAttribute("aria-activedescendant");
});
