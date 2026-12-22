import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { createRef } from "react";
import { afterAll, afterEach, expect, it, vi } from "vitest";
import { Textarea } from "./textarea";

vi.hoisted(() => {
  vi.stubGlobal("CSS", { ...CSS, supports: () => false });
});
afterAll(() => vi.unstubAllGlobals());

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it("keeps a stable callback attached while editing and clears it on unmount", () => {
  const ref = vi.fn();
  const { rerender, unmount } = render(
    <Textarea ref={ref} value="a" readOnly />,
  );
  const field = screen.getByRole("textbox");
  field.focus();
  rerender(<Textarea ref={ref} value="ab" readOnly />);
  expect(field).toHaveFocus();
  expect(ref).toHaveBeenCalledExactlyOnceWith(field);
  unmount();
  expect(ref).toHaveBeenLastCalledWith(null);
});

it("runs a React 19 cleanup instead of calling the old ref with null", () => {
  const release = vi.fn();
  const callback = vi.fn(() => release);
  const replacement = createRef<HTMLTextAreaElement>();
  const { rerender, unmount } = render(<Textarea ref={callback} />);
  const field = screen.getByRole("textbox");
  rerender(<Textarea ref={replacement} />);
  expect(callback).toHaveBeenCalledExactlyOnceWith(field);
  expect(release).toHaveBeenCalledOnce();
  expect(replacement.current).toBe(field);
  unmount();
  expect(replacement.current).toBeNull();
  expect(release).toHaveBeenCalledOnce();
});

it("fits controlled replacements without waiting for blur when native sizing is unavailable", () => {
  const height = vi
    .spyOn(Element.prototype, "scrollHeight", "get")
    .mockReturnValue(150);
  const { rerender } = render(<Textarea value="long" autoResize readOnly />);
  const field = screen.getByRole("textbox");
  expect(field.style.height).toBe("150px");
  height.mockReturnValue(60);
  rerender(<Textarea value="short" autoResize readOnly />);
  expect(field.style.height).toBe("60px");
});

it("resizes on input and releases the fallback when autoResize is turned off", () => {
  const { rerender } = render(<Textarea autoResize style={{ height: 80 }} />);
  const field = screen.getByRole("textbox");
  vi.spyOn(field, "scrollHeight", "get").mockReturnValue(180);
  fireEvent.input(field, { target: { value: "a\nb\nc" } });
  expect(field.style.height).toBe("180px");
  rerender(<Textarea style={{ height: 80 }} />);
  fireEvent.input(field, { target: { value: "a" } });
  expect(field.style.height).toBe("80px");
});
